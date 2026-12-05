import { emptyPurse, type Purse } from "./coins";
import { itemPriceCp, normalizeRarity, rarityRank, type Rarity } from "./shop";

/**
 * Treasure generation. The SRD (5.2.1 and 5.1) has no treasure tables, so these are
 * **Tableforge tables** (original, labelled as such in the UI): coin amounts by challenge band,
 * gem and art-object values, and magic-item rarity weights. Items come from the campaign's SRD
 * catalog; magic item values follow the SRD's Magic Item Values by Rarity.
 */
type Ent = { slug: string; name: string; data: any };

export type LootKind = "individual" | "hoard";
export type LootItem = { slug: string; name: string; category: string; qty: number; rarity?: string | null; valueCp?: number | null; magic?: boolean };
export type LootRoll = { table: string; coins: Purse; items: LootItem[]; notes: string[] };

export const CR_BANDS = [
  { key: "0-4", label: "CR 0–4", min: 0, max: 4 },
  { key: "5-10", label: "CR 5–10", min: 5, max: 10 },
  { key: "11-16", label: "CR 11–16", min: 11, max: 16 },
  { key: "17+", label: "CR 17+", min: 17, max: 99 },
] as const;
export function crBand(cr: number) {
  return CR_BANDS.find((b) => cr >= b.min && cr <= b.max) ?? CR_BANDS[0];
}

type Dice = { n: number; d: number; x: number };
const D = (n: number, d: number, x = 1): Dice => ({ n, d, x });
const roll = (dice: Dice, rng: () => number) => {
  let t = 0;
  for (let i = 0; i < dice.n; i++) t += 1 + Math.floor(rng() * dice.d);
  return t * dice.x;
};

type CoinRow = { upTo: number; coins: Partial<Record<keyof Purse, Dice>>; gems?: { count: Dice; value: number }; art?: { count: Dice; value: number } };

const INDIVIDUAL: Record<string, CoinRow[]> = {
  "0-4": [
    { upTo: 40, coins: { cp: D(2, 6, 10) } },
    { upTo: 75, coins: { sp: D(2, 6, 3) } },
    { upTo: 95, coins: { gp: D(2, 4) } },
    { upTo: 100, coins: { gp: D(1, 4) }, gems: { count: D(1, 1), value: 10 } },
  ],
  "5-10": [
    { upTo: 30, coins: { sp: D(4, 6, 10) } },
    { upTo: 70, coins: { gp: D(3, 6, 2) } },
    { upTo: 90, coins: { gp: D(4, 6), sp: D(2, 6, 10) } },
    { upTo: 100, coins: { gp: D(2, 6, 5) }, gems: { count: D(1, 2), value: 50 } },
  ],
  "11-16": [
    { upTo: 40, coins: { gp: D(4, 6, 10) } },
    { upTo: 75, coins: { gp: D(2, 6, 10), pp: D(1, 6) } },
    { upTo: 95, coins: { pp: D(3, 6), gp: D(2, 6, 10) } },
    { upTo: 100, coins: { pp: D(4, 6) }, art: { count: D(1, 3), value: 250 } },
  ],
  "17+": [
    { upTo: 40, coins: { gp: D(2, 6, 100) } },
    { upTo: 80, coins: { pp: D(3, 6, 10) } },
    { upTo: 100, coins: { pp: D(2, 6, 10) }, gems: { count: D(1, 4), value: 1000 } },
  ],
};

