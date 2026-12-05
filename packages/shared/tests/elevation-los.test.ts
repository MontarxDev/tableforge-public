import { describe, it, expect } from "vitest";
import { viewForPlayer, seesToken, lightGrid, type BattleMap, type MapToken } from "../src/index";
import { plausibleHeightFt } from "../src/world";

function map(rows: string[], extra: Partial<BattleMap> = {}): BattleMap {
  return {
    id: "m",
    campaignId: "c",
    name: "t",
    biome: "city",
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
// A one-storey building (12 ft outdoors), five squares deep, in an open yard.
const yard = ["..............", "....#####.....", "....#####.....", "....#####.....", "....#####.....", "....#####.....", ".............."];
const seen = (m: BattleMap, userId: string, id: string) => viewForPlayer(m, { userId }).tokens.some((t) => t.id === id);

describe("elevation counts for line of sight, both ways", () => {
  it("a goblin on the near edge of a roof is seen from the ground; one in the middle of the roof is not from right below", () => {
    const pc = tok("pc", "pc", 3, 3, { ownerUserId: "u" });
    const edge = tok("edge", "monster", 4, 3, { elevationFt: 12 });
    const mid = tok("mid", "monster", 6, 3, { elevationFt: 12 });
    const m = map(yard, { tokens: [pc, edge, mid] });
    expect(seen(m, "u", "edge")).toBe(true);
    expect(seen(m, "u", "mid")).toBe(false);
  });

  it("from farther away the sight line clears the eaves and the roof creature is seen", () => {
    const pc = tok("pc", "pc", 0, 3, { ownerUserId: "u" });
    const mid = tok("mid", "monster", 5, 3, { elevationFt: 12 });
    const m = map(yard, { tokens: [pc, mid] });
    expect(seen(m, "u", "mid")).toBe(true);
  });

  it("a creature behind the building is hidden from the ground, but seen once it climbs onto its roof", () => {
    const pc = tok("pc", "pc", 1, 3, { ownerUserId: "u" });
    const behind = tok("g", "monster", 11, 3);
    const m = map(yard, { tokens: [pc, behind] });
    expect(seen(m, "u", "g")).toBe(false);
    const up = map(yard, { tokens: [pc, { ...behind, x: 8, elevationFt: 12 }] });
    // Far edge of the roof, 12 ft up: the line from the PC's eyes clears the roof only near the target.
    expect(seesToken(up, [pc], up.tokens[1], lightGrid(up))).toBe(seen(up, "u", "g"));
  });

  it("from up a tree you see a goblin hiding behind a wall on the far side; from the ground you don't", () => {
    const rows = ["..........", "....#.....", "....#.....", "....#.....", ".........."];
    const g = tok("g", "monster", 8, 2);
    const ground = tok("pc", "pc", 2, 2, { ownerUserId: "u" });
    expect(seen(map(rows, { tokens: [ground, g] }), "u", "g")).toBe(false);
    const roof = { ...ground, elevationFt: 25 };
    expect(seen(map(rows, { tokens: [roof, g] }), "u", "g")).toBe(true);
  });

  it("indoors nothing sees over a wall, however high you climb", () => {
    const rows = ["..........", "....#.....", "....#.....", "....#.....", ".........."];
    const pc = tok("pc", "pc", 2, 2, { ownerUserId: "u", elevationFt: 10 });
    const g = tok("g", "monster", 6, 2, { elevationFt: 8 });
    expect(seen(map(rows, { biome: "dungeon", tokens: [pc, g] }), "u", "g")).toBe(false);
  });

  it("darkness still hides a creature up high (no darkvision)", () => {
    const pc = tok("pc", "pc", 0, 3, { ownerUserId: "u" });
    const mid = tok("mid", "monster", 5, 3, { elevationFt: 12 });
    const m = map(yard, { tokens: [pc, mid], lighting: "night" });
    expect(seen(m, "u", "mid")).toBe(false);
    const dv = map(yard, { tokens: [{ ...pc, senses: { darkvision: 60 } }, mid], lighting: "night" });
    expect(seen(dv, "u", "mid")).toBe(true);
  });
});

describe("model-given heights", () => {
  it("are honoured when in range and plausible for what is there", () => {
    expect(plausibleHeightFt(20, { knownFt: 15, kind: "roof" })).toEqual({ heightFt: 20, honored: true });
    expect(plausibleHeightFt(12, { knownFt: 12, kind: "roof" })).toEqual({ heightFt: 10, honored: true });
    expect(plausibleHeightFt(30, { kind: "tree" })).toEqual({ heightFt: 30, honored: true });
  });
  it("fall back to the map's height (or the believable range) when not", () => {
    const barrel = plausibleHeightFt(40, { knownFt: 4, kind: "prop" });
    expect(barrel.honored).toBe(false);
    expect(barrel.heightFt).toBe(5);
    expect(plausibleHeightFt(150, { kind: "roof" })).toMatchObject({ heightFt: 40, honored: false });
    expect(plausibleHeightFt(undefined, { knownFt: 15 })).toMatchObject({ heightFt: 15, honored: false });
    expect(plausibleHeightFt(0, { knownFt: 15 })).toEqual({ heightFt: 0, honored: true });
  });
});
