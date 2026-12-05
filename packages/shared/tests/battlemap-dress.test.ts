import { describe, expect, it } from "vitest";
import { DECOR_SOLID, MAP_BIOMES, biomeForScene, emptyFog, generateBattleMap, parseScene, viewForPlayer, type BattleMap } from "../src";

const asMap = (g: ReturnType<typeof generateBattleMap>, fog = false): BattleMap => ({
  id: "m1",
  campaignId: "c1",
  ...g,
  fog: { enabled: fog, mode: "dm", revealed: emptyFog(g.cols, g.rows, fog ? "0" : "1") },
  tokens: [],
  templates: [],
  version: 1,
});

describe("scene parsing", () => {
  it("reads biome, rooms, ground, light and features from narration", () => {
    const h = parseScene("A candle-lit crypt beneath the chapel, bones everywhere");
    expect(h.biome).toBe("dungeon");
    expect(h.kinds).toContain("crypt");
    expect(h.kinds).toContain("shrine");
    expect(h.features.has("bones")).toBe(true);
    expect(parseScene("snowy pine forest at night").floor).toBe("snow");
    expect(parseScene("snowy pine forest at night").ambient).toBe("night");
    expect(biomeForScene("The Prancing Pony tavern")).toBe("tavern");
    expect(biomeForScene("a muddy road with a broken wagon")).toBe("road");
    expect(biomeForScene("a glowing mushroom cavern")).toBe("cave");
    expect(biomeForScene("the market square")).toBe("city");
    expect(biomeForScene("nothing in particular")).toBeUndefined();
  });
});

describe("set dressing", () => {
  it.each(MAP_BIOMES)("%s: deterministic decor; solid props sit on obstacle squares", (biome) => {
    const a = generateBattleMap({ biome, seed: 3 });
    const b = generateBattleMap({ biome, seed: 3 });
    expect(a.decor).toEqual(b.decor);
    expect(a.style).toBeTruthy();
    expect(a.decor!.length).toBeGreaterThan(biome === "plain" ? 3 : 8);
    for (const d of a.decor!) {
      expect(d.x).toBeGreaterThanOrEqual(0);
      expect(d.y).toBeGreaterThanOrEqual(0);
      expect(d.x).toBeLessThanOrEqual(a.cols);
      expect(d.y).toBeLessThanOrEqual(a.rows);
      if (DECOR_SOLID.has(d.k)) expect(a.tiles[Math.floor(d.y)][Math.floor(d.x)]).toBe("o");
    }
  });
  it("tavern has a bar, hearth and tables; crypt scene gets sarcophagi; camp scene a campfire", () => {
    const keys = (biome: any, scene?: string, seed = 7) => new Set(generateBattleMap({ biome, seed, scene }).decor!.map((d) => d.k));
    const t = keys("tavern");
    for (const k of ["bar-counter", "hearth", "table-round"]) expect(t.has(k)).toBe(true);
    expect(keys("dungeon", "an ancient crypt").has("sarcophagus")).toBe(true);
    expect(keys("forest", "a camp in the woods").has("campfire")).toBe(true);
    expect(generateBattleMap({ biome: "forest", seed: 7, scene: "snowy pines" }).style!.floor).toBe("snow");
  });
  it("players only receive decor on explored squares", () => {
    const m = asMap(generateBattleMap({ biome: "dungeon", seed: 5 }), true);
    expect(viewForPlayer(m).decor).toEqual([]);
    const all = { ...m, fog: { ...m.fog, revealed: emptyFog(m.cols, m.rows, "1") } };
    expect(viewForPlayer(all).decor!.length).toBe(m.decor!.length);
  });
});
