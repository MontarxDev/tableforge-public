import { parseCostCp } from "./coins";

/**
 * Merchants: SRD prices (Equipment tables; Magic Item Values by Rarity, SRD 5.2.1 p.205: Common 100 gp,
 * Uncommon 400, Rare 4,000, Very Rare 40,000, Legendary 200,000, consumables half) and the SRD
 * "Food, Drink, and Lodging" table for taverns. Stock selection per shop type is Tableforge's.
 */
type Ent = { slug: string; name: string; data: any };

export const SHOP_TYPES = ["general", "blacksmith", "alchemist", "magic", "tavern"] as const;
export type ShopType = (typeof SHOP_TYPES)[number];
export const SHOP_LABEL: Record<ShopType, string> = { general: "General store", blacksmith: "Blacksmith & armorer", alchemist: "Alchemist", magic: "Magic shop", tavern: "Tavern" };
export const SHOP_DEFAULT_NAME: Record<ShopType, string> = {
  general: "The Copper Kettle Outfitters",
  blacksmith: "Anvil & Ember Smithy",
  alchemist: "The Green Alembic",
  magic: "The Gilded Sigil",
  tavern: "The Lantern & Hound",
};

export const RARITIES = ["common", "uncommon", "rare", "very rare", "legendary"] as const;
export type Rarity = (typeof RARITIES)[number];
export const RARITY_VALUE_GP: Record<Rarity, number> = { common: 100, uncommon: 400, rare: 4000, "very rare": 40000, legendary: 200000 };

export function normalizeRarity(r: unknown): Rarity | null {
  const s = String(r ?? "").toLowerCase().trim();
  return (RARITIES as readonly string[]).includes(s) ? (s as Rarity) : null;
}
export const rarityRank = (r: Rarity | null) => (r ? RARITIES.indexOf(r) : -1);

export function isConsumable(item: Ent): boolean {
  const d = item.data ?? {};
  const t = String(d.itemType ?? "").toLowerCase();
  return d.category === "potion" || /potion|scroll|ammunition/.test(t) || /^(potion|oil|elixir|philter|ammunition|arrow|bolt|dust|spell-scroll)/.test(item.slug);
}

/** List price in copper (catalog cost; magic items by rarity, consumables half). null = not for sale. */
export function itemPriceCp(item: Ent): number | null {
  const cost = parseCostCp(item.data?.cost);
  if (cost !== null) return cost;
  const rarity = normalizeRarity(item.data?.rarity);
  if (!rarity) return null;
  const gp = RARITY_VALUE_GP[rarity] * (isConsumable(item) && !/scroll/i.test(item.slug) ? 0.5 : 1);
  return Math.round(gp * 100);
}

/** Treasure (gems, art, trade goods) sells at full value; everything else at the shop's sell rate. */
export function sellPriceCp(listCp: number, opts: { treasure?: boolean; sellRate: number; bonus?: number }) {
  if (opts.treasure) return listCp;
  return Math.floor(listCp * Math.min(1, Math.max(0, opts.sellRate + (opts.bonus ?? 0))));
}

export type StockItem = { slug: string; name: string; category: string; priceCp: number; qty: number | null; rarity?: string | null; service?: boolean; note?: string };

/** SRD Food, Drink, and Lodging (5.2.1 p.101; 5.1 has the same lodging prices, meals per day differ). */
export function tavernMenu(edition: "2024" | "2014"): StockItem[] {
  const cp = (n: number) => n;
  const sp = (n: number) => n * 10;
  const gp = (n: number) => n * 100;
  const goods: StockItem[] = [
    { slug: "tavern-ale", name: "Ale (mug)", category: "food", priceCp: cp(4), qty: null },
    { slug: "tavern-bread", name: "Bread (loaf)", category: "food", priceCp: cp(2), qty: null },
    { slug: "tavern-cheese", name: "Cheese (wedge)", category: "food", priceCp: sp(1), qty: null },
    { slug: "tavern-wine-common", name: edition === "2024" ? "Wine, common (bottle)" : "Wine, common (pitcher)", category: "food", priceCp: sp(2), qty: null },
    { slug: "tavern-wine-fine", name: "Wine, fine (bottle)", category: "food", priceCp: gp(10), qty: null },
  ];
  const meals = edition === "2024" ? { squalid: cp(1), poor: cp(2), modest: sp(1), comfortable: sp(2), wealthy: sp(3), aristocratic: sp(6) } : { squalid: cp(3), poor: cp(6), modest: sp(3), comfortable: sp(5), wealthy: sp(8), aristocratic: gp(2) };
  const stay = { squalid: cp(7), poor: sp(1), modest: sp(5), comfortable: sp(8), wealthy: gp(2), aristocratic: gp(4) };
  const services: StockItem[] = [];
  for (const [k, v] of Object.entries(meals)) services.push({ slug: `meal-${k}`, name: `Meal (${k})`, category: "service", priceCp: v, qty: null, service: true });
  for (const [k, v] of Object.entries(stay)) services.push({ slug: `inn-stay-${k}`, name: `Inn stay, one night (${k})`, category: "service", priceCp: v, qty: null, service: true });
  return [...goods, ...services];
}

