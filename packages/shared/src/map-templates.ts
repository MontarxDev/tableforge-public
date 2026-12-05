/**
 * Drop-in room templates for the DM Build view. Each stamp is procedural
 * terrain plus the existing dressMap furniture — no generated images.
 */
import { mulberry32, type BattleMap } from "./battlemap";
import { dressMap, parseScene, type Room, type SceneHints } from "./battlemap-dress";

export const MAP_ROOM_TEMPLATES = ["tavern", "crypt", "camp", "cave", "shop"] as const;
export type MapRoomTemplate = (typeof MAP_ROOM_TEMPLATES)[number];

export const ROOM_TEMPLATE_INFO: { id: MapRoomTemplate; label: string; w: number; h: number; hint: string }[] = [
  { id: "tavern", label: "Tavern", w: 18, h: 14, hint: "Hall, kitchen, and a street door" },
  { id: "crypt", label: "Crypt", w: 14, h: 12, hint: "Tomb and an antechamber with stairs" },
  { id: "camp", label: "Camp", w: 16, h: 14, hint: "A treeline clearing with a fire" },
  { id: "cave", label: "Cave", w: 16, h: 12, hint: "A rock cavern and a small pool" },
  { id: "shop", label: "Shop", w: 14, h: 12, hint: "A storefront, counter, and back room" },
];

export function isMapRoomTemplate(s: unknown): s is MapRoomTemplate {
  return typeof s === "string" && (MAP_ROOM_TEMPLATES as readonly string[]).includes(s);
}

type Layout = {
  g: string[][];
  rooms: Room[];
  starts: { party: { x: number; y: number }; foes: { x: number; y: number } };
  biome: "dungeon" | "cave" | "forest" | "tavern" | "city";
  hints: SceneHints;
};

function inB(g: string[][], x: number, y: number) {
  return y >= 0 && x >= 0 && y < g.length && x < (g[0]?.length ?? 0);
}

function grid(w: number, h: number, fill = " "): string[][] {
  return Array.from({ length: h }, () => Array.from({ length: w }, () => fill));
}

function setCell(g: string[][], x: number, y: number, ch: string) {
  if (inB(g, x, y)) g[y]![x] = ch;
}

/** Wall a rectangle and floor its interior. `w`/`h` are inclusive size in squares. */
function carveRect(g: string[][], x: number, y: number, w: number, h: number) {
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      if (!inB(g, xx, yy)) continue;
      g[yy]![xx] = xx === x || xx === x + w - 1 || yy === y || yy === y + h - 1 ? "#" : ".";
    }
  }
}

function layoutOf(kind: MapRoomTemplate): Layout {
  if (kind === "tavern") {
    const g = grid(18, 14, " ");
    carveRect(g, 0, 0, 18, 11);
    const kx = 12;
    for (let y = 0; y < 11; y++) setCell(g, kx, y, "#");
    setCell(g, kx, 5, "+");
    setCell(g, 6, 10, "+");
    setCell(g, 7, 10, "+");
    for (let y = 11; y < 14; y++) for (let x = 4; x <= 9; x++) setCell(g, x, y, "=");
    return {
      g,
      rooms: [
        { id: "hall", x: 0, y: 0, w: kx, h: 11, kind: "hall" },
        { id: "back", x: kx + 1, y: 0, w: 5, h: 11, kind: "kitchen" },
      ],
      starts: { party: { x: 6, y: 8 }, foes: { x: 3, y: 2 } },
      biome: "tavern",
      hints: parseScene("a candle-lit tavern"),
    };
  }
  if (kind === "shop") {
    const g = grid(14, 12, " ");
    carveRect(g, 0, 0, 14, 9);
    const kx = 9;
    for (let y = 0; y < 9; y++) setCell(g, kx, y, "#");
    setCell(g, kx, 4, "+");
    setCell(g, 4, 8, "+");
    for (let y = 9; y < 12; y++) for (let x = 2; x <= 7; x++) setCell(g, x, y, "=");
    return {
      g,
      rooms: [
        { id: "hall", x: 0, y: 0, w: kx, h: 9, kind: "hall" },
        { id: "back", x: kx + 1, y: 0, w: 4, h: 9, kind: "storage" },
      ],
      starts: { party: { x: 4, y: 6 }, foes: { x: 2, y: 2 } },
      biome: "tavern",
      hints: parseScene("a shop with a storeroom"),
    };
  }
  if (kind === "crypt") {
    const g = grid(14, 12, " ");
    carveRect(g, 0, 0, 14, 8);
    carveRect(g, 0, 7, 14, 5);
    setCell(g, 6, 7, "+");
    setCell(g, 7, 7, "+");
    setCell(g, 6, 10, "^");
    setCell(g, 7, 10, "^");
    setCell(g, 11, 11, "+");
    return {
      g,
      rooms: [
        { id: "crypt", x: 0, y: 0, w: 14, h: 8, kind: "crypt" },
        { id: "ante", x: 0, y: 8, w: 14, h: 4, kind: "empty" },
      ],
      starts: { party: { x: 7, y: 9 }, foes: { x: 7, y: 2 } },
      biome: "dungeon",
      hints: parseScene("a candle-lit crypt with bones"),
    };
  }
  if (kind === "camp") {
    const w = 16,
      h = 14;
    const g = grid(w, h, ".");
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const opening = y >= h - 3 && x >= 6 && x <= 9;
        const edge = x <= 1 || y <= 1 || x >= w - 2 || y >= h - 2;
        if (edge && !opening) g[y]![x] = "T";
        else if (!opening && (x === 2 || y === 2 || x === w - 3 || y === h - 3) && (x + y) % 2 === 0) g[y]![x] = ",";
      }
    }
    return {
      g,
      rooms: [{ id: "clearing", x: 3, y: 3, w: 10, h: 8, kind: "empty" }],
      starts: { party: { x: 7, y: 11 }, foes: { x: 8, y: 5 } },
      biome: "forest",
      hints: parseScene("a forest camp with a campfire"),
    };
  }
  // cave
  const w = 16,
    h = 12;
  const g = grid(w, h, "#");
  const cx = (w - 1) / 2,
    cy = (h - 1) / 2,
    rx = w / 2 - 1.2,
    ry = h / 2 - 1.15;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const e = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
      if (e <= 0.82) g[y]![x] = ".";
      else if (e <= 1) g[y]![x] = "#";
    }
  }
  carveRect(g, 11, 3, 5, 5);
  // Open the alcove into the cavern and drop a pool in the west.
  setCell(g, 11, 5, ".");
  setCell(g, 2, 8, "~");
  setCell(g, 3, 8, "~");
  setCell(g, 2, 9, "~");
  setCell(g, 3, 9, "~");
  setCell(g, 4, 8, ",");
  setCell(g, 8, 11, ".");
  setCell(g, 7, 11, ".");
  return {
    g,
    rooms: [{ id: "cavern", x: 1, y: 1, w: 14, h: 10, kind: "lair" }],
    starts: { party: { x: 8, y: 9 }, foes: { x: 12, y: 5 } },
    biome: "cave",
    hints: parseScene("a cave with glowing mushrooms and crystals"),
  };
}

