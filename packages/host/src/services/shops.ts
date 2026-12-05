import { shopRepModifier } from "./consequences.js";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  buildShopStock,
  formatCp,
  grantItem,
  itemPriceCp,
  normalizeRarity,
  normalizeSheet,
  receiveCp,
  rollDice,
  sellPriceCp,
  spendCp,
  SHOP_DEFAULT_NAME,
  SHOP_LABEL,
  SHOP_TYPES,
  skillBonus,
  type Rarity,
  type SheetJson,
  type ShopType,
  type StockItem,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { characters } from "../db/schema.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { getCampaign } from "./campaigns.js";
import { getCharacter } from "./characters.js";
import { appendEvent } from "./event-log.js";
import { latestSessionId } from "./spellbook.js";
import { getSession } from "./sessions.js";
import { getTableSettings } from "./table-settings.js";
import { maybeRareLootMoment } from "./rare-loot.js";

export class ShopError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export type Shop = {
  id: string;
  campaignId: string;
  name: string;
  type: ShopType;
  keeper: string;
  description: string;
  stock: StockItem[];
  priceMod: number;
  sellRate: number;
  rarityMax: Rarity | null;
  status: "open" | "closed";
  haggleDc: number;
  /** Settlement or faction the shop belongs to (reputation there moves prices). */
  settlement: string | null;
  createdAt: string;
};

function ensure(db: Db) {
  db.$client.exec(`CREATE TABLE IF NOT EXISTS shops (
    id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, keeper TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '', stock_json TEXT NOT NULL, price_mod REAL NOT NULL DEFAULT 1, sell_rate REAL NOT NULL DEFAULT 0.5,
    rarity_max TEXT, status TEXT NOT NULL DEFAULT 'open', haggle_dc INTEGER NOT NULL DEFAULT 15, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS shops_campaign ON shops(campaign_id, status);
  CREATE TABLE IF NOT EXISTS shop_haggles (shop_id TEXT NOT NULL, character_id TEXT NOT NULL, total INTEGER NOT NULL, success INTEGER NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (shop_id, character_id));`);
  const cols = db.$client.prepare("PRAGMA table_info(shops)").all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === "settlement")) db.$client.exec("ALTER TABLE shops ADD COLUMN settlement TEXT");
}

const rowToShop = (r: any): Shop => ({
  id: r.id,
  campaignId: r.campaign_id,
  name: r.name,
  type: r.type,
  keeper: r.keeper,
  description: r.description,
  stock: JSON.parse(r.stock_json),
  priceMod: r.price_mod,
  sellRate: r.sell_rate,
  rarityMax: r.rarity_max,
  status: r.status,
  haggleDc: r.haggle_dc,
  settlement: r.settlement ?? null,
  createdAt: r.created_at,
});

export function getShop(db: Db, id: string): Shop | null {
  ensure(db);
  const r = db.$client.prepare("SELECT * FROM shops WHERE id = ?").get(id);
  return r ? rowToShop(r) : null;
}
export function listShops(db: Db, campaignId: string, opts: { includeClosed?: boolean } = {}): Shop[] {
  ensure(db);
  const rows = db.$client.prepare(`SELECT * FROM shops WHERE campaign_id = ? ${opts.includeClosed ? "" : "AND status = 'open'"} ORDER BY created_at DESC LIMIT 30`).all(campaignId);
  return rows.map(rowToShop);
}
function saveShop(db: Db, s: Shop) {
  db.$client
    .prepare("UPDATE shops SET name=?, keeper=?, description=?, stock_json=?, price_mod=?, sell_rate=?, rarity_max=?, status=?, haggle_dc=?, settlement=?, updated_at=? WHERE id=?")
    .run(s.name, s.keeper, s.description, JSON.stringify(s.stock), s.priceMod, s.sellRate, s.rarityMax, s.status, s.haggleDc, s.settlement, new Date().toISOString(), s.id);
  return s;
}

function catalogItems(registry: CatalogRegistry, catalogId: string) {
  const { index } = registry.get(catalogId);
  return [...index.values()].filter((e: any) => e.entityType === "item" && e.catalogId === catalogId) as any[];
}
const editionOf = (catalogId: string) => (catalogId === "dnd.srd51.ccby.v1" ? "2014" : "2024") as "2024" | "2014";
function sessionFor(db: Db, campaignId: string, sessionId?: string | null) {
  if (sessionId && getSession(db, sessionId)?.campaignId === campaignId) return sessionId;
  return latestSessionId(db, campaignId);
}
function saveSheet(db: Db, id: string, sheet: SheetJson) {
  const n = normalizeSheet(sheet);
  db.update(characters).set({ sheetJson: JSON.stringify(n), updatedAt: new Date().toISOString() }).where(eq(characters.id, id)).run();
  return n;
}

