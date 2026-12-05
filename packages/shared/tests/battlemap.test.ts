import { describe, it, expect } from "vitest";
import {
  MAP_BIOMES,
  generateBattleMap,
  findPath,
  templateCells,
  tokensInTemplate,
  spellArea,
  viewForPlayer,
  revealFromParty,
  hasLineOfSight,
  hpStatus,
  sizeSquares,
  gridDistanceFt,
  nearestFreeCell,
  emptyFog,
  diceForRoll,
  type BattleMap,
  type MapToken,
} from "../src";

function blank(cols = 12, rows = 8, fill = "."): BattleMap {
  return {
    id: "m",
    campaignId: "c",
    name: "Test",
    biome: "dungeon",
    cols,
    rows,
    tiles: Array.from({ length: rows }, () => fill.repeat(cols)),
    fog: { enabled: false, mode: "dm", revealed: emptyFog(cols, rows) },
    lightFt: 30,
    tokens: [],
    templates: [],
    version: 1,
  };
}
const tok = (o: Partial<MapToken>): MapToken => ({ id: o.name ?? "t", name: "t", kind: "pc", x: 0, y: 0, size: 1, ...o });
const paint = (m: BattleMap, cells: [number, number][], ch: string) => {
  const rows = m.tiles.map((r) => r.split(""));
  for (const [x, y] of cells) rows[y][x] = ch;
  m.tiles = rows.map((r) => r.join(""));
};

describe("battle map generator", () => {
  it.each(MAP_BIOMES)("%s: deterministic, bounded, with walkable starts", (biome) => {
    const a = generateBattleMap({ biome, seed: 99 });
    const b = generateBattleMap({ biome, seed: 99 });
    expect(a.tiles).toEqual(b.tiles);
    expect(a.tiles).toHaveLength(a.rows);
    for (const row of a.tiles) expect(row).toHaveLength(a.cols);
    const m = { ...blank(a.cols, a.rows), ...a, tokens: [], templates: [] } as BattleMap;
    const walk = (p: { x: number; y: number }) => ".,~=/+".includes(m.tiles[p.y][p.x]);
    expect(walk(a.starts.party)).toBe(true);
    expect(walk(a.starts.foes)).toBe(true);
    // Foes can reach the party.
    const path = findPath(m, tok({ x: a.starts.foes.x, y: a.starts.foes.y, kind: "monster" }), a.starts.party.x, a.starts.party.y);
    expect(path.ok).toBe(true);
  });
});

describe("movement", () => {
  it("5 ft per square including diagonals; difficult terrain doubles; walls block", () => {
    const m = blank();
    const t = tok({ x: 1, y: 1 });
    expect(findPath(m, t, 4, 4).costFt).toBe(15);
    paint(m, [[2, 1], [3, 1]], ",");
    expect(findPath(m, t, 3, 1).costFt).toBe(15); // around? no: diagonal detour is 15 too
    paint(m, [[2, 0], [2, 2], [3, 0], [3, 2]], "#");
    expect(findPath(m, t, 3, 1).costFt).toBe(20); // forced through two rubble squares
    expect(findPath(m, t, 3, 1, 15).ok).toBe(false);
    expect(findPath(m, t, 3, 1, 15).error).toMatch(/20 ft/);
  });
  it("can't end in an occupied square or walk through enemies; allies are fine", () => {
    const m = blank(8, 3);
    paint(m, [0, 1, 2, 3, 4, 5, 6, 7].flatMap((x) => [[x, 0], [x, 2]] as [number, number][]), "#");
    const me = tok({ name: "me", x: 0, y: 1 });
    m.tokens = [me, tok({ name: "ally", x: 2, y: 1 })];
    expect(findPath(m, me, 4, 1).ok).toBe(true);
    expect(findPath(m, me, 2, 1).ok).toBe(false);
    m.tokens = [me, tok({ name: "orc", kind: "monster", x: 2, y: 1, hp: 10, maxHp: 10 })];
    expect(findPath(m, me, 4, 1).ok).toBe(false);
    // A downed foe doesn't block.
    m.tokens = [me, tok({ name: "orc", kind: "monster", x: 2, y: 1, hp: 0, maxHp: 10 })];
    expect(findPath(m, me, 4, 1).ok).toBe(true);
  });
  it("finds the nearest free square for large creatures", () => {
    const m = blank(6, 6);
    m.tokens = [tok({ x: 2, y: 2 })];
    const c = nearestFreeCell(m, 2, 2, 2)!;
    expect(c).toBeTruthy();
    expect([c.x, c.x + 1].includes(2) && [c.y, c.y + 1].includes(2)).toBe(false);
  });
});