type HoardBand = { coins: Partial<Record<keyof Purse, Dice>>; extras: CoinRow[]; magic: { count: Dice; plus: number; weights: Partial<Record<Rarity, number>> } };
const HOARD: Record<string, HoardBand> = {
  "0-4": {
    coins: { cp: D(6, 6, 100), sp: D(3, 6, 100), gp: D(2, 6, 10) },
    extras: [{ upTo: 45, coins: {} }, { upTo: 75, coins: {}, gems: { count: D(2, 4), value: 10 } }, { upTo: 100, coins: {}, art: { count: D(1, 4), value: 25 } }],
    magic: { count: D(1, 4), plus: -1, weights: { common: 70, uncommon: 30 } },
  },
  "5-10": {
    coins: { sp: D(2, 6, 100), gp: D(2, 6, 100), pp: D(3, 6, 10) },
    extras: [{ upTo: 30, coins: {}, gems: { count: D(2, 6), value: 50 } }, { upTo: 60, coins: {}, gems: { count: D(2, 4), value: 100 } }, { upTo: 100, coins: {}, art: { count: D(2, 4), value: 250 } }],
    magic: { count: D(1, 4), plus: 0, weights: { common: 25, uncommon: 55, rare: 20 } },
  },
  "11-16": {
    coins: { gp: D(4, 6, 1000), pp: D(2, 6, 100) },
    extras: [{ upTo: 40, coins: {}, gems: { count: D(2, 4), value: 500 } }, { upTo: 70, coins: {}, art: { count: D(2, 4), value: 750 } }, { upTo: 100, coins: {}, gems: { count: D(3, 6), value: 1000 } }],
    magic: { count: D(1, 4), plus: 1, weights: { uncommon: 30, rare: 50, "very rare": 20 } },
  },
  "17+": {
    coins: { gp: D(8, 6, 1000), pp: D(4, 6, 1000) },
    extras: [{ upTo: 40, coins: {}, gems: { count: D(3, 6), value: 1000 } }, { upTo: 75, coins: {}, art: { count: D(1, 10), value: 2500 } }, { upTo: 100, coins: {}, gems: { count: D(1, 8), value: 5000 } }],
    magic: { count: D(1, 6), plus: 1, weights: { rare: 30, "very rare": 45, legendary: 25 } },
  },
};

export const GEMS: Record<number, string[]> = {
  10: ["Azurite", "Banded agate", "Blue quartz", "Hematite", "Malachite", "Obsidian shard", "Tiger eye"],
  50: ["Bloodstone", "Carnelian", "Chalcedony", "Citrine", "Jasper", "Moonstone", "Onyx", "Zircon"],
  100: ["Amber", "Amethyst", "Coral", "Garnet", "Jade", "Pearl", "Spinel", "Tourmaline"],
  500: ["Alexandrite", "Aquamarine", "Black pearl", "Blue spinel", "Peridot", "Topaz"],
  1000: ["Black opal", "Blue sapphire", "Emerald", "Fire opal", "Star ruby", "Yellow sapphire"],
  5000: ["Black sapphire", "Diamond", "Jacinth", "Ruby"],
};
export const ART: Record<number, string[]> = {
  25: ["Pewter tankard etched with hunting hounds", "Carved bone dice in a velvet pouch", "Embroidered silk handkerchief", "Copper locket with a faded miniature"],
  250: ["Silver chalice with a lapis rim", "Gold-thread tapestry of a river city", "Ivory comb inlaid with mother-of-pearl", "Bronze statuette of a rearing stag"],
  750: ["Gilded hand mirror set with garnets", "Silver music box that plays a lullaby", "Jade figurine of a coiled serpent", "Enamelled brooch shaped like a phoenix"],
  2500: ["Platinum circlet with a single sapphire", "Golden astrolabe engraved with constellations", "Jeweled ceremonial dagger", "Painted triptych in a gilded frame"],
  7500: ["Crown of interlaced gold leaves set with emeralds", "Jeweled reliquary of a forgotten saint", "Star-sapphire scepter"],
};

function pickRow(rows: CoinRow[], rng: () => number) {
  const r = 1 + Math.floor(rng() * 100);
  return rows.find((x) => r <= x.upTo) ?? rows[rows.length - 1];
}
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

function addValuables(out: LootItem[], kind: "gem" | "art", count: number, value: number, rng: () => number) {
  const names = (kind === "gem" ? GEMS : ART)[value] ?? [];
  for (let i = 0; i < count; i++) {
    const name = names[Math.floor(rng() * names.length)] ?? (kind === "gem" ? "Gemstone" : "Art object");
    const slug = `${kind}-${value}-${slugify(name)}`;
    const prev = out.find((x) => x.slug === slug);
    if (prev) prev.qty += 1;
    else out.push({ slug, name: `${name} (${value.toLocaleString("en-US")} gp${kind === "gem" ? " gem" : ""})`, category: "treasure", qty: 1, valueCp: value * 100 });
  }
}