const ALCHEMY = new Set(["acid", "alchemists-fire", "antitoxin", "holy-water", "oil", "perfume", "healers-kit", "poison-basic", "vial", "flask", "bottle-glass", "potion-of-healing", "alchemists-supplies", "herbalism-kit", "poisoners-kit", "basic-poison", "acid-vial", "alchemists-fire-flask", "holy-water-flask", "antitoxin-vial", "oil-flask", "perfume-vial", "poison-basic-vial", "potion-of-healing-common"]);
const SMITHY_GEAR = new Set(["chain", "manacles", "pot-iron", "spikes-iron", "lock", "crowbar", "shovel", "grappling-hook", "hunting-trap", "caltrops", "ball-bearings", "smiths-tools", "chain-10-feet", "spike-iron", "mirror-steel", "ball-bearings-bag-of-1000", "hammer", "hammer-sledge", "pick-miners", "whetstone", "piton"]);

function seededPick<T>(arr: T[], n: number, rng: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}

/** Build a shop's stock from the campaign's SRD items. */
export function buildShopStock(input: { edition: "2024" | "2014"; type: ShopType; items: Ent[]; rarityMax?: Rarity; size?: number; rng?: () => number }): StockItem[] {
  const rng = input.rng ?? Math.random;
  if (input.type === "tavern") return tavernMenu(input.edition);
  const max = rarityRank(input.rarityMax ?? (input.type === "magic" ? "uncommon" : "common"));
  const row = (e: Ent, qty: number | null): StockItem | null => {
    const priceCp = itemPriceCp(e);
    if (priceCp === null || priceCp <= 0) return null;
    return { slug: e.slug, name: e.name, category: String(e.data?.category ?? "gear"), priceCp, qty, rarity: normalizeRarity(e.data?.rarity) };
  };
  const cat = (e: Ent) => String(e.data?.category ?? "");
  const mundane = (e: Ent) => !e.data?.magic && !normalizeRarity(e.data?.rarity) && cat(e) !== "magic-item";
  let out: Array<StockItem | null> = [];
  if (input.type === "general") {
    out = input.items.filter((e) => mundane(e) && ["gear", "pack", "ammunition", "focus"].includes(cat(e)) && !["spyglass", "magnifying-glass"].includes(e.slug)).map((e) => row(e, null));
  } else if (input.type === "blacksmith") {
    out = input.items.filter((e) => mundane(e) && (["weapon", "armor", "ammunition"].includes(cat(e)) || SMITHY_GEAR.has(e.slug))).map((e) => row(e, null));
  } else if (input.type === "alchemist") {
    const basics = input.items.filter((e) => ALCHEMY.has(e.slug)).map((e) => row(e, /^potion-of-healing/.test(e.slug) ? 6 : null));
    const potions = input.items.filter((e) => cat(e) === "potion" && !ALCHEMY.has(e.slug) && rarityRank(normalizeRarity(e.data?.rarity)) >= 0 && rarityRank(normalizeRarity(e.data?.rarity)) <= Math.max(max, 1));
    out = [...basics, ...seededPick(potions, 5, rng).map((e) => row(e, 1 + Math.floor(rng() * 2)))];
  } else if (input.type === "magic") {
    const pool = input.items.filter((e) => {
      const r = normalizeRarity(e.data?.rarity);
      return r && rarityRank(r) <= max && (cat(e) === "magic-item" || cat(e) === "potion");
    });
    const scrolls = input.items.filter((e) => /^spell-scroll-(cantrip|level-1)$/.test(e.slug)).map((e) => row(e, 3));
    out = [...scrolls, ...seededPick(pool, input.size ?? 10, rng).map((e) => row(e, 1))];
  }
  const rows = out.filter((x): x is StockItem => Boolean(x));
  const seen = new Set<string>();
  return rows.filter((r) => (seen.has(r.slug) ? false : (seen.add(r.slug), true))).sort((a, b) => a.category.localeCompare(b.category) || a.priceCp - b.priceCp || a.name.localeCompare(b.name));
}
