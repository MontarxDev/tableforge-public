import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildShopStock, itemPriceCp, sellPriceCp, tavernMenu } from "../src/shop";
import { rollLoot, splitCoins, lootableMagicItems } from "../src/loot";
import { purseCp } from "../src/coins";

const load = (cat: string) => {
  const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../../data/catalogs/${cat}/entities/item.json`), "utf8"));
  return (Array.isArray(raw) ? raw : raw.entities) as any[];
};
const items24 = load("dnd.srd521.ccby.v1");
const items14 = load("dnd.srd51.ccby.v1");
const seq = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const get = (items: any[], slug: string) => items.find((e) => e.slug === slug);

describe("shops", () => {
  it("prices from the SRD: equipment costs, magic items by rarity, consumables half", () => {
    expect(itemPriceCp(get(items24, "longsword"))).toBe(1500);
    expect(itemPriceCp(get(items24, "potion-of-healing"))).toBe(5000);
    expect(itemPriceCp(get(items24, "potion-of-climbing"))).toBe(5000); // common consumable: 100 / 2
    expect(itemPriceCp(get(items24, "bag-of-holding"))).toBe(40000); // uncommon
    expect(itemPriceCp(get(items14, "potion-of-healing-greater"))).toBe(20000);
    expect(sellPriceCp(1500, { sellRate: 0.5 })).toBe(750);
    expect(sellPriceCp(5000, { sellRate: 0.5, treasure: true })).toBe(5000);
  });
  it("stocks each shop type for both editions", () => {
    for (const items of [items24, items14]) {
      const smith = buildShopStock({ edition: "2024", type: "blacksmith", items });
      expect(smith.some((s) => s.category === "weapon")).toBe(true);
      expect(smith.some((s) => s.category === "armor")).toBe(true);
      const gen = buildShopStock({ edition: "2024", type: "general", items });
      expect(gen.some((s) => /torch/.test(s.slug))).toBe(true);
      expect(gen.every((s) => !s.rarity)).toBe(true);
      const alc = buildShopStock({ edition: "2024", type: "alchemist", items, rng: seq(3) });
      expect(alc.some((s) => /^potion-of-healing/.test(s.slug))).toBe(true);
      const magic = buildShopStock({ edition: "2024", type: "magic", items, rarityMax: "uncommon", rng: seq(7) });
      expect(magic.length).toBeGreaterThan(5);
      expect(magic.every((s) => !s.rarity || ["common", "uncommon"].includes(s.rarity))).toBe(true);
    }
    expect(tavernMenu("2024").find((m) => m.slug === "tavern-ale")!.priceCp).toBe(4);
    expect(tavernMenu("2024").find((m) => m.slug === "inn-stay-comfortable")!.priceCp).toBe(80);
  });
});

describe("loot (Tableforge tables)", () => {
  it("individual and hoard treasure by CR band", () => {
    const ind = rollLoot({ kind: "individual", cr: 2, items: items24, rng: seq(11) });
    expect(ind.table).toMatch(/Tableforge Individual Treasure \(CR 0–4\)/);
    expect(purseCp(ind.coins)).toBeGreaterThan(0);
    const hoard = rollLoot({ kind: "hoard", cr: 7, items: items24, rng: seq(5) });
    expect(hoard.table).toMatch(/Hoard \(CR 5–10\)/);
    expect(purseCp(hoard.coins)).toBeGreaterThan(100000);
    for (const it of hoard.items.filter((i) => i.magic)) expect(["common", "uncommon", "rare"]).toContain(it.rarity);
    const capped = rollLoot({ kind: "hoard", cr: 18, items: items14, rng: seq(9), maxRarity: "rare" });
    for (const it of capped.items.filter((i) => i.magic)) expect(["rare"]).toContain(it.rarity);
    expect(lootableMagicItems(items24).every((e) => e.data.rarity !== "rarity varies")).toBe(true);
  });
  it("splits coins evenly, value-preserving", () => {
    const shares = splitCoins({ cp: 7, sp: 3, ep: 1, gp: 10, pp: 1 }, 3);
    const total = purseCp({ cp: 7, sp: 3, ep: 1, gp: 10, pp: 1 });
    expect(shares.reduce((n, s) => n + purseCp(s), 0)).toBe(total);
    const vals = shares.map(purseCp);
    expect(Math.max(...vals) - Math.min(...vals)).toBeLessThanOrEqual(1);
  });
});
