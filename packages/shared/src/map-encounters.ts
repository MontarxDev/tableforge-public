/** Weighted random encounter tables the DM can roll; a hit can spawn tokens on the map. */
import type { BattleMap, MapToken } from "./battlemap";

export type EncounterRow = {
  id: string;
  name: string;
  weight: number;
  count?: number;
  kind?: MapToken["kind"];
  monsterSlug?: string | null;
  hidden?: boolean;
};

export type EncounterTable = {
  id: string;
  name: string;
  /** Optional area on the map where rolled tokens appear (otherwise a free square is used). */
  zone?: { x: number; y: number; w: number; h: number };
  rows: EncounterRow[];
};

export function isEncounterTable(t: any): t is EncounterTable {
  return t && typeof t.id === "string" && typeof t.name === "string" && Array.isArray(t.rows);
}

export function totalWeight(rows: EncounterRow[]): number {
  return rows.reduce((s, r) => s + Math.max(0, r.weight), 0);
}

/** Pick one row by weight. `rng` is in [0, 1). */
export function rollEncounter(table: EncounterTable, rng: () => number = Math.random): EncounterRow | null {
  const rows = table.rows.filter((r) => r.weight > 0 && r.name.trim());
  const total = totalWeight(rows);
  if (!total) return null;
  let n = rng() * total;
  for (const r of rows) {
    n -= r.weight;
    if (n <= 0) return r;
  }
  return rows[rows.length - 1] ?? null;
}

function inZone(z: { x: number; y: number; w: number; h: number }, x: number, y: number) {
  return x >= z.x && y >= z.y && x < z.x + z.w && y < z.y + z.h;
}

function taken(m: BattleMap): Set<string> {
  return new Set(m.tokens.map((t) => `${t.x},${t.y}`));
}

function freeSquares(m: BattleMap, zone?: EncounterTable["zone"], count = 1): { x: number; y: number }[] {
  const used = taken(m);
  const out: { x: number; y: number }[] = [];
  const cells: { x: number; y: number }[] = [];
  const xa = zone ? zone.x : 0, ya = zone ? zone.y : 0;
  const xb = zone ? zone.x + zone.w : m.cols, yb = zone ? zone.y + zone.h : m.rows;
  for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) {
    if (x < 0 || y < 0 || x >= m.cols || y >= m.rows) continue;
    if (used.has(`${x},${y}`)) continue;
    const t = m.tiles[y]?.[x] ?? " ";
    if (t === "#" || t === " ") continue;
    cells.push({ x, y });
  }
  // Without a zone, cluster near the middle of the map instead of the top-left corner.
  const cx = zone ? zone.x + zone.w / 2 : m.cols / 2, cy = zone ? zone.y + zone.h / 2 : m.rows / 2;
  cells.sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy) || a.y - b.y || a.x - b.x);
  for (const c of cells) {
    if (out.length >= count) break;
    out.push(c);
    used.add(`${c.x},${c.y}`);
  }
  return out;
}

export function spawnEncounter(m: BattleMap, table: EncounterTable, row: EncounterRow, newId: (i: number) => string = (i) => `enc-${i}`): BattleMap {
  const n = Math.max(1, Math.min(8, row.count ?? 1));
  const spots = freeSquares(m, table.zone, n);
  const added: MapToken[] = spots.map((p, i) => ({
    id: newId(i),
    name: n > 1 ? `${row.name} ${i + 1}` : row.name,
    kind: row.kind ?? "monster",
    x: p.x,
    y: p.y,
    size: 1,
    hidden: row.hidden,
    monsterSlug: row.monsterSlug ?? null,
  }));
  return { ...m, tokens: [...m.tokens, ...added] };
}

