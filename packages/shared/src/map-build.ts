/**
 * Friendly map-maker helpers used by the DM Build view: flood-fill a region
 * and turn a dragged rectangle into a walled room.
 */
import { terrainAt, type BattleMap, type TerrainChar } from "./battlemap";

export type Cell = { x: number; y: number };

const ORTHO: Cell[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

/** 4-connected flood fill of every cell that currently shares the start cell's terrain. */
export function floodFillCells(m: Pick<BattleMap, "tiles" | "cols" | "rows">, x: number, y: number): Cell[] {
  if (x < 0 || y < 0 || x >= m.cols || y >= m.rows) return [];
  const match = terrainAt(m, x, y);
  const seen = new Set<string>([`${x},${y}`]);
  const out: Cell[] = [{ x, y }];
  for (let i = 0; i < out.length; i++) {
    const c = out[i]!;
    for (const d of ORTHO) {
      const nx = c.x + d.x,
        ny = c.y + d.y;
      const k = `${nx},${ny}`;
      if (seen.has(k) || nx < 0 || ny < 0 || nx >= m.cols || ny >= m.rows) continue;
      if (terrainAt(m, nx, ny) !== match) continue;
      seen.add(k);
      out.push({ x: nx, y: ny });
    }
  }
  return out;
}

/**
 * A dragged rectangle becomes a room: walls on the perimeter and floor inside.
 * A 1- or 2-square-thick rectangle is all floor (too small to wall in).
 */
export function roomCells(x0: number, y0: number, x1: number, y1: number): { floor: Cell[]; walls: Cell[] } {
  const xa = Math.min(x0, x1),
    xb = Math.max(x0, x1);
  const ya = Math.min(y0, y1),
    yb = Math.max(y0, y1);
  const w = xb - xa + 1,
    h = yb - ya + 1;
  const floor: Cell[] = [];
  const walls: Cell[] = [];
  if (w < 3 || h < 3) {
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) floor.push({ x, y });
    return { floor, walls };
  }
  for (let y = ya; y <= yb; y++) {
    for (let x = xa; x <= xb; x++) {
      if (x === xa || x === xb || y === ya || y === yb) walls.push({ x, y });
      else floor.push({ x, y });
    }
  }
  return { floor, walls };
}

/** Theme chips in the Build view; "town" is the city biome. */
export const BUILD_THEMES: { id: "dungeon" | "cave" | "forest" | "town" | "tavern"; biome: "dungeon" | "cave" | "forest" | "city" | "tavern"; label: string }[] = [
  { id: "dungeon", biome: "dungeon", label: "Dungeon" },
  { id: "cave", biome: "cave", label: "Cave" },
  { id: "forest", biome: "forest", label: "Forest" },
  { id: "town", biome: "city", label: "Town" },
  { id: "tavern", biome: "tavern", label: "Tavern" },
];

export const STAIRS_TERRAIN: TerrainChar = "^";
