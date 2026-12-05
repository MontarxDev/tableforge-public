import { describe, it, expect } from "vitest";
import { findPath, moveField, viewForPlayer, type BattleMap, type MapToken, type AreaTemplate } from "../src/index";
import { worldFromMap } from "../src/world";
import { reachable } from "../src/minds";

function map(rows: string[], extra: Partial<BattleMap> = {}): BattleMap {
  return {
    id: "m",
    campaignId: "c",
    name: "t",
    biome: "dungeon",
    cols: rows[0].length,
    rows: rows.length,
    tiles: rows,
    fog: { enabled: false, mode: "los", revealed: rows.map((r) => "1".repeat(r.length)) },
    lightFt: 0,
    lighting: "daylight",
    tokens: [],
    templates: [],
    version: 1,
    seed: 42,
    ...extra,
  };
}
const tok = (id: string, kind: MapToken["kind"], x: number, y: number, more: Partial<MapToken> = {}): MapToken => ({ id, name: id, kind, x, y, size: 1, hp: 10, maxHp: 10, speedFt: 30, ...more });
// A corridor one square wide: no way around anything in it.
const corridor = ["##########", "#........#", "##########"];
const withHazard = (m: BattleMap, kind: "grease" | "difficult" | "water" | "fire", cells: { x: number; y: number }[]) => {
  const w = worldFromMap(m);
  if (kind === "fire") for (const c of cells) w.fire[`${c.x},${c.y}`] = 0;
  else w.hazards.push({ id: kind, kind, cells });
  return { ...m, world: w };
};

describe("difficult terrain and hazards cost movement (SRD: difficult terrain = double movement)", () => {
  it("grease doubles the cost of each greasy square", () => {
    const pc = tok("pc", "pc", 1, 1);
    const plain = map(corridor, { tokens: [pc] });
    expect(findPath(plain, pc, 6, 1).costFt).toBe(25);
    const greasy = withHazard(plain, "grease", [{ x: 3, y: 1 }, { x: 4, y: 1 }]);
    expect(findPath(greasy, pc, 6, 1).costFt).toBe(35);
    // Out of movement: 30 ft can't cover it any more.
    const r = findPath(greasy, pc, 7, 1, 30);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Needs 40 ft/);
  });

  it("rubble, shallow water and difficult-terrain spells (Web, Spike Growth) count too, and don't stack", () => {
    const pc = tok("pc", "pc", 1, 1);
    expect(findPath(withHazard(map(corridor, { tokens: [pc] }), "water", [{ x: 2, y: 1 }]), pc, 3, 1).costFt).toBe(15);
    const web: AreaTemplate = { id: "w", shape: "cube", sizeFt: 10, ox: 3, oy: 1, spellSlug: "web" };
    const m = map(corridor, { tokens: [pc], templates: [web] });
    expect(moveField(m)!.difficult[1 * 10 + 3]).toBe(1);
    expect(findPath(m, pc, 6, 1).costFt).toBe(35);
    const both = withHazard(m, "difficult", [{ x: 3, y: 1 }]);
    expect(findPath(both, pc, 6, 1).costFt).toBe(35);
  });

  it("the path steers around fire and grease when the way round is cheap, and reports exact feet", () => {
    const room = ["#######", "#.....#", "#.....#", "#.....#", "#######"];
    const pc = tok("pc", "pc", 1, 2);
    const m = withHazard(map(room, { tokens: [pc] }), "fire", [{ x: 3, y: 2 }]);
    const r = findPath(m, pc, 5, 2);
    expect(r.ok).toBe(true);
    expect(r.path.some((c) => c.x === 3 && c.y === 2)).toBe(false);
    expect(r.costFt).toBe(20);
    // No way round: it walks through (you may choose to), paying the real cost.
    const pc2 = tok("pc", "pc", 1, 1);
    const hot = withHazard(map(corridor, { tokens: [pc2] }), "fire", [{ x: 3, y: 1 }]);
    expect(findPath(hot, pc2, 5, 1)).toMatchObject({ ok: true, costFt: 20 });
  });

  it("enemies pay for it too: a goblin's reach shrinks in grease", () => {
    const g = tok("g", "monster", 1, 1);
    const plain = map(corridor, { tokens: [g] });
    const far = (m: BattleMap) => Math.max(...[...reachable(m, g, 30).keys()].map((k) => k % m.cols));
    expect(far(plain)).toBe(7);
    expect(far(withHazard(plain, "grease", [{ x: 2, y: 1 }, { x: 3, y: 1 }, { x: 4, y: 1 }]))).toBe(4);
  });

  it("a player's map view prices what they have seen the same way as the host", () => {
    const pc = tok("pc", "pc", 1, 1, { ownerUserId: "u" });
    const m = withHazard(map(corridor, { tokens: [pc] }), "grease", [{ x: 3, y: 1 }]);
    const view = viewForPlayer(m, { userId: "u" });
    expect(findPath(view, view.tokens[0], 6, 1).costFt).toBe(findPath(m, pc, 6, 1).costFt);
  });
});
