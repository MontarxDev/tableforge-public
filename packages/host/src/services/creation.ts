import { xpForLevel, buildSrdSheet, editionForCatalog, resolveOrigin, validateBaseAbilities, ABILITIES, formatOverrideText, type AbilityMethod, type SheetJson } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { getCampaign } from "./campaigns.js";
import { getAbilityRolls } from "./ability-rolls.js";
import { getTableSettings } from "./table-settings.js";
import { updateSpellbook, latestSessionId } from "./spellbook.js";
import { createCharacter, getCharacter, isCampaignDm } from "./characters.js";
import { clearAbilityRolls } from "./ability-rolls.js";
import { characters } from "../db/schema.js";
import { appendEvent } from "./event-log.js";
import { eq } from "drizzle-orm";

export class CreationError extends Error {
  constructor(public errors: string[]) {
    super(errors[0] ?? "Invalid character");
  }
}

/**
 * Builder path (body.abilityMethod present): rebuild the whole level-1 sheet on the server from the
 * player's choices (SRD data) instead of trusting client numbers. Starting level > 1 (DM table
 * setting) becomes pending level-ups, finished in the level-up wizard.
 */
export function buildCreation(db: Db, registry: CatalogRegistry, campaignId: string, userId: string, body: any) {
  const campaign = getCampaign(db, campaignId);
  if (!campaign) throw new CreationError(["Campaign not found"]);
  const settings = getTableSettings(db, campaignId);
  const edition = editionForCatalog(campaign.catalogId);
  const { index } = registry.get(campaign.catalogId);
  const get = (type: string, slug: string) => {
    const e = slug ? (index.get(`${type}:${slug}`) as any) : null;
    if (!e || e.catalogId !== campaign.catalogId) throw new CreationError([`Unknown ${type}: ${slug || "(none)"}`]);
    return e;
  };
  const method = String(body.abilityMethod) as AbilityMethod;
  if (!settings.abilityMethods.includes(method)) throw new CreationError([`Your DM hasn't enabled ${method === "pointbuy" ? "point buy" : method === "roll" ? "rolled" : "standard array"} ability scores`]);
  const base: Record<string, number> = {};
  for (const a of ABILITIES) base[a] = Number(body.baseAbilities?.[a]);
  const rolls = method === "roll" ? getAbilityRolls(db, campaignId, userId) : null;
  const abErr = validateBaseAbilities(method, base, rolls ? rolls.map((r) => r.total) : null);
  if (abErr.length) throw new CreationError(abErr);
  const cls = get("class", body.classSlug);
  const allowPartial = Boolean(body.dmOverride) && isCampaignDm(db, campaignId, userId);
  if (cls.data?.partial && !allowPartial) {
    const src = cls.data.source ? ` from ${cls.data.source}` : "";
    throw new CreationError([`${cls.name}${src} is only partly imported, so you can't build a character from it yet.`]);
  }
  const species = get("species", body.speciesSlug ?? body.raceSlug);
  const background = get("background", body.backgroundSlug);
  const allSkills: string[] = Array.isArray(body.skills) ? body.skills.map(String) : [];
  const extraIn = new Set<string>([...(body.speciesSkills ?? []), ...Object.values(body.featChoices ?? {}).flatMap((f: any) => f?.skills ?? [])]);
  const classSkills = allSkills.filter((s) => !extraIn.has(s));
  let sheet: SheetJson;
  try {
    sheet = buildSrdSheet({
      catalogId: campaign.catalogId,
      edition,
      cls,
      species,
      lineageSlug: body.lineageSlug || null,
      background,
      baseAbilities: base as any,
      backgroundBonus: body.backgroundBonus === "all" || !body.backgroundBonus ? "all" : { plus2: body.backgroundBonus.plus2, plus1: body.backgroundBonus.plus1 },
      classKit: Number(body.classKit ?? 0),
      backgroundKit: Number(body.backgroundKit ?? 0),
      skills: classSkills,
      itemInfo: (slug) => (index.get(`item:${slug}`) as any)?.data,
    });
  } catch (e: any) {
    throw new CreationError([e.message]);
  }
  const lineages = (species.data?.lineages ?? []) as Array<{ slug: string }>;
  if (body.lineageSlug && !lineages.some((l) => l.slug === body.lineageSlug)) throw new CreationError([`Lineage ${body.lineageSlug} is not an option for ${species.name}`]);
  const need = cls.data?.skillChoices?.choose ?? 0;
  const picked = classSkills.filter((s) => !(background.data?.skillProficiencies ?? []).includes(s));
  if (need && picked.length !== need) throw new CreationError([`${cls.name}: choose ${need} skills`]);
  const feats = [...index.values()].filter((e: any) => e.entityType === "feat" && e.catalogId === campaign.catalogId) as any[];
  const origin = resolveOrigin({
    edition,
    background,
    species,
    feats,
    originFeat: body.originFeat ?? null,
    featChoices: body.featChoices ?? {},
    speciesSkills: Array.isArray(body.speciesSkills) ? body.speciesSkills : [],
    baseSkills: sheet.skills ?? [],
  });
  if (origin.errors.length) throw new CreationError(origin.errors);
  // Level-1 Expertise (Rogue): two of the character's skill proficiencies.
  const l1: string[] = ((cls.data?.levels ?? []).find((l: any) => l.level === 1)?.features ?? []) as string[];
  const finalSkills = [...new Set([...(sheet.skills ?? []), ...origin.extraSkills])];
  let expertise: string[] = [];
  if (l1.includes("Expertise")) {
    expertise = Array.isArray(body.expertise) ? [...new Set(body.expertise.map(String))] as string[] : [];
    if (expertise.length !== 2 || expertise.some((s) => !finalSkills.includes(s))) throw new CreationError([`${cls.name} Expertise: choose 2 of your skill proficiencies`]);
  }
  const name = String(body.name ?? "").trim();
  if (!name) throw new CreationError(["Name your character"]);
  const startingLevel = Math.max(1, Math.min(20, settings.startingLevel));
  const extra: Partial<SheetJson> = {
    abilityMethod: method,
    expertise,
    featChoices: origin.featChoices,
    pendingLevels: startingLevel - 1,
    xp: settings.advancement === "xp" ? xpForLevel(startingLevel) : 0,
    classes: [{ slug: cls.slug, level: 1, hitDie: cls.data?.hitDie, subclassSlug: null }],
  } as any;
  return {
    input: {
      name: name.slice(0, 60),
      classSlug: cls.slug,
      raceSlug: species.slug,
      level: 1,
      maxHp: sheet.maxHp,
      currentHp: sheet.maxHp,
      ac: sheet.ac,
      abilities: sheet.abilities,
      gold: sheet.gold,
      inventory: sheet.inventory,
      srd: {
        speciesSlug: species.slug,
        lineageSlug: body.lineageSlug || null,
        backgroundSlug: background.slug,
        subclassSlug: null,
        skills: [...new Set([...(sheet.skills ?? []), ...origin.extraSkills])],
        savingThrows: sheet.savingThrows,
        feats: origin.feats,
        proficiencyBonus: sheet.proficiencyBonus,
        speed: sheet.speed,
        hitDie: sheet.hitDie,
      },
    },
    extra,
    magicInitiateList: origin.magicInitiateList,
    usedRolls: method === "roll",
    allowPartialClass: Boolean(cls.data?.partial) && allowPartial,
  };
}