describe("templates", () => {
  it("sphere radius in squares; cone and line from the origin", () => {
    const m = blank(30, 30);
    const sphere = templateCells(m, { id: "s", shape: "sphere", sizeFt: 20, ox: 15, oy: 15 });
    expect(sphere.length).toBeGreaterThan(40);
    expect(sphere.every((c) => Math.hypot(c.x + 0.5 - 15, c.y + 0.5 - 15) <= 4 + 1e-6)).toBe(true);
    const cone = templateCells(m, { id: "c", shape: "cone", sizeFt: 15, ox: 5, oy: 5.5, dir: 0 });
    expect(cone.every((c) => c.x >= 5)).toBe(true);
    expect(cone.some((c) => c.x === 7 && c.y === 5)).toBe(true);
    const line = templateCells(m, { id: "l", shape: "line", sizeFt: 60, widthFt: 5, ox: 0, oy: 3.5, dir: 0 });
    expect(line).toHaveLength(12);
    expect(new Set(line.map((c) => c.y))).toEqual(new Set([3]));
    const cube = templateCells(m, { id: "q", shape: "cube", sizeFt: 10, ox: 10, oy: 10, dir: 0 });
    expect(cube).toHaveLength(4);
  });
  it("lists affected tokens by footprint", () => {
    const m = blank(20, 20);
    m.tokens = [tok({ name: "a", x: 10, y: 10 }), tok({ name: "ogre", kind: "monster", x: 13, y: 9, size: 2 }), tok({ name: "far", x: 1, y: 1 })];
    const hit = tokensInTemplate(m, { id: "s", shape: "sphere", sizeFt: 15, ox: 11, oy: 11 }).map((t) => t.name);
    expect(hit.sort()).toEqual(["a", "ogre"]);
  });
  it("reads spell areas from SRD data and text", () => {
    expect(spellArea({ data: { areaOfEffect: { type: "sphere", size: 20 } } })).toEqual({ shape: "sphere", sizeFt: 20 });
    expect(spellArea({ textMarkdown: "Each creature in a 15-foot cone must make a Dexterity saving throw." })).toMatchObject({ shape: "cone", sizeFt: 15 });
    expect(spellArea({ textMarkdown: "A line 100 feet long and 5 feet wide blasts out from you." })).toMatchObject({ shape: "line", sizeFt: 100, widthFt: 5 });
    expect(spellArea({ textMarkdown: "You touch a creature." })).toBeNull();
  });
});

describe("fog and player views", () => {
  it("line of sight stops at walls; LOS fog reveals around the party", () => {
    const m = blank(12, 5);
    paint(m, [[6, 0], [6, 1], [6, 2], [6, 3], [6, 4]], "#");
    expect(hasLineOfSight(m, 1, 2, 5, 2)).toBe(true);
    expect(hasLineOfSight(m, 1, 2, 9, 2)).toBe(false);
    m.fog = { enabled: true, mode: "los", revealed: emptyFog(12, 5) };
    m.tokens = [tok({ name: "pc", x: 2, y: 2, lightFt: 30 })];
    const rev = revealFromParty(m);
    expect(rev[2][3]).toBe("1");
    expect(rev[2][9]).toBe("0");
  });
  it("viewForPlayer hides fogged tiles, hidden tokens and monster HP", () => {
    const m = blank(10, 4);
    m.fog = { enabled: true, mode: "dm", revealed: ["1111100000", "1111100000", "1111100000", "1111100000"] };
    m.tokens = [
      tok({ name: "pc", x: 1, y: 1, hp: 5, maxHp: 20 }),
      tok({ name: "seen", kind: "monster", x: 3, y: 1, hp: 4, maxHp: 10 }),
      tok({ name: "fogged", kind: "monster", x: 8, y: 1, hp: 10, maxHp: 10 }),
      tok({ name: "sneaky", kind: "monster", x: 2, y: 2, hp: 10, maxHp: 10, hidden: true }),
    ];
    const v = viewForPlayer(m);
    expect(v.tiles[1]).toBe(".....     ");
    expect(v.tokens.map((t) => t.name)).toEqual(["pc", "seen"]);
    const seen = v.tokens.find((t) => t.name === "seen")!;
    expect(seen.hp).toBeUndefined();
    expect(seen.status).toBe("bloodied");
    expect(v.tokens[0].hp).toBe(5); // PC HP is public at the table
  });
  it("helpers", () => {
    expect(hpStatus(10, 10)).toBe("healthy");
    expect(hpStatus(5, 10)).toBe("bloodied");
    expect(hpStatus(0, 10)).toBe("down");
    expect(sizeSquares("Large")).toBe(2);
    expect(sizeSquares("Huge")).toBe(3);
    expect(sizeSquares("Medium")).toBe(1);
    expect(gridDistanceFt({ x: 0, y: 0 }, { x: 3, y: 5 })).toBe(25);
  });
});

describe("3D dice specs", () => {
  it("one die per server value, sides from the expression", () => {
    expect(diceForRoll({ expr: "8d6", dice: [1, 2, 3, 4, 5, 6, 1, 2] })).toHaveLength(8);
    expect(diceForRoll({ expr: "1d20+5", dice: [17] })).toEqual([{ sides: 20, value: 17 }]);
    expect(diceForRoll({ expr: "1d100", rolls: [43] })).toEqual([{ sides: 100, value: 43 }]);
    expect(diceForRoll({ expr: "1d3", rolls: [2] })).toEqual([]);
  });
  it("marks the kept die for advantage / disadvantage", () => {
    const d = diceForRoll({ expr: "1d20+2", dice: [7, 15], kept: 15, mode: "advantage" });
    expect(d).toEqual([
      { sides: 20, value: 7, kept: false },
      { sides: 20, value: 15, kept: true },
    ]);
    const same = diceForRoll({ expr: "1d20", dice: [9, 9], kept: 9, mode: "disadvantage" });
    expect(same.filter((x) => x.kept)).toHaveLength(1);
  });
});

describe("hidden objects", () => {
  it("lets a creature end on a hidden trap but not on a visible chest", () => {
    const m = blank();
    m.tokens = [tok({ id: "pit", name: "Pit trap", kind: "object", x: 4, y: 1, hidden: true } as any), tok({ id: "chest", name: "Chest", kind: "object", x: 6, y: 1 } as any)];
    const hero = tok({ id: "h", x: 1, y: 1 } as any);
    expect(findPath(m, hero, 4, 1).ok).toBe(true);
    expect(findPath(m, hero, 6, 1).ok).toBe(false);
  });
});
