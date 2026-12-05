import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  getEntity,
  type SheetJson,
  normalizeSheet,
  adjustGold,
  adjustCoins,
  grantItem,
  takeItem,
  applySheetCondition,
  removeSheetCondition,
  resolvePortraitUrl,
  MOMENT_DEFAULTS,
  modOf,
} from "@tableforge/shared";
import { emitMoment } from "./moments.js";
import type { Db } from "../db/client.js";
import { characters, campaignMembers } from "../db/schema.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { getCampaign } from "./campaigns.js";

export function applyHpDelta(sheet: SheetJson, delta: number): SheetJson {
  const s = normalizeSheet(sheet);
  const next = Math.max(0, Math.min(s.maxHp, s.currentHp + delta));
  return { ...s, currentHp: next };
}

export function saveSheet(db: Db, characterId: string, sheet: SheetJson) {
  const updatedAt = new Date().toISOString();
  const normalized = normalizeSheet(sheet);
  db.update(characters)
    .set({ sheetJson: JSON.stringify(normalized), updatedAt })
    .where(eq(characters.id, characterId))
    .run();
  return normalized;
}

export function createCharacter(
  db: Db,
  registry: CatalogRegistry,
  input: {
    campaignId: string;
    ownerUserId: string;
    name: string;
    classSlug: string;
    raceSlug?: string;
    level: number;
    maxHp: number;
    currentHp: number;
    ac: number;
    abilities: Record<string, number>;
    gold?: number;
    inventory?: SheetJson["inventory"];
    /** Optional SRD options; each slug is validated against the campaign's locked catalog. */
    srd?: Pick<
      SheetJson,
      "speciesSlug" | "lineageSlug" | "backgroundSlug" | "subclassSlug" | "skills" | "savingThrows" | "spells" | "feats" | "proficiencyBonus" | "speed" | "hitDie"
    >;
    /** Server-computed extras (builder path): ability method, origin feat choices, pending levels… */
    extra?: Partial<SheetJson>;
  },
) {
  const campaign = getCampaign(db, input.campaignId);
  if (!campaign) throw new Error("Campaign not found");
  const { index } = registry.get(campaign.catalogId);
  const cls = getEntity(index, campaign.catalogId, "class", input.classSlug);
  const srd = input.srd ?? {};
  if (srd.speciesSlug) {
    const sp = getEntity(index, campaign.catalogId, "species", srd.speciesSlug);
    const lineages = ((sp.data as any).lineages ?? []) as Array<{ slug: string }>;
    if (srd.lineageSlug && !lineages.some((l) => l.slug === srd.lineageSlug)) {
      throw new Error(`Lineage ${srd.lineageSlug} is not an option for ${sp.name}`);
    }
  }
  if (srd.backgroundSlug) getEntity(index, campaign.catalogId, "background", srd.backgroundSlug);
  if (srd.subclassSlug) {
    const sub = getEntity(index, campaign.catalogId, "subclass", srd.subclassSlug);
    if ((sub.data as any).class !== cls.slug) throw new Error(`${sub.name} is not a ${cls.name} subclass`);
  }
  for (const sl of srd.spells ?? []) {
    const sp = getEntity(index, campaign.catalogId, "spell", sl);
    const classes = ((sp.data as any).classes ?? []) as string[];
    if (classes.length && !classes.includes(cls.slug)) throw new Error(`${sp.name} is not on the ${cls.name} spell list`);
  }
  for (const f of srd.feats ?? []) getEntity(index, campaign.catalogId, "feat", f);

  const speciesOrRace = srd.speciesSlug ?? input.raceSlug ?? "human";
  const sheet = normalizeSheet({
    catalogId: campaign.catalogId,
    speciesSlug: srd.speciesSlug ?? speciesOrRace,
    raceSlug: speciesOrRace,
    classSlug: input.classSlug,
    level: input.level,
    maxHp: input.maxHp,
    currentHp: Math.max(0, Math.min(input.maxHp, input.currentHp)),
    ac: input.ac,
    abilities: input.abilities,
    gold: input.gold ?? 10,
    inventory: input.inventory ?? [
      { slug: "torch", name: "Torch", qty: 3, category: "gear" },
      { slug: "rations-1-day", name: "Rations (1 day)", qty: 5, category: "gear" },
    ],
    conditions: [],
    ...Object.fromEntries(Object.entries(srd).filter(([, v]) => v !== undefined)),
    hitDie: srd.hitDie ?? ((cls.data as any).hitDie as number | undefined),
    ...(input.extra ?? {}),
  });
  const id = randomUUID();
  const now = new Date().toISOString();
  db.insert(characters)
    .values({
      id,
      campaignId: input.campaignId,
      ownerUserId: input.ownerUserId,
      name: input.name,
      catalogId: campaign.catalogId,
      sheetJson: JSON.stringify(sheet),
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return getCharacter(db, id)!;
}

export function getCharacter(db: Db, id: string) {
  const row = db.select().from(characters).where(eq(characters.id, id)).get();
  if (!row) return null;
  return {
    id: row.id,
    campaignId: row.campaignId,
    ownerUserId: row.ownerUserId,
    name: row.name,
    catalogId: row.catalogId,
    sheet: normalizeSheet(JSON.parse(row.sheetJson) as SheetJson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listCharactersForCampaign(db: Db, campaignId: string) {
  return db
    .select()
    .from(characters)
    .where(eq(characters.campaignId, campaignId))
    .all()
    .map((row) => ({
      id: row.id,
      campaignId: row.campaignId,
      ownerUserId: row.ownerUserId,
      name: row.name,
      catalogId: row.catalogId,
      sheet: normalizeSheet(JSON.parse(row.sheetJson) as SheetJson),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
}

export function updateCharacterHp(db: Db, characterId: string, delta: number) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new Error("Character not found");
  const sheet = saveSheet(db, characterId, applyHpDelta(ch.sheet, delta));
  if (ch.sheet.currentHp > 0 && sheet.currentHp <= 0) {
    emitMoment(ch.campaignId, {
      kind: "pc-down",
      title: MOMENT_DEFAULTS["pc-down"].title,
      line: `${ch.name} falls — death saves begin.`,
      artUrl: MOMENT_DEFAULTS["pc-down"].art,
      insetUrl: resolvePortraitUrl(sheet),
      characterId: ch.id,
    });
  }
  return sheet;
}

export function isCampaignDm(db: Db, campaignId: string, userId: string): boolean {
  const campaign = getCampaign(db, campaignId);
  if (!campaign) return false;
  if (campaign.createdBy === userId) return true;
  const members = db
    .select()
    .from(campaignMembers)
    .where(eq(campaignMembers.campaignId, campaignId))
    .all();
  const me = members.find((m) => m.userId === userId);
  return me?.role === "owner" || me?.role === "dm";
}

export function assertCanEditCharacter(
  db: Db,
  characterId: string,
  userId: string,
  opts?: { requireDm?: boolean },
) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new Error("Character not found");
  const isOwner = ch.ownerUserId === userId;
  const isDm = isCampaignDm(db, ch.campaignId, userId);
  if (opts?.requireDm) {
    if (!isDm) throw new Error("DM only");
  } else if (!isOwner && !isDm) {
    throw new Error("Not allowed");
  }
  return { character: ch, isDm, isOwner };
}

export function characterAdjustGold(db: Db, characterId: string, delta: number) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new Error("Character not found");
  return saveSheet(db, characterId, adjustGold(ch.sheet, delta));
}

export function characterAdjustCoins(db: Db, characterId: string, delta: Record<string, number>) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new Error("Character not found");
  return saveSheet(db, characterId, adjustCoins(ch.sheet, delta as any));
}

export function characterGrantItem(
  db: Db,
  registry: CatalogRegistry,
  characterId: string,
  input: { slug: string; qty?: number; name?: string; category?: string },
) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new Error("Character not found");
  const { index } = registry.get(ch.catalogId);
  let name = input.name;
  let category = input.category;
  try {
    const ent = getEntity(index, ch.catalogId, "item", input.slug);
    name = name ?? ent.name;
    category = category ?? (ent.data.category as string | undefined);
  } catch {
    if (!name) name = input.slug;
  }
  return saveSheet(
    db,
    characterId,
    grantItem(ch.sheet, {
      slug: input.slug,
      name: name!,
      qty: input.qty ?? 1,
      category,
    }),
  );
}

export function characterTakeItem(db: Db, characterId: string, slug: string, qty = 1) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new Error("Character not found");
  return saveSheet(db, characterId, takeItem(ch.sheet, slug, qty));
}

export function characterApplyCondition(
  db: Db,
  registry: CatalogRegistry,
  characterId: string,
  slug: string,
  opts?: { secret?: boolean },
) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new Error("Character not found");
  const { index } = registry.get(ch.catalogId);
  getEntity(index, ch.catalogId, "condition", slug);
  return saveSheet(db, characterId, applySheetCondition(ch.sheet, slug, opts?.secret === undefined ? undefined : { secret: opts.secret }));
}

export function characterRemoveCondition(db: Db, characterId: string, slug: string) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new Error("Character not found");
  return saveSheet(db, characterId, removeSheetCondition(ch.sheet, slug));
}

export function characterSetPortrait(db: Db, characterId: string, portraitUrl: string | null) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new Error("Character not found");
  return saveSheet(db, characterId, { ...ch.sheet, portraitUrl });
}

export function setCharacterOwner(db: Db, characterId: string, ownerUserId: string) {
  const ch = getCharacter(db, characterId);
  if (!ch) throw new Error("Character not found");
  const updatedAt = new Date().toISOString();
  db.update(characters).set({ ownerUserId, updatedAt }).where(eq(characters.id, characterId)).run();
  return getCharacter(db, characterId);
}
