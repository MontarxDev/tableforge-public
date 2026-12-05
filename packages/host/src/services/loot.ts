import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  addPurse,
  emptyPurse,
  formatPurse,
  grantItem,
  isRareLoot,
  MOMENT_DEFAULTS,
  itemArtUrl,
  itemPriceCp,
  normalizePurse,
  normalizeRarity,
  normalizeSheet,
  purseCp,
  rollLoot,
  splitCoins,
  withPurse,
  type LootItem,
  type Purse,
  type Rarity,
  type SheetJson,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { characters } from "../db/schema.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { getCampaign } from "./campaigns.js";
import { getCharacter, isCampaignDm, listCharactersForCampaign } from "./characters.js";
import { appendEvent } from "./event-log.js";
import { latestSessionId } from "./spellbook.js";
import { getSession } from "./sessions.js";
import { maybeRareLootMoment } from "./rare-loot.js";
import { emitMoment } from "./moments.js";

export class LootError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export type PileItem = LootItem & { id: string; claims: string[]; awardedTo?: string | null };
export type LootPile = { id: string; campaignId: string; source: string; table: string; coins: Purse; items: PileItem[]; recipients: string[]; status: "open" | "done"; createdAt: string; coinsSplit: boolean };

function ensure(db: Db) {
  db.$client.exec(`CREATE TABLE IF NOT EXISTS loot (
    id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, source TEXT NOT NULL, table_name TEXT NOT NULL, coins_json TEXT NOT NULL,
    items_json TEXT NOT NULL, recipients_json TEXT NOT NULL, status TEXT NOT NULL, coins_split INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS loot_campaign ON loot(campaign_id, status);`);
}
const toPile = (r: any): LootPile => ({ id: r.id, campaignId: r.campaign_id, source: r.source, table: r.table_name, coins: JSON.parse(r.coins_json), items: JSON.parse(r.items_json), recipients: JSON.parse(r.recipients_json), status: r.status, createdAt: r.created_at, coinsSplit: Boolean(r.coins_split) });
export function getLoot(db: Db, id: string) {
  ensure(db);
  const r = db.$client.prepare("SELECT * FROM loot WHERE id = ?").get(id);
  return r ? toPile(r) : null;
}
export function listLoot(db: Db, campaignId: string, opts: { all?: boolean } = {}) {
  ensure(db);
  return db.$client.prepare(`SELECT * FROM loot WHERE campaign_id = ? ${opts.all ? "" : "AND status = 'open'"} ORDER BY created_at DESC LIMIT 20`).all(campaignId).map(toPile);
}
function save(db: Db, p: LootPile) {
  db.$client.prepare("UPDATE loot SET coins_json=?, items_json=?, recipients_json=?, status=?, coins_split=? WHERE id=?").run(JSON.stringify(p.coins), JSON.stringify(p.items), JSON.stringify(p.recipients), p.status, p.coinsSplit ? 1 : 0, p.id);
}
function sessionFor(db: Db, campaignId: string, sessionId?: string | null) {
  if (sessionId && getSession(db, sessionId)?.campaignId === campaignId) return sessionId;
  return latestSessionId(db, campaignId);
}
function saveSheet(db: Db, id: string, sheet: SheetJson) {
  const n = normalizeSheet(sheet);
  db.update(characters).set({ sheetJson: JSON.stringify(n), updatedAt: new Date().toISOString() }).where(eq(characters.id, id)).run();
  return n;
}
function catalogItems(registry: CatalogRegistry, catalogId: string) {
  const { index } = registry.get(catalogId);
  return [...index.values()].filter((e: any) => e.entityType === "item" && e.catalogId === catalogId) as any[];
}

/** Roll on the Tableforge treasure tables (preview; nothing is saved). */
export function generateLoot(db: Db, registry: CatalogRegistry, campaignId: string, input: { kind?: string; cr?: number; maxRarity?: string }) {
  const campaign = getCampaign(db, campaignId);
  if (!campaign) throw new LootError("Campaign not found", 404);
  return rollLoot({ kind: input.kind === "hoard" ? "hoard" : "individual", cr: Number(input.cr ?? 1), items: catalogItems(registry, campaign.catalogId), maxRarity: normalizeRarity(input.maxRarity) ?? undefined });
}