/** Magic items the generator may hand out: concrete rarity, not an artifact, priced by the SRD values. */
export function lootableMagicItems(items: Ent[]) {
  return items.filter((e) => {
    const r = normalizeRarity(e.data?.rarity);
    return r && (e.data?.category === "magic-item" || e.data?.category === "potion" || e.data?.magic) && !/artifact/i.test(String(e.data?.rarity));
  });
}

function weighted<T extends string>(w: Partial<Record<T, number>>, rng: () => number): T {
  const entries = Object.entries(w) as Array<[T, number]>;
  const total = entries.reduce((n, [, v]) => n + v, 0);
  let r = rng() * total;
  for (const [k, v] of entries) if ((r -= v) < 0) return k;
  return entries[entries.length - 1][0];
}

export function rollLoot(input: { kind: LootKind; cr: number; items: Ent[]; rng?: () => number; maxRarity?: Rarity }): LootRoll {
  const rng = input.rng ?? Math.random;
  const band = crBand(Math.max(0, Number(input.cr) || 0));
  const coins = emptyPurse();
  const items: LootItem[] = [];
  const notes: string[] = [];
  const applyRow = (row: CoinRow) => {
    for (const [c, d] of Object.entries(row.coins)) coins[c as keyof Purse] += roll(d as Dice, rng);
    if (row.gems) addValuables(items, "gem", roll(row.gems.count, rng), row.gems.value, rng);
    if (row.art) addValuables(items, "art", roll(row.art.count, rng), row.art.value, rng);
  };
  if (input.kind === "individual") {
    applyRow(pickRow(INDIVIDUAL[band.key], rng));
    return { table: `Tableforge Individual Treasure (${band.label})`, coins, items, notes };
  }
  const h = HOARD[band.key];
  applyRow({ upTo: 100, coins: h.coins });
  applyRow(pickRow(h.extras, rng));
  const n = Math.max(0, roll(h.magic.count, rng) + h.magic.plus);
  const pool = lootableMagicItems(input.items);
  for (let i = 0; i < n; i++) {
    let rarity = weighted(h.magic.weights, rng);
    if (input.maxRarity && rarityRank(rarity) > rarityRank(input.maxRarity)) rarity = input.maxRarity;
    const choices = pool.filter((e) => normalizeRarity(e.data?.rarity) === rarity);
    if (!choices.length) continue;
    const e = choices[Math.floor(rng() * choices.length)];
    const prev = items.find((x) => x.slug === e.slug);
    if (prev) prev.qty += 1;
    else items.push({ slug: e.slug, name: e.name, category: String(e.data?.category ?? "magic-item"), qty: 1, rarity, valueCp: itemPriceCp(e), magic: true });
  }
  if (n) notes.push(`${n} magic item${n > 1 ? "s" : ""} (Tableforge rarity weights for ${band.label})`);
  return { table: `Tableforge Treasure Hoard (${band.label})`, coins, items, notes };
}

/** Even coin split: each share gets the same value; leftovers are broken into copper and dealt in turn. */
export function splitCoins(coins: Purse, ways: number): Purse[] {
  const n = Math.max(1, Math.floor(ways));
  const shares = Array.from({ length: n }, () => emptyPurse());
  const order: Array<keyof Purse> = ["pp", "gp", "ep", "sp", "cp"];
  const VAL: Record<keyof Purse, number> = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 };
  let leftoverCp = 0;
  for (const c of order) {
    const each = Math.floor(coins[c] / n);
    for (const s of shares) s[c] += each;
    leftoverCp += (coins[c] - each * n) * VAL[c];
  }
  // Leftover value: break into gp/sp/cp, split again, and hand out the final copper one by one.
  for (const c of ["gp", "sp", "cp"] as Array<keyof Purse>) {
    const count = Math.floor(leftoverCp / VAL[c]);
    const each = Math.floor(count / n);
    for (const s of shares) s[c] += each;
    leftoverCp -= each * n * VAL[c];
  }
  let i = 0;
  while (leftoverCp > 0) {
    shares[i % n].cp += 1;
    leftoverCp -= 1;
    i++;
  }
  return shares;
}

export const isRareLoot = (r: unknown) => rarityRank(normalizeRarity(r)) >= rarityRank("rare");