/** Builder path end to end: rebuild the sheet, create the character, apply the spellbook (rolled back on error). */
export function createFromBuilder(db: Db, registry: CatalogRegistry, campaignId: string, userId: string, body: any) {
  const built = buildCreation(db, registry, campaignId, userId, body);
  const ch = createCharacter(db, registry, { campaignId, ownerUserId: userId, ...built.input, extra: built.extra });
  const book = body.spellbook && typeof body.spellbook === "object" ? body.spellbook : {};
  try {
    updateSpellbook(db, registry, ch.id, { ...book, options: { ...(book.options ?? {}), magicInitiateList: built.magicInitiateList ?? book.options?.magicInitiateList ?? null } });
  } catch (e) {
    db.delete(characters).where(eq(characters.id, ch.id)).run();
    throw e;
  }
  if (built.usedRolls) clearAbilityRolls(db, campaignId, userId);
  const made = getCharacter(db, ch.id);
  if (built.allowPartialClass && made) {
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 400) : "";
    const text = formatOverrideText({
      kind: "creation",
      action: "allow_partial_class",
      characterName: made.name,
      reason,
      detail: String(body.classSlug ?? ""),
      actor: "dm",
    });
    const sid = latestSessionId(db, campaignId);
    if (sid) {
      appendEvent(db, sid, "dm_override", {
        kind: "creation",
        action: "allow_partial_class",
        characterId: made.id,
        characterName: made.name,
        reason,
        text,
        actor: "dm",
        byUserId: userId,
      });
    }
  }
  return made;
}