/** Resolve item slugs or names against the campaign catalog. */
export function resolveItems(registry: CatalogRegistry, catalogId: string, refs: Array<string | { slug?: string; name?: string; qty?: number }>): { items: LootItem[]; missing: string[] } {
  const all = catalogItems(registry, catalogId);
  const items: LootItem[] = [];
  const missing: string[] = [];
  for (const ref of refs) {
    const r = typeof ref === "string" ? { slug: ref, name: ref } : ref;
    const key = String(r.slug ?? r.name ?? "").trim().toLowerCase();
    if (!key) continue;
    const ent = all.find((e) => e.slug === key) ?? all.find((e) => e.name.toLowerCase() === key) ?? all.find((e) => e.slug === key.replace(/[^a-z0-9]+/g, "-"));
    if (!ent) {
      missing.push(String(r.name ?? r.slug));
      continue;
    }
    const rarity = normalizeRarity(ent.data?.rarity);
    items.push({ slug: ent.slug, name: ent.name, category: String(ent.data?.category ?? "gear"), qty: Math.max(1, Math.floor(Number((r as any).qty ?? 1))), rarity, valueCp: itemPriceCp(ent), magic: Boolean(rarity || ent.data?.magic) });
  }
  return { items, missing };
}

export function awardLoot(db: Db, registry: CatalogRegistry, campaignId: string, input: { source?: string; table?: string; coins?: Partial<Purse>; items?: LootItem[]; recipients?: string[]; userId: string; sessionId?: string | null }) {
  ensure(db);
  const campaign = getCampaign(db, campaignId);
  if (!campaign) throw new LootError("Campaign not found", 404);
  const party = listCharactersForCampaign(db, campaignId);
  const recipients = (input.recipients?.length ? party.filter((c) => input.recipients!.includes(c.id)) : party).map((c) => c.id);
  if (!recipients.length) throw new LootError("No characters to share the loot");
  const coins = normalizePurse(input.coins ?? {});
  const items: PileItem[] = (input.items ?? []).slice(0, 40).map((it) => ({ ...it, id: randomUUID().slice(0, 8), claims: [], awardedTo: null }));
  if (!purseCp(coins) && !items.length) throw new LootError("Nothing to award");
  const pile: LootPile = { id: randomUUID(), campaignId, source: String(input.source ?? "").trim().slice(0, 80) || "Treasure", table: String(input.table ?? "DM award").slice(0, 80), coins, items, recipients, status: "open", createdAt: new Date().toISOString(), coinsSplit: false };
  db.$client
    .prepare("INSERT INTO loot (id, campaign_id, source, table_name, coins_json, items_json, recipients_json, status, coins_split, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
    .run(pile.id, campaignId, pile.source, pile.table, JSON.stringify(coins), JSON.stringify(items), JSON.stringify(recipients), "open", 0, input.userId, pile.createdAt);
  const sid = sessionFor(db, campaignId, input.sessionId);
  const bits = [purseCp(coins) ? formatPurse(coins) : "", ...items.map((i) => `${i.qty > 1 ? `${i.qty} × ` : ""}${shownName(i)}`)].filter(Boolean);
  const text = `Treasure from ${pile.source}: ${bits.slice(0, 6).join(", ")}${bits.length > 6 ? ` and ${bits.length - 6} more` : ""}. Divide it from the Loot card.`;
  if (sid) appendEvent(db, sid, "loot_found", { lootId: pile.id, text, byUserId: input.userId });
  const rare = items.find((i) => isRareLoot(i.rarity));
  if (rare) {
    emitMoment(campaignId, { kind: "rare-loot", title: "Treasure!", line: `Among the spoils of ${pile.source}: an unidentified ${rare.category === "gear" ? "item" : rare.category} (${rare.rarity}) — a short rest with it reveals what it is.`, artUrl: MOMENT_DEFAULTS["rare-loot"].art, insetUrl: itemArtUrl(rare.slug, { category: rare.category, name: rare.name }), characterId: null });
  }
  return pile;
}

/** Placeholder slug players see for their n-th unidentified item (the real slug never leaves the server). */
export const UNIDENTIFIED_SLUG = "unidentified-";
const MASK_KEYS = ["valueCp", "note", "description", "desc", "data", "text"];
/** A magic item as a player may see it before it is identified: what it looks like, never what it is. */
export function maskUnidentifiedItem<T extends Record<string, any>>(it: T, n: number): T {
  const out: any = { ...it, name: shownName({ ...it, magic: true } as any).replace(/^an /, "Unidentified ").replace(/^Unidentified unidentified /, "Unidentified "), slug: `${UNIDENTIFIED_SLUG}${n}`, identified: false };
  out.name = out.name.charAt(0).toUpperCase() + out.name.slice(1);
  for (const k of MASK_KEYS) delete out[k];
  return out;
}
/** Player-facing copy of a sheet: unidentified items are masked (inventory and the offline phone sheet). */
export function maskSheetForPlayer<S extends Record<string, any>>(sheet: S): S {
  if (!sheet || !Array.isArray(sheet.inventory) || !sheet.inventory.some((x: any) => x?.identified === false)) return sheet;
  let n = 0;
  const inventory = sheet.inventory.map((x: any) => (x?.identified === false ? maskUnidentifiedItem(x, n++) : x));
  return { ...sheet, inventory };
}
/** Map a masked slug a player sent back to the real one (n-th unidentified item). */
export function unmaskSlug(sheet: { inventory?: any[] } | null | undefined, slug: string): string {
  if (!slug.startsWith(UNIDENTIFIED_SLUG)) return slug;
  const n = Number(slug.slice(UNIDENTIFIED_SLUG.length));
  const real = (sheet?.inventory ?? []).filter((x: any) => x?.identified === false)[n];
  return real?.slug ?? slug;
}
export function maskCharacterForViewer<C extends { sheet: any; campaignId?: string }>(db: Db, ch: C, userId: string): C {
  if (!ch || !ch.campaignId) return ch;
  return isCampaignDm(db, ch.campaignId, userId) ? ch : { ...ch, sheet: maskSheetForPlayer(ch.sheet) };
}

export function lootView(db: Db, p: LootPile, opts: { isDm?: boolean } = {}) {
  const names = new Map(listCharactersForCampaign(db, p.campaignId).map((c) => [c.id, c.name]));
  // Players' phones never receive what an unidentified magic item really is (only the DM does).
  let n = 0;
  const items = opts.isDm ? p.items : p.items.map((i) => (i.magic ? { ...maskUnidentifiedItem(i as any, n++), artUrl: itemArtUrl("", { category: i.category }) } : i));
  return { ...p, recipientsDetail: p.recipients.map((id) => ({ id, name: names.get(id) ?? "?" })), items: items.map((i: any) => ({ ...i, artUrl: i.artUrl ?? itemArtUrl(i.slug, { category: i.category, name: i.name }), claimNames: i.claims.map((c: string) => names.get(c) ?? "?"), awardedName: i.awardedTo ? names.get(i.awardedTo) ?? null : null })), valueCp: purseCp(p.coins) };
}

function canAct(db: Db, p: LootPile, characterId: string, userId: string, isDm: boolean) {
  const ch = getCharacter(db, characterId);
  if (!ch || ch.campaignId !== p.campaignId || !p.recipients.includes(ch.id)) throw new LootError("Not part of this share", 403);
  if (!isDm && ch.ownerUserId !== userId) throw new LootError("Not your character", 403);
  return ch;
}

export function claimItem(db: Db, lootId: string, input: { itemId: string; characterId: string; userId: string; isDm: boolean; sessionId?: string | null }) {
  const p = getLoot(db, lootId);
  if (!p || p.status !== "open") throw new LootError("This loot is already divided", 404);
  const ch = canAct(db, p, input.characterId, input.userId, input.isDm);
  const it = p.items.find((i) => i.id === input.itemId);
  if (!it || it.awardedTo) throw new LootError("Item already taken");
  it.claims = it.claims.includes(ch.id) ? it.claims.filter((c) => c !== ch.id) : [...it.claims, ch.id];
  save(db, p);
  const sid = sessionFor(db, p.campaignId, input.sessionId);
  if (sid) appendEvent(db, sid, "loot_update", { lootId: p.id });
  return p;
}

/** DM: hand an item straight to a character. */
export function assignItem(db: Db, registry: CatalogRegistry, lootId: string, input: { itemId: string; characterId: string; userId: string; sessionId?: string | null }) {
  const p = getLoot(db, lootId);
  if (!p || p.status !== "open") throw new LootError("This loot is already divided", 404);
  const it = p.items.find((i) => i.id === input.itemId);
  if (!it || it.awardedTo) throw new LootError("Item already taken");
  const ch = getCharacter(db, input.characterId);
  if (!ch || ch.campaignId !== p.campaignId) throw new LootError("Character not found", 404);
  give(db, ch.id, it);
  it.awardedTo = ch.id;
  finish(p);
  save(db, p);
  const sid = sessionFor(db, p.campaignId, input.sessionId);
  if (sid) appendEvent(db, sid, "loot_split", { lootId: p.id, text: `${ch.name} takes ${shownName(it)}.`, byUserId: input.userId });
  maybeRareLootMoment(db, registry, ch.id, it.slug, sid);
  return p;
}

/** What players read in the table log: magic loot stays unidentified (5e 2014) until a short rest or Identify. */
export function shownName(it: { name: string; magic?: boolean; rarity?: string | null; category?: string }) {
  return it.magic ? `an unidentified ${it.rarity ? `${it.rarity} ` : ""}${it.category && it.category !== "gear" ? it.category.replace(/-/g, " ") : "magic item"}` : it.name;
}

function give(db: Db, characterId: string, it: PileItem) {
  const ch = getCharacter(db, characterId)!;
  let sheet = grantItem(ch.sheet, { slug: it.slug, name: it.name, qty: it.qty, category: it.category });
  if (it.valueCp && (it.category === "treasure" || !it.magic)) {
    const inv = sheet.inventory!.find((x) => x.slug === it.slug);
    if (inv && it.category === "treasure") inv.valueCp = it.valueCp;
  }
  if (it.rarity) {
    const inv = sheet.inventory!.find((x) => x.slug === it.slug);
    if (inv) inv.rarity = it.rarity;
  }
  // Magic loot arrives unidentified (5e 2014: a short rest with it, or Identify, reveals it).
  if (it.magic) {
    const had = (ch.sheet.inventory ?? []).some((x: any) => x.slug === it.slug && x.identified !== false);
    const inv = sheet.inventory!.find((x) => x.slug === it.slug);
    if (inv && !had) inv.identified = false;
  }
  sheet = saveSheet(db, characterId, sheet);
  return sheet;
}
const finish = (p: LootPile) => {
  if (p.coinsSplit && p.items.every((i) => i.awardedTo)) p.status = "done";
};

/** Divide the spoils: even coin shares; each claimed item goes to its claimant (ties: d20 roll-off). Unclaimed items stay in the pile. */
export function distributeLoot(db: Db, registry: CatalogRegistry, lootId: string, input: { userId: string; isDm: boolean; sessionId?: string | null; rng?: () => number }) {
  const p = getLoot(db, lootId);
  if (!p || p.status !== "open") throw new LootError("This loot is already divided", 404);
  const party = listCharactersForCampaign(db, p.campaignId).filter((c) => p.recipients.includes(c.id));
  if (!input.isDm && !party.some((c) => c.ownerUserId === input.userId)) throw new LootError("Only the party can divide this", 403);
  const rng = input.rng ?? Math.random;
  const lines: string[] = [];
  if (!p.coinsSplit && purseCp(p.coins) > 0 && party.length) {
    const shares = splitCoins(p.coins, party.length);
    party.forEach((c, i) => {
      const ch = getCharacter(db, c.id)!;
      saveSheet(db, c.id, withPurse(ch.sheet, addPurse(ch.sheet.coins ?? emptyPurse(), shares[i])));
    });
    lines.push(`${formatPurse(shares[0])} each`);
    p.coins = emptyPurse();
    p.coinsSplit = true;
  } else p.coinsSplit = true;
  const winners: Array<{ ch: string; slug: string }> = [];
  for (const it of p.items) {
    if (it.awardedTo || !it.claims.length) continue;
    let winner = it.claims[0];
    if (it.claims.length > 1) {
      const rolls = it.claims.map((c) => ({ c, r: 1 + Math.floor(rng() * 20) }));
      rolls.sort((a, b) => b.r - a.r);
      while (rolls.length > 1 && rolls[0].r === rolls[1].r) {
        for (const x of rolls) x.r = 1 + Math.floor(rng() * 20);
        rolls.sort((a, b) => b.r - a.r);
      }
      winner = rolls[0].c;
      const nm = (id: string) => party.find((x) => x.id === id)?.name ?? "?";
      lines.push(`${shownName(it)}: roll-off ${rolls.map((x) => `${nm(x.c)} ${x.r}`).join(", ")} → ${nm(winner)}`);
    } else lines.push(`${party.find((x) => x.id === winner)?.name ?? "?"} takes ${shownName(it)}`);
    give(db, winner, it);
    it.awardedTo = winner;
    winners.push({ ch: winner, slug: it.slug });
  }
  finish(p);
  save(db, p);
  const sid = sessionFor(db, p.campaignId, input.sessionId);
  const left = p.items.filter((i) => !i.awardedTo).length;
  const text = `Spoils of ${p.source} divided: ${lines.join("; ") || "nothing claimed yet"}${left ? `. ${left} item${left > 1 ? "s" : ""} still unclaimed` : ""}.`;
  if (sid) appendEvent(db, sid, "loot_split", { lootId: p.id, text, byUserId: input.userId });
  for (const w of winners) maybeRareLootMoment(db, registry, w.ch, w.slug, sid);
  return { pile: p, text };
}

export function dismissLoot(db: Db, lootId: string) {
  const p = getLoot(db, lootId);
  if (!p) throw new LootError("Not found", 404);
  p.status = "done";
  save(db, p);
  return p;
}

export type { Rarity };
