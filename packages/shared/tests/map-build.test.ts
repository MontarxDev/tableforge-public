import { describe, it, expect } from "vitest";
import {
  emptyFog,
  floodFillCells,
  roomCells,
  setTerrain,
  viewForPlayer,
  isPassable,
  STAIRS_TERRAIN,
  TERRAIN_CHARS,
  TERRAIN_LABEL,
  type BattleMap,
  type MapToken,
} from "../src";

function blank(cols = 8, rows = 6, fill = "."): BattleMap {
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

const tok = (o: Partial<MapToken>): MapToken => ({ id: o.id ?? "t", name: o.name ?? "t", kind: "npc", x: 1, y: 1, size: 1, ...o });

describe("map build helpers", () => {
  it("treats stairs as passable terrain with a label", () => {
    expect(TERRAIN_CHARS).toContain(STAIRS_TERRAIN);
    expect(TERRAIN_LABEL[STAIRS_TERRAIN]).toBe("Stairs");
    expect(isPassable(STAIRS_TERRAIN)).toBe(true);
  });

  it("flood-fills a connected region of the same terrain and stops at walls", () => {
    let m = blank(6, 5, " ");
    m = { ...m, tiles: setTerrain(m, floodFillCells(m, 0, 0), " ") };
    // Carve a 3x3 floor room at (1,1)
    const room = [
      [1, 1],
      [2, 1],
      [3, 1],
      [1, 2],
      [2, 2],
      [3, 2],
      [1, 3],
      [2, 3],
      [3, 3],
    ].map(([x, y]) => ({ x, y }));
    m = { ...m, tiles: setTerrain(m, room, ".") };
    const filled = floodFillCells(m, 2, 2);
    expect(filled).toHaveLength(9);
    expect(filled.some((c) => c.x === 0 || c.y === 0)).toBe(false);
    // A disconnected floor square is left alone
    m = { ...m, tiles: setTerrain(m, [{ x: 5, y: 4 }], ".") };
    expect(floodFillCells(m, 2, 2)).toHaveLength(9);
    expect(floodFillCells(m, 5, 4)).toEqual([{ x: 5, y: 4 }]);
  });

  it("turns a dragged rectangle into a walled room, or a floor pad when too small", () => {
    const big = roomCells(1, 1, 5, 4);
    expect(big.walls.length).toBe(5 * 2 + 2 * 2); // 14 perimeter
    expect(big.floor.length).toBe(3 * 2); // 6 interior
    expect(big.walls.some((c) => c.x === 1 && c.y === 1)).toBe(true);
    expect(big.floor.some((c) => c.x === 3 && c.y === 2)).toBe(true);
    const slim = roomCells(0, 0, 1, 0);
    expect(slim.walls).toEqual([]);
    expect(slim.floor).toHaveLength(2);
  });

  it("strips DM pins and journal links from the player view", () => {
    const m = blank();
    m.pins = [{ id: "p1", x: 2, y: 2, title: "Tunnel to the crypt", text: "East rack" }];
    m.tokens = [tok({ id: "n1", name: "Marta", journalEntryId: "j1", encounterId: "e1", hidden: false })];
    const player = viewForPlayer(m);
    expect(player.pins).toBeUndefined();
    expect(player.tokens[0]?.name).toBe("Marta");
    expect(player.tokens[0]?.journalEntryId).toBeUndefined();
    expect(player.tokens[0]?.encounterId).toBeUndefined();
  });
});
