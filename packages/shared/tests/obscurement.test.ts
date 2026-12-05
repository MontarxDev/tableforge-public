import { describe, it, expect } from "vitest";
import { viewForPlayer, sightGrid, lightGrid, obscuredMask, lightingNotes, type BattleMap, type MapToken, type AreaTemplate } from "../src/index";
import { worldFromMap, ignite, tickFire } from "../src/world";

function map(rows: string[], extra: Partial<BattleMap> = {}): BattleMap {
  return {
    id: "m",
    campaignId: "c",
    name: "t",
    biome: "plain",
    cols: rows[0].length,
    rows: rows.length,
    tiles: rows,
    fog: { enabled: true, mode: "los", revealed: rows.map((r) => "1".repeat(r.length)) },
    lightFt: 0,
    lighting: "daylight",
    tokens: [],
    templates: [],
    version: 1,
    seed: 42,
    ...extra,
  };
}
const tok = (id: string, kind: MapToken["kind"], x: number, y: number, more: Partial<MapToken> = {}): MapToken => ({ id, name: id, kind, x, y, size: 1, hp: 10, maxHp: 10, ...more });
const open = Array.from({ length: 9 }, () => "....................");
// Fog Cloud: a 20-ft-radius sphere centred between the PC (x=2) and the goblin (x=17).
const fogCloud: AreaTemplate = { id: "fc", shape: "sphere", sizeFt: 20, ox: 10, oy: 4.5, spellSlug: "fog-cloud", label: "Fog Cloud" };
const seen = (m: BattleMap, userId: string, id: string) => viewForPlayer(m, { userId }).tokens.some((t) => t.id === id);

describe("smoke and fog clouds block sight (heavily obscured, SRD)", () => {
  it("a fog cloud between you and a goblin hides it; the near face of the cloud is visible, its far side is not", () => {
    const pc = tok("pc", "pc", 2, 4, { ownerUserId: "u" });
    const g = tok("g", "monster", 17, 4);
    const clear = map(open, { tokens: [pc, g] });
    expect(seen(clear, "u", "g")).toBe(true);
    const m = map(open, { tokens: [pc, g], templates: [fogCloud] });
    expect(seen(m, "u", "g")).toBe(false);
    const grid = sightGrid(m, [pc], lightGrid(m));
    const mask = obscuredMask(m)!;
    const near = [...Array(20).keys()].find((x) => mask[4 * 20 + x])!;
    expect(grid[4 * 20 + near]).toBeGreaterThan(0); // the wall of fog you are looking at
    expect(grid[4 * 20 + 10]).toBe(0); // inside
    expect(grid[4 * 20 + 17]).toBe(0); // beyond
  });

  it("a creature inside the cloud is unseen even next to you; blindsight finds it", () => {
    const pc = tok("pc", "pc", 6, 4, { ownerUserId: "u" });
    const g = tok("g", "monster", 9, 4);
    expect(seen(map(open, { tokens: [pc, g], templates: [fogCloud] }), "u", "g")).toBe(false);
    const bat = { ...pc, senses: { blindsight: 30 } };
    expect(seen(map(open, { tokens: [bat, g], templates: [fogCloud] }), "u", "g")).toBe(true);
  });

  it("standing inside fog you see your own square and nothing past it", () => {
    const pc = tok("pc", "pc", 10, 4, { ownerUserId: "u" });
    const m = map(open, { tokens: [pc], templates: [fogCloud] });
    const grid = sightGrid(m, [pc], lightGrid(m));
    expect(grid.reduce((n, v) => n + (v ? 1 : 0), 0)).toBe(1);
  });

  it("thick smoke from a fire hides what is behind it, and the AI DM is told", () => {
    const rows = Array.from({ length: 7 }, () => "...............");
    const pc = tok("pc", "pc", 1, 3, { ownerUserId: "u" });
    const g = tok("g", "monster", 12, 3);
    const m = map(rows, { tokens: [pc, g] });
    const w = worldFromMap(m);
    w.hazards.push({ id: "smoke", kind: "smoke", cells: [0, 1, 2, 3, 4, 5, 6].map((y) => ({ x: 7, y })), text: "Thick smoke (heavily obscured)" });
    const smoky = { ...m, world: w };
    expect(seen(smoky, "u", "g")).toBe(false);
    expect(lightingNotes(smoky).join(" ")).toMatch(/Heavily obscured on the map \(thick smoke\)/);
  });

  it("fire makes thick smoke once something has burned two rounds", () => {
    const rows = Array.from({ length: 5 }, () => ",,,,,,,,,");
    const m = map(rows);
    const w = worldFromMap(m);
    ignite(m, w, 4, 2);
    let smoke = 0;
    for (let i = 0; i < 4; i++) smoke = tickFire(m, w, () => 0.99).smoke.length || smoke;
    expect(smoke).toBeGreaterThan(0);
    expect(w.hazards.find((h) => h.kind === "smoke")?.text).toMatch(/heavily obscured/);
  });
});