function overlaps(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** Paint a ready-made room onto an existing map at `origin` (top-left). Clips at the map edge. */
export function stampRoomTemplate(
  m: BattleMap,
  kind: MapRoomTemplate,
  origin: { x: number; y: number },
  newId: () => string = () => `rm-${Math.random().toString(36).slice(2, 8)}`,
  rng: () => number = Math.random,
): BattleMap {
  const layout = layoutOf(kind);
  const ox = Math.round(origin.x);
  const oy = Math.round(origin.y);
  const th = layout.g.length;
  const tw = layout.g[0]?.length ?? 0;
  const bbox = { x: ox, y: oy, w: tw, h: th };

  const rows = m.tiles.map((row) => row.padEnd(m.cols, " ").split(""));
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const mx = ox + x,
        my = oy + y;
      if (mx < 0 || my < 0 || mx >= m.cols || my >= m.rows) continue;
      rows[my]![mx] = layout.g[y]![x]!;
    }
  }

  const dressed = layout.g.map((row) => row.slice());
  const { decor, style } = dressMap(dressed, layout.biome, layout.rooms.map((r) => ({ ...r })), layout.starts, rng, layout.hints);
  // dressMap may mark solid furniture as `o`; copy those changes back.
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const mx = ox + x,
        my = oy + y;
      if (mx < 0 || my < 0 || mx >= m.cols || my >= m.rows) continue;
      if (dressed[y]![x] && dressed[y]![x] !== layout.g[y]![x]) rows[my]![mx] = dressed[y]![x]!;
    }
  }

  const rooms = [
    ...(m.rooms ?? []).filter((r) => !overlaps(r, bbox)),
    ...layout.rooms
      .map((r) => ({ ...r, id: `${kind}-${r.id}-${newId()}`, x: r.x + ox, y: r.y + oy }))
      .filter((r) => r.x < m.cols && r.y < m.rows && r.x + r.w > 0 && r.y + r.h > 0),
  ];
  const keptDecor = (m.decor ?? []).filter((d) => d.x < bbox.x || d.y < bbox.y || d.x >= bbox.x + bbox.w || d.y >= bbox.y + bbox.h);
  const added = decor
    .map((d) => ({ ...d, x: d.x + ox, y: d.y + oy }))
    .filter((d) => d.x >= -1 && d.y >= -1 && d.x < m.cols + 1 && d.y < m.rows + 1);

  return {
    ...m,
    tiles: rows.map((row) => row.join("")),
    rooms,
    decor: [...keptDecor, ...added],
    style: m.style ?? style,
  };
}

/** Deterministic helper for tests and host seeds. */
export function stampRoomTemplateSeeded(
  m: BattleMap,
  kind: MapRoomTemplate,
  origin: { x: number; y: number },
  seed: number,
  newId: () => string,
): BattleMap {
  return stampRoomTemplate(m, kind, origin, newId, mulberry32(seed >>> 0));
}