export function openShop(db: Db, registry: CatalogRegistry, campaignId: string, input: { type: string; name?: string; keeper?: string; description?: string; rarityMax?: string; priceMod?: number; sellRate?: number; size?: number; settlement?: string | null; userId: string; sessionId?: string | null; announce?: boolean }) {
  ensure(db);
  const campaign = getCampaign(db, campaignId);
  if (!campaign) throw new ShopError("Campaign not found", 404);
  const type = String(input.type) as ShopType;
  if (!SHOP_TYPES.includes(type)) throw new ShopError(`Shop type must be one of ${SHOP_TYPES.join(", ")}`);
  const settings = getTableSettings(db, campaignId);
  const rarityMax = normalizeRarity(input.rarityMax) ?? (type === "magic" ? "uncommon" : null);
  const stock = buildShopStock({ edition: editionOf(campaign.catalogId), type, items: catalogItems(registry, campaign.catalogId), rarityMax: rarityMax ?? undefined, size: input.size });
  const now = new Date().toISOString();
  const shop: Shop = {
    id: randomUUID(),
    campaignId,
    name: String(input.name ?? "").trim().slice(0, 60) || SHOP_DEFAULT_NAME[type],
    type,
    keeper: String(input.keeper ?? "").trim().slice(0, 60),
    description: String(input.description ?? "").trim().slice(0, 300),
    stock,
    priceMod: clamp(Number(input.priceMod ?? 1), 0.25, 4),
    sellRate: clamp(Number(input.sellRate ?? settings.sellRate), 0, 1),
    rarityMax,
    settlement: input.settlement ? String(input.settlement).trim().slice(0, 80) || null : null,
    status: "open",
    haggleDc: 15,
    createdAt: now,
  };
  db.$client
    .prepare("INSERT INTO shops (id, campaign_id, name, type, keeper, description, stock_json, price_mod, sell_rate, rarity_max, status, haggle_dc, settlement, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(shop.id, campaignId, shop.name, shop.type, shop.keeper, shop.description, JSON.stringify(shop.stock), shop.priceMod, shop.sellRate, shop.rarityMax, shop.status, shop.haggleDc, shop.settlement, now, now);
  const sid = sessionFor(db, campaignId, input.sessionId);
  if (sid && input.announce !== false) appendEvent(db, sid, "shop_open", { shopId: shop.id, name: shop.name, type, text: `${shop.name} is open for business${shop.keeper ? ` — ${shop.keeper} behind the counter` : ""}. Browse it on your phone.`, byUserId: input.userId });
  return shop;
}

const clamp = (n: number, lo: number, hi: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo);

export function updateShop(db: Db, registry: CatalogRegistry, shopId: string, patch: any, opts: { userId: string; sessionId?: string | null }) {
  const s = getShop(db, shopId);
  if (!s) throw new ShopError("Shop not found", 404);
  const wasOpen = s.status === "open";
  if (typeof patch.name === "string" && patch.name.trim()) s.name = patch.name.trim().slice(0, 60);
  if (typeof patch.keeper === "string") s.keeper = patch.keeper.trim().slice(0, 60);
  if (typeof patch.description === "string") s.description = patch.description.trim().slice(0, 300);
  if (patch.priceMod !== undefined) s.priceMod = clamp(Number(patch.priceMod), 0.25, 4);
  if (patch.sellRate !== undefined) s.sellRate = clamp(Number(patch.sellRate), 0, 1);
  if (patch.status === "open" || patch.status === "closed") s.status = patch.status;
  if (patch.haggleDc !== undefined) s.haggleDc = Math.round(clamp(Number(patch.haggleDc), 5, 30));
  if (patch.settlement !== undefined) s.settlement = patch.settlement ? String(patch.settlement).trim().slice(0, 80) || null : null;
  if (Array.isArray(patch.stockEdits)) {
    const campaign = getCampaign(db, s.campaignId)!;
    const { index } = registry.get(campaign.catalogId);
    for (const ed of patch.stockEdits) {
      const i = s.stock.findIndex((x) => x.slug === ed.slug);
      if (ed.remove) {
        if (i >= 0) s.stock.splice(i, 1);
        continue;
      }
      if (i >= 0) {
        if (ed.priceCp !== undefined) s.stock[i].priceCp = Math.max(0, Math.round(Number(ed.priceCp)));
        if (ed.qty !== undefined) s.stock[i].qty = ed.qty === null ? null : Math.max(0, Math.round(Number(ed.qty)));
      } else {
        const ent = index.get(`item:${ed.slug}`) as any;
        if (!ent || ent.catalogId !== campaign.catalogId) throw new ShopError(`Unknown item ${ed.slug}`);
        const price = ed.priceCp !== undefined ? Math.max(0, Math.round(Number(ed.priceCp))) : itemPriceCp(ent);
        if (price === null) throw new ShopError(`${ent.name} has no SRD price — set one`);
        s.stock.push({ slug: ent.slug, name: ent.name, category: String(ent.data?.category ?? "gear"), priceCp: price, qty: ed.qty === undefined ? 1 : ed.qty, rarity: normalizeRarity(ent.data?.rarity) });
      }
    }
  }
  saveShop(db, s);
  const sid = sessionFor(db, s.campaignId, opts.sessionId);
  if (sid && wasOpen && s.status === "closed") appendEvent(db, sid, "shop_close", { shopId: s.id, name: s.name, text: `${s.name} closes its doors.`, byUserId: opts.userId });
  if (sid && !wasOpen && s.status === "open") appendEvent(db, sid, "shop_open", { shopId: s.id, name: s.name, type: s.type, text: `${s.name} is open for business.`, byUserId: opts.userId });
  return s;
}

function haggle(db: Db, shopId: string, characterId: string) {
  ensure(db);
  return db.$client.prepare("SELECT * FROM shop_haggles WHERE shop_id = ? AND character_id = ?").get(shopId, characterId) as { total: number; success: number } | undefined;
}
/**
 * Haggle result shifts prices 10% in the character's favour at this shop (success only). Reputation with the keeper
 * (or the shop's settlement/faction) and the party's wanted level there move prices too — or end trade entirely.
 */
export function priceFor(s: Shop, characterId: string | null, db: Db) {
  const h = characterId ? haggle(db, s.id, characterId) : undefined;
  const bonus = h?.success ? 0.1 : 0;
  const rep = shopRepModifier(db, s.campaignId, s);
  return {
    buy: (item: StockItem) => Math.max(item.priceCp ? 1 : 0, Math.round(item.priceCp * s.priceMod * rep.mult * (1 - bonus))),
    sellBonus: bonus,
    /** Friendly keepers pay a little more, hostile ones less (inverse of the buy multiplier). */
    sellMult: 1 / rep.mult,
    rep,
    haggled: h ? { total: h.total, success: Boolean(h.success) } : null,
  };
}

export function shopView(db: Db, registry: CatalogRegistry, s: Shop, viewer: { characterId: string | null; isDm: boolean }) {
  const p = priceFor(s, viewer.characterId, db);
  const campaign = getCampaign(db, s.campaignId)!;
  const { index } = registry.get(campaign.catalogId);
  // What this shop would pay for the viewer's items.
  let offers: Array<{ slug: string; name: string; qty: number; offerCp: number | null; reason?: string }> = [];
  if (viewer.characterId) {
    const ch = getCharacter(db, viewer.characterId);
    offers = (ch?.sheet.inventory ?? []).map((it) => {
      const offer = sellOffer(s, index, it, p.sellBonus, p.sellMult);
      return { slug: it.slug, name: it.name, qty: it.qty, offerCp: p.rep.refuse ? null : offer.cp, reason: p.rep.refuse ? p.rep.reason ?? undefined : offer.reason };
    });
  }
  return {
    id: s.id,
    name: s.name,
    type: s.type,
    typeLabel: SHOP_LABEL[s.type],
    keeper: s.keeper,
    description: s.description,
    status: s.status,
    sellRate: s.sellRate,
    priceMod: s.priceMod,
    rarityMax: s.rarityMax,
    haggleDc: viewer.isDm ? s.haggleDc : undefined,
    haggled: p.haggled,
    settlement: s.settlement,
    reputation: p.rep.reason || p.rep.refuse ? { note: p.rep.refuse ? p.rep.reason : `Prices: ${p.rep.reason}`, refuse: p.rep.refuse, mult: p.rep.mult } : null,
    stock: s.stock.map((it) => ({ ...it, listCp: it.priceCp, priceCp: p.buy(it) })),
    offers,
  };
}

function sellOffer(s: Shop, index: Map<string, any>, it: { slug: string; valueCp?: number; category?: string }, bonus: number, mult = 1): { cp: number | null; reason?: string } {
  const o = sellOfferBase(s, index, it, bonus);
  return o.cp == null || mult === 1 ? o : { cp: Math.max(1, Math.round(o.cp * mult)) };
}
function sellOfferBase(s: Shop, index: Map<string, any>, it: { slug: string; valueCp?: number; category?: string }, bonus: number): { cp: number | null; reason?: string } {
  if (s.type === "tavern") return { cp: null, reason: "The tavern isn't buying" };
  if (it.category === "treasure" && it.valueCp) return { cp: sellPriceCp(it.valueCp, { treasure: true, sellRate: s.sellRate }) };
  const ent = index.get(`item:${it.slug}`);
  const list = ent ? itemPriceCp(ent) : it.valueCp ?? null;
  if (!list) return { cp: null, reason: "No market value" };
  const magic = Boolean(normalizeRarity(ent?.data?.rarity));
  if (magic && s.type !== "magic") return { cp: null, reason: "Only a magic shop buys magic items" };
  return { cp: sellPriceCp(list, { sellRate: s.sellRate, bonus }) };
}

function assertOwner(db: Db, characterId: string, userId: string, isDm: boolean, campaignId: string) {
  const ch = getCharacter(db, characterId);
  if (!ch || ch.campaignId !== campaignId) throw new ShopError("Character not found", 404);
  if (!isDm && ch.ownerUserId !== userId) throw new ShopError("Not your character", 403);
  return ch;
}

export function buy(db: Db, registry: CatalogRegistry, shopId: string, input: { characterId: string; slug: string; qty?: number; userId: string; isDm: boolean; sessionId?: string | null }) {
  const s = getShop(db, shopId);
  if (!s) throw new ShopError("Shop not found", 404);
  if (s.status !== "open") throw new ShopError(`${s.name} is closed`);
  const ch = assertOwner(db, input.characterId, input.userId, input.isDm, s.campaignId);
  const qty = Math.max(1, Math.min(100, Math.floor(Number(input.qty ?? 1))));
  const item = s.stock.find((x) => x.slug === input.slug);
  if (!item) throw new ShopError("Not in stock");
  if (item.qty !== null && item.qty < qty) throw new ShopError(item.qty ? `Only ${item.qty} left` : "Sold out");
  const pf = priceFor(s, ch.id, db);
  if (pf.rep.refuse) throw new ShopError(pf.rep.reason ?? "They won't trade with you", 403);
  const each = pf.buy(item);
  const total = each * qty;
  let sheet: SheetJson;
  try {
    sheet = spendCp(ch.sheet, total);
  } catch {
    throw new ShopError(`Not enough coin: ${formatCp(total)} needed`);
  }
  if (!item.service) {
    const campaign = getCampaign(db, s.campaignId)!;
    const ent = registry.get(campaign.catalogId).index.get(`item:${item.slug}`) as any;
    sheet = grantItem(sheet, { slug: item.slug, name: item.name, qty, category: ent?.data?.category ?? item.category });
    if (!ent) {
      const inv = sheet.inventory!.find((x) => x.slug === item.slug);
      if (inv) inv.valueCp = item.priceCp;
    }
  }
  if (item.qty !== null) item.qty -= qty;
  saveShop(db, s);
  const saved = saveSheet(db, ch.id, sheet);
  const sid = sessionFor(db, s.campaignId, input.sessionId);
  const what = item.service ? item.name.toLowerCase() : `${qty > 1 ? `${qty} × ` : ""}${item.name}`;
  const text = `${ch.name} ${item.service ? "pays for" : "buys"} ${what} at ${s.name} for ${formatCp(total)}.`;
  if (sid) appendEvent(db, sid, "shop_buy", { shopId: s.id, characterId: ch.id, slug: item.slug, qty, totalCp: total, text, byUserId: input.userId });
  if (!item.service) maybeRareLootMoment(db, registry, ch.id, item.slug, sid);
  return { sheet: saved, totalCp: total, text };
}

export function sell(db: Db, registry: CatalogRegistry, shopId: string, input: { characterId: string; slug: string; qty?: number; userId: string; isDm: boolean; sessionId?: string | null }) {
  const s = getShop(db, shopId);
  if (!s) throw new ShopError("Shop not found", 404);
  if (s.status !== "open") throw new ShopError(`${s.name} is closed`);
  const ch = assertOwner(db, input.characterId, input.userId, input.isDm, s.campaignId);
  const qty = Math.max(1, Math.min(100, Math.floor(Number(input.qty ?? 1))));
  const inv = ch.sheet.inventory?.find((x) => x.slug === input.slug);
  if (!inv || inv.qty < qty) throw new ShopError("You don't have that many");
  const campaign = getCampaign(db, s.campaignId)!;
  const { index } = registry.get(campaign.catalogId);
  const pf = priceFor(s, ch.id, db);
  if (pf.rep.refuse) throw new ShopError(pf.rep.reason ?? "They won't trade with you", 403);
  const offer = sellOffer(s, index, inv, pf.sellBonus, pf.sellMult);
  if (offer.cp === null) throw new ShopError(offer.reason ?? "Not buying that");
  const total = offer.cp * qty;
  const inventory = (ch.sheet.inventory ?? []).map((x) => (x.slug === inv.slug ? { ...x, qty: x.qty - qty } : x)).filter((x) => x.qty > 0);
  const sheet = saveSheet(db, ch.id, receiveCp({ ...ch.sheet, inventory }, total));
  // The shop restocks what it bought (mundane goods resell at list price).
  const ent = index.get(`item:${inv.slug}`) as any;
  if (inv.category !== "treasure") {
    const existing = s.stock.find((x) => x.slug === inv.slug);
    if (existing) {
      if (existing.qty !== null) existing.qty += qty;
    } else if (ent) {
      const list = itemPriceCp(ent);
      if (list) s.stock.push({ slug: ent.slug, name: ent.name, category: String(ent.data?.category ?? "gear"), priceCp: list, qty, rarity: normalizeRarity(ent.data?.rarity) });
    }
    saveShop(db, s);
  }
  const sid = sessionFor(db, s.campaignId, input.sessionId);
  const text = `${ch.name} sells ${qty > 1 ? `${qty} × ` : ""}${inv.name} to ${s.name} for ${formatCp(total)}.`;
  if (sid) appendEvent(db, sid, "shop_sell", { shopId: s.id, characterId: ch.id, slug: inv.slug, qty, totalCp: total, text, byUserId: input.userId });
  return { sheet, totalCp: total, text };
}

/** One Persuasion check per character per shop: success = 10% off purchases and +10% on sales here. */
export function haggleRoll(db: Db, shopId: string, input: { characterId: string; userId: string; isDm: boolean; sessionId?: string | null }) {
  const s = getShop(db, shopId);
  if (!s) throw new ShopError("Shop not found", 404);
  if (s.status !== "open") throw new ShopError(`${s.name} is closed`);
  const ch = assertOwner(db, input.characterId, input.userId, input.isDm, s.campaignId);
  const prev = haggle(db, s.id, ch.id);
  if (prev) throw new ShopError(prev.success ? "You already struck a deal here" : `${s.keeper || "The shopkeeper"} won't budge again today`);
  const mod = skillBonus(ch.sheet as any, "Persuasion").bonus;
  const r = rollDice(`1d20${mod >= 0 ? "+" : ""}${mod}`);
  const success = r.total >= s.haggleDc;
  db.$client.prepare("INSERT INTO shop_haggles (shop_id, character_id, total, success, created_at) VALUES (?,?,?,?,?)").run(s.id, ch.id, r.total, success ? 1 : 0, new Date().toISOString());
  const sid = sessionFor(db, s.campaignId, input.sessionId);
  const label = `Haggle at ${s.name} (Persuasion)`;
  const text = `${ch.name} haggles at ${s.name}: ${r.total} — ${success ? "deal! 10% better prices here" : "no deal"}.`;
  const event = sid
    ? appendEvent(db, sid, "roll", { userId: input.userId, characterId: ch.id, characterName: ch.name, kind: "haggle", label, expr: `1d20${mod >= 0 ? "+" : ""}${mod}`, rolls: r.rolls, dice: r.rolls, modifier: mod, total: r.total, nat20: r.rolls[0] === 20, nat1: r.rolls[0] === 1, text })
    : null;
  return { total: r.total, success, event, text };
}

/** Close open shops matching a name (AI DM: "the party leaves the smithy"). Empty name closes all. */
export function closeShopsByName(db: Db, campaignId: string, name: string, opts: { userId: string; sessionId?: string | null }) {
  const norm = (x: string) => x.trim().toLowerCase();
  const hits = listShops(db, campaignId).filter((s) => !name.trim() || norm(s.name).includes(norm(name)) || norm(name).includes(norm(s.name)));
  for (const s of hits) updateShop(db, null as any, s.id, { status: "closed" }, opts);
  return hits.length;
}
