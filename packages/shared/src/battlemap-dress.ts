/**
 * Battle-map set dressing: turns a generated terrain grid into a furnished, lit scene.
 *
 * The logical grid stays the source of truth for rules (movement, fog, line of sight); dressing
 * only adds `decor` (painted props the renderer draws) and marks the squares under solid
 * furniture as obstacles (`o`) so the art and the rules agree. Connectivity is preserved: a prop
 * that would cut a room off is skipped.
 */
import type { MapBiome } from "./battlemap";

export type MapAmbient = "day" | "dusk" | "night" | "indoor" | "dark";
export type RoomKind = "hall" | "bar" | "kitchen" | "home" | "crypt" | "library" | "barracks" | "throne" | "storage" | "shrine" | "prison" | "guard" | "lair" | "empty";

/** One painted prop: centre (in squares, fractional), rotation (deg), width override (squares), layer. */
export type MapDecor = { k: string; x: number; y: number; r?: number; w?: number; h?: number; z?: 0 | 1 | 2 };
export type MapStyle = {
  /** Floor texture family for walkable squares (flagstone, tiles, wood, cave, grass, forest, dirt, mud, sand, snow, cobbles). */
  floor: string;
  /** Wall look: dressed stone, timber framing or raw rock. */
  wall: "stone" | "timber" | "rock";
  ambient: MapAmbient;
};
export type SceneHints = { biome?: MapBiome; floor?: string; ambient?: MapAmbient; kinds: RoomKind[]; features: Set<string> };
export type Room = { id: string; x: number; y: number; w: number; h: number; kind?: RoomKind };

/** Footprint in squares at rotation 0 (used for blocking + placement; the renderer keeps the art's aspect). */
export const DECOR_SIZE: Record<string, [number, number]> = {
  "table-round": [1.3, 1.3], "table-long": [3, 1], "table-small": [1, 1], chair: [0.7, 0.7], stool: [0.55, 0.55], bench: [2, 0.5],
  "bar-counter": [4, 1], barrel: [0.9, 0.9], "barrels-cluster": [1.8, 1.8], crate: [0.9, 0.9], "crates-stack": [1.8, 1.8], sacks: [1.2, 1],
  hearth: [2.4, 1], "rug-rect": [3, 2], "rug-round": [2, 2], "carpet-runner": [5, 1], "shelf-bottles": [2, 0.5], cauldron: [1.1, 1.1],
  bed: [1.2, 2], cot: [1, 2], chest: [0.9, 0.7], desk: [1.6, 1.2], bookshelf: [2.2, 0.6], candelabra: [0.7, 0.7], brazier: [1, 1], torch: [0.6, 0.6],
  altar: [2, 1.2], statue: [1.4, 1.4], sarcophagus: [1.2, 2.4], throne: [1.6, 1.6], pillar: [1, 1], "rubble-pile": [1.6, 1.4], bones: [1.2, 1],
  "weapon-rack": [1.8, 0.6], "blood-stain": [1.2, 1.2], cobweb: [1.2, 1.2], "prison-bars": [2, 0.3],
  "tree-oak": [2.6, 2.6], "tree-pine": [2.2, 2.2], "tree-birch": [2.2, 2.2], "tree-dead": [2.2, 2.2], "bush-a": [1.1, 1.1], "bush-b": [1.2, 1.2],
  "boulder-a": [1.3, 1.3], "boulder-b": [1.4, 1.4], "rocks-small": [0.9, 0.9], "log-fallen": [2.6, 0.8], stump: [0.9, 0.9], campfire: [1.2, 1.2],
  tent: [2, 2.2], wagon: [3, 1.6], well: [1.6, 1.6], "market-stall": [2.4, 1.8], fence: [2, 0.4], "hay-bale": [1, 0.8], flowers: [1, 1],
  "grass-tufts": [0.9, 0.9], reeds: [1, 1], stalagmite: [1, 1], "mushrooms-glow": [1, 1], crystals: [1, 1], "door-wood": [1, 0.3],
};
/** Props that block movement (their squares become `o`). Everything else is walkable dressing. */
export const DECOR_SOLID = new Set([
  "table-round", "table-long", "table-small", "bar-counter", "barrels-cluster", "crates-stack", "hearth", "cauldron", "bed", "cot", "desk",
  "bookshelf", "altar", "statue", "sarcophagus", "throne", "pillar", "weapon-rack", "boulder-a", "boulder-b", "wagon", "well", "market-stall",
  "tent", "stalagmite", "crystals", "campfire",
]);
/**
 * Props that are light sources. bright/dim (ft) are the rules values used for vision (SRD: candle
 * 5/5, torch 20/20); ft/tint are the painted glow so lighting looks right offline.
 */
export const DECOR_LIGHT: Record<string, { ft: number; tint: string; bright: number; dim: number }> = {
  hearth: { ft: 30, tint: "255,150,60", bright: 15, dim: 15 }, cauldron: { ft: 15, tint: "255,140,60", bright: 5, dim: 10 },
  desk: { ft: 12, tint: "255,190,110", bright: 5, dim: 5 }, candelabra: { ft: 15, tint: "255,200,120", bright: 10, dim: 10 },
  brazier: { ft: 30, tint: "255,140,50", bright: 15, dim: 15 }, torch: { ft: 25, tint: "255,150,60", bright: 20, dim: 20 },
  altar: { ft: 10, tint: "255,200,130", bright: 5, dim: 5 }, campfire: { ft: 35, tint: "255,140,50", bright: 20, dim: 20 },
  "mushrooms-glow": { ft: 15, tint: "90,200,255", bright: 0, dim: 10 }, crystals: { ft: 15, tint: "190,120,255", bright: 0, dim: 10 },
  "table-round": { ft: 8, tint: "255,190,110", bright: 5, dim: 5 },
};

const has = (t: string, re: RegExp) => re.test(t);

/** Read a narrated scene ("a candle-lit crypt beneath the chapel") into map hints. */
export function parseScene(text?: string | null): SceneHints {
  const t = ` ${String(text ?? "").toLowerCase()} `;
  const kinds: RoomKind[] = [];
  const features = new Set<string>();
  let biome: MapBiome | undefined;
  let floor: string | undefined;
  let ambient: MapAmbient | undefined;
  const k = (re: RegExp, kind: RoomKind) => has(t, re) && kinds.push(kind);
  // Biome, most specific first.
  if (has(t, /\b(tavern|inn|alehouse|taproom|pub|saloon)\b/)) biome = "tavern";
  else if (has(t, /\b(cave|cavern|grotto|mine|tunnels?|underdark|burrow)\b/)) biome = "cave";
  else if (has(t, /\b(crypt|tomb|catacombs?|dungeon|vault|sewer|keep|castle|fortress|temple|cellar|ruins?|library|prison|jail|throne)\b/)) biome = "dungeon";
  else if (has(t, /\b(road|trail|highway|caravan|wagon|path)\b/)) biome = "road";
  else if (has(t, /\b(city|town|village|street|alley|market|square|docks?|plaza|hamlet)\b/)) biome = "city";
  else if (has(t, /\b(forest|woods?|grove|jungle|thicket|glade|swamp|marsh|bog|taiga)\b/)) biome = "forest";
  else if (has(t, /\b(plains?|field|meadow|grassland|hills?|desert|dunes?|tundra|steppe|beach|camp)\b/)) biome = "plain";
  // Ground.
  if (has(t, /\b(snow|snowy|winter|frozen|tundra|ice|icy|blizzard)\b/)) floor = "snow";
  else if (has(t, /\b(desert|dunes?|sand|sandy|beach)\b/)) floor = "sand";
  else if (has(t, /\b(swamp|marsh|bog|mud|muddy|fen)\b/)) floor = "mud";
  // Light.
  if (has(t, /\b(night|midnight|moonlit|moonlight|starlit|nighttime)\b/)) ambient = "night";
  else if (has(t, /\b(dusk|sunset|twilight|evening|dawn)\b/)) ambient = "dusk";
  // Rooms.
  k(/\b(crypt|tomb|catacombs?|ossuary|mausoleum|sarcophag)/, "crypt");
  k(/\b(library|study|archive|scriptorium|books?)\b/, "library");
  k(/\b(barracks|bunks?|garrison|soldiers)\b/, "barracks");
  k(/\b(throne|court|audience)\b/, "throne");
  k(/\b(store ?room|storage|cellar|warehouse|larder|supplies)\b/, "storage");
  k(/\b(temple|shrine|chapel|altar|sanctum)\b/, "shrine");
  k(/\b(prison|jail|cells?|dungeon cells|cage)\b/, "prison");
  k(/\b(guard ?room|guards?|watch ?post|checkpoint)\b/, "guard");
  k(/\b(lair|den|nest)\b/, "lair");
  // Features.
  const f = (re: RegExp, name: string) => has(t, re) && features.add(name);
  f(/\b(camp|campfire|campsite|bonfire)\b/, "camp");
  f(/\b(wagon|cart|caravan)\b/, "wagon");
  f(/\b(river|stream|creek|brook)\b/, "river");
  f(/\b(pond|lake|pool)\b/, "pond");
  f(/\b(market|bazaar|stalls?|merchants?)\b/, "market");
  f(/\b(well|fountain|plaza|square)\b/, "well");
  f(/\b(mushrooms?|fung(i|us)|glowing)\b/, "mushrooms");
  f(/\b(candles?|candlelit|tapers?|candelabras?)\b/, "candles");
  f(/\b(crystals?|gems?|geodes?)\b/, "crystals");
  f(/\b(bones|skulls?|corpses?|bodies|remains|undead|skeletons?)\b/, "bones");
  f(/\b(blood|bloody|slaughter|massacre)\b/, "blood");
  f(/\b(dead|blighted|haunted|withered|cursed)\b/, "deadwood");
  f(/\b(pines?|conifers?|mountain|alpine|taiga)\b/, "pines");
  f(/\b(birch|aspen)\b/, "birch");
  f(/\b(ruins?|ruined|collapsed|crumbling)\b/, "ruins");
  return { biome, floor, ambient, kinds, features };
}

/** Best biome for a narrated scene, if it names one. */
export const biomeForScene = (scene?: string | null): MapBiome | undefined => parseScene(scene).biome;

export function defaultStyle(biome: MapBiome, h: SceneHints): MapStyle {
  const outdoorAmbient = h.ambient ?? "day";
  switch (biome) {
    case "tavern":
      return { floor: "wood", wall: "timber", ambient: h.ambient === "night" ? "night" : "indoor" };
    case "cave":
      return { floor: "cave", wall: "rock", ambient: "dark" };
    case "forest":
      return { floor: h.floor ?? "forest", wall: "rock", ambient: outdoorAmbient };
    case "road":
      return { floor: h.floor ?? "grass", wall: "rock", ambient: outdoorAmbient };
    case "city":
      return { floor: h.floor === "snow" ? "snow" : "cobbles", wall: "stone", ambient: outdoorAmbient };
    case "plain":
      return { floor: h.floor ?? "grass", wall: "rock", ambient: outdoorAmbient };
    default:
      return { floor: "flagstone", wall: "stone", ambient: "dark" };
  }
}

// ───────────────────────────── placement core ─────────────────────────────

type Ctx = {
  g: string[][];
  rng: () => number;
  decor: MapDecor[];
  cols: number;
  rows: number;
  anchor: { x: number; y: number };
  /** start squares that must stay clear (party + foes) */
  keep: { x: number; y: number }[];
  reach: number;
  /** squares already claimed by solid props (no stacking) */
  used: Set<string>;
  /** squares holding loose clutter (barrels, sacks…) so it doesn't pile up on itself */
  clutter: Set<string>;
};
const key = (x: number, y: number) => `${x},${y}`;
const r2 = (n: number) => Math.round(n * 100) / 100;
const pick = <T,>(rng: () => number, a: T[]) => a[Math.floor(rng() * a.length)];

function reachable(g: string[][], from: { x: number; y: number }) {
  const rows = g.length, cols = g[0].length;
  const ok = (c: string) => ".,~=/+".includes(c);
  if (!ok(g[from.y]?.[from.x] ?? " ")) return 0;
  const seen = new Uint8Array(rows * cols);
  const q = [from.y * cols + from.x];
  seen[q[0]] = 1;
  let n = 0;
  while (q.length) {
    const k = q.pop()!;
    n++;
    const x = k % cols, y = (k / cols) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const nk = ny * cols + nx;
      if (!seen[nk] && ok(g[ny][nx])) {
        seen[nk] = 1;
        q.push(nk);
      }
    }
  }
  return n;
}

/** Squares a prop covers (≥ 45% overlap). */
export const decorCells = (d: MapDecor) => coverCells(d.k, d.x, d.y, d.r ?? 0, d.w, d.h);

/** Squares a prop centred at (x, y) covers (≥ 45% overlap). */
function coverCells(k: string, x: number, y: number, r = 0, w?: number, h?: number) {
  let [fw, fh] = DECOR_SIZE[k] ?? [1, 1];
  if (w) (fh = h ?? fh * (w / fw)), (fw = w);
  else if (h) fh = h;
  if (r % 180 !== 0) [fw, fh] = [fh, fw];
  const out: { x: number; y: number }[] = [];
  for (let cy = Math.floor(y - fh / 2); cy <= Math.floor(y + fh / 2); cy++)
    for (let cx = Math.floor(x - fw / 2); cx <= Math.floor(x + fw / 2); cx++) {
      const ox = Math.min(cx + 1, x + fw / 2) - Math.max(cx, x - fw / 2);
      const oy = Math.min(cy + 1, y + fh / 2) - Math.max(cy, y - fh / 2);
      if (ox > 0 && oy > 0 && ox * oy >= 0.45 * Math.min(1, fw) * Math.min(1, fh)) out.push({ x: cx, y: cy });
    }
  if (!out.length) out.push({ x: Math.floor(x), y: Math.floor(y) });
  return out;
}

/**
 * Place a prop. Solid props need free floor under them and must not cut anything off; their
 * squares become obstacles. Returns false (and changes nothing) when it doesn't fit.
 */
function put(c: Ctx, k: string, x: number, y: number, opts: { r?: number; w?: number; h?: number; z?: 0 | 1 | 2; on?: string; solid?: boolean } = {}) {
  const r = opts.r ?? 0;
  const solid = opts.solid ?? DECOR_SOLID.has(k);
  // Solid props need their whole footprint; dressing only needs the square under its centre.
  const cells = solid ? coverCells(k, x, y, r, opts.w, opts.h) : [{ x: Math.floor(x), y: Math.floor(y) }];
  const allowed = opts.on ?? (solid ? "." : ".,=");
  for (const p of cells) {
    const t = c.g[p.y]?.[p.x];
    if (t == null || !allowed.includes(t)) return false;
    if (solid && c.used.has(key(p.x, p.y))) return false;
    if (solid && c.keep.some((q) => Math.abs(p.x - q.x) + Math.abs(p.y - q.y) <= 1)) return false;
  }
  if (solid) {
    // Never block a doorway's approach.
    for (const p of cells)
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if ("+/".includes(c.g[p.y + dy]?.[p.x + dx] ?? "")) return false;
    const prev = cells.map((p) => c.g[p.y][p.x]);
    for (const p of cells) c.g[p.y][p.x] = "o";
    const n = reachable(c.g, c.anchor);
    if (n !== c.reach - cells.length) {
      cells.forEach((p, i) => (c.g[p.y][p.x] = prev[i]));
      return false;
    }
    c.reach = n;
    for (const p of cells) c.used.add(key(p.x, p.y));
  }
  const z = opts.z ?? (k.startsWith("tree-") ? 2 : solid || ["chair", "stool", "bench", "chest", "sacks", "barrel", "crate", "torch", "candelabra", "bones", "log-fallen", "stump", "bush-a", "bush-b", "reeds", "fence", "hay-bale", "rubble-pile"].includes(k) ? 1 : 0);
  if (!solid && z === 1 && !["chair", "stool", "torch", "candelabra", "bench"].includes(k)) {
    const ck = key(Math.floor(x), Math.floor(y));
    if (c.clutter.has(ck) || c.used.has(ck)) return false;
    c.clutter.add(ck);
  }
  const d: MapDecor = { k, x: r2(x), y: r2(y) };
  if (r) d.r = r;
  if (opts.w) d.w = opts.w;
  if (opts.h) d.h = opts.h;
  d.z = z;
  c.decor.push(d);
  return true;
}

const floorCells = (c: Ctx, room: Room) => {
  const out: { x: number; y: number }[] = [];
  for (let y = room.y; y < room.y + room.h; y++) for (let x = room.x; x < room.x + room.w; x++) if (c.g[y]?.[x] === ".") out.push({ x, y });
  return out;
};
/** Floor squares of a room touching its wall on a given side (for wall-hugging furniture). */
function wallSide(c: Ctx, room: Room, side: "n" | "s" | "w" | "e") {
  const out: { x: number; y: number }[] = [];
  if (side === "n" || side === "s") {
    const y = side === "n" ? room.y : room.y + room.h - 1;
    const wy = side === "n" ? y - 1 : y + 1;
    for (let x = room.x; x < room.x + room.w; x++) if (c.g[y]?.[x] === "." && c.g[wy]?.[x] === "#") out.push({ x, y });
  } else {
    const x = side === "w" ? room.x : room.x + room.w - 1;
    const wx = side === "w" ? x - 1 : x + 1;
    for (let y = room.y; y < room.y + room.h; y++) if (c.g[y]?.[x] === "." && c.g[y]?.[wx] === "#") out.push({ x, y });
  }
  return out;
}
const SIDE_ROT = { n: 0, s: 180, w: 270, e: 90 } as const;
/** Centre for a prop of depth `d` squares flush against a wall side at square p. */
function flush(side: "n" | "s" | "w" | "e", p: { x: number; y: number }, d: number, along = 0.5) {
  if (side === "n") return { x: p.x + along, y: p.y + d / 2 };
  if (side === "s") return { x: p.x + along, y: p.y + 1 - d / 2 };
  if (side === "w") return { x: p.x + d / 2, y: p.y + along };
  return { x: p.x + 1 - d / 2, y: p.y + along };
}

function torches(c: Ctx, room: Room, n: number) {
  const sides = (["n", "s", "w", "e"] as const).filter((s) => wallSide(c, room, s).length > 1);
  for (let i = 0; i < n && sides.length; i++) {
    const side = sides[i % sides.length];
    const cells = wallSide(c, room, side);
    const p = cells[Math.floor((cells.length * (i + 1)) / (n + 1)) % cells.length] ?? pick(c.rng, cells);
    const at = flush(side, p, 0.3);
    put(c, "torch", at.x, at.y, { r: SIDE_ROT[side], solid: false, z: 1 });
  }
}

function scatter(c: Ctx, room: Room, keys: string[], n: number, opts: { on?: string } = {}) {
  const cells = floorCells(c, room);
  for (let i = 0; i < n * 3 && n > 0 && cells.length; i++) {
    const p = pick(c.rng, cells);
    if (put(c, pick(c.rng, keys), p.x + 0.2 + c.rng() * 0.6, p.y + 0.2 + c.rng() * 0.6, { r: Math.floor(c.rng() * 4) * 90, on: opts.on })) n--;
  }
}

function cobwebs(c: Ctx, room: Room) {
  const corners = [
    [room.x, room.y, 0],
    [room.x + room.w - 1, room.y, 90],
    [room.x + room.w - 1, room.y + room.h - 1, 180],
    [room.x, room.y + room.h - 1, 270],
  ] as const;
  for (const [x, y, r] of corners) if (c.rng() < 0.35 && c.g[y]?.[x] === ".") put(c, "cobweb", x + (r === 0 || r === 270 ? 0.45 : 0.55), y + (r < 180 ? 0.45 : 0.55), { r, z: 0, solid: false });
}

// ───────────────────────────── room furnishers ─────────────────────────────

function furnish(c: Ctx, room: Room, f: Set<string>) {
  const cx = room.x + room.w / 2, cy = room.y + room.h / 2;
  const big = room.w >= 7 && room.h >= 5;
  switch (room.kind) {
    case "crypt": {
      const n = Math.max(1, Math.floor((room.w - 1) / 2));
      for (let i = 0; i < n; i++) {
        const x = room.x + 1 + i * 2 + (room.w % 2 === 0 ? 0.5 : 0);
        if (room.h >= 4) put(c, "sarcophagus", x, room.y + 1.25);
        if (room.h >= 6) put(c, "sarcophagus", x, room.y + room.h - 1.25);
      }
      put(c, "candelabra", room.x + 0.5, room.y + room.h - 0.5, { solid: false });
      put(c, "candelabra", room.x + room.w - 0.5, room.y + room.h - 0.5, { solid: false });
      scatter(c, room, ["bones"], 1 + Math.floor(c.rng() * 2));
      break;
    }
    case "library": {
      for (const side of ["n", "s"] as const) {
        const cells = wallSide(c, room, side);
        for (let i = 0; i + 2 <= cells.length; i += 2) {
          if (cells[i + 1]?.x !== cells[i].x + 1) continue;
          const at = flush(side, cells[i], 0.6, 1.1);
          put(c, "bookshelf", at.x, at.y, { r: side === "s" ? 180 : 0 });
        }
      }
      put(c, "rug-rect", cx, cy, { w: Math.min(3, room.w - 2), z: 0 });
      put(c, "desk", cx, cy, { r: c.rng() < 0.5 ? 0 : 180 });
      put(c, "candelabra", room.x + 0.5, cy, { solid: false });
      break;
    }
    case "barracks": {
      for (const side of ["n", "s"] as const) {
        const cells = wallSide(c, room, side);
        for (let i = 0; i < cells.length; i += 2) {
          const at = flush(side, cells[i], 2);
          if (put(c, "cot", at.x, at.y, { r: side === "s" ? 180 : 0 }) && c.rng() < 0.4) put(c, "chest", at.x + 1, at.y + (side === "n" ? -0.55 : 0.55), { solid: false });
        }
      }
      const w = wallSide(c, room, "w");
      if (w.length >= 2) put(c, "weapon-rack", room.x + 0.3, w[0].y + 1, { r: 270 });
      put(c, "table-small", cx, cy);
      put(c, "stool", cx - 0.9, cy, { solid: false });
      put(c, "stool", cx + 0.9, cy + 0.1, { solid: false });
      break;
    }
    case "throne": {
      const top = wallSide(c, room, "n");
      put(c, "carpet-runner", cx, cy + 0.5, { r: 90, w: room.h - 1, h: 1.1, z: 0 });
      put(c, "throne", cx, room.y + 0.9);
      if (top.length) {
        put(c, "brazier", cx - 2, room.y + 0.6);
        put(c, "brazier", cx + 2, room.y + 0.6);
      }
      for (let y = room.y + 2; y < room.y + room.h - 1; y += 2) {
        put(c, "pillar", room.x + 1.5, y + 0.5);
        put(c, "pillar", room.x + room.w - 1.5, y + 0.5);
      }
      break;
    }
    case "storage": {
      const corners = [
        [room.x + 0.95, room.y + 0.95],
        [room.x + room.w - 0.95, room.y + 0.95],
        [room.x + 0.95, room.y + room.h - 0.95],
        [room.x + room.w - 0.95, room.y + room.h - 0.95],
      ];
      for (const [x, y] of corners) put(c, pick(c.rng, ["barrels-cluster", "crates-stack"]), x, y, { r: Math.floor(c.rng() * 4) * 90 });
      scatter(c, room, ["barrel", "crate", "sacks"], 3);
      break;
    }
    case "shrine": {
      put(c, "altar", cx, room.y + 0.9);
      put(c, "carpet-runner", cx, cy + 0.8, { r: 90, w: Math.max(2, room.h - 2), h: 1, z: 0 });
      put(c, "candelabra", cx - 1.7, room.y + 0.6, { solid: false });
      put(c, "candelabra", cx + 1.7, room.y + 0.6, { solid: false });
      if (room.w >= 6) {
        put(c, "statue", room.x + 0.8, room.y + room.h - 0.8);
        put(c, "statue", room.x + room.w - 0.8, room.y + room.h - 0.8);
      }
      break;
    }
    case "prison": {
      const cells = wallSide(c, room, "n");
      for (let i = 0; i + 1 < cells.length; i += 3) put(c, "prison-bars", cells[i].x + 1, cells[i].y + 1.15, { solid: false, z: 1 });
      scatter(c, room, ["bones", "sacks"], 2);
      put(c, "brazier", cx, cy + 1);
      break;
    }
    case "guard": {
      const tx = room.x + 1.5, ty = room.y + room.h - 1.5;
      if (put(c, "table-small", tx, ty)) {
        put(c, "stool", tx + 0.85, ty - 0.1, { solid: false });
        put(c, "stool", tx, ty - 0.9, { solid: false });
      }
      const w = wallSide(c, room, "e");
      if (w.length >= 2) put(c, "weapon-rack", room.x + room.w - 0.3, w[0].y + 1, { r: 90 });
      put(c, "brazier", room.x + 0.6, room.y + 0.6);
      break;
    }
    case "lair": {
      scatter(c, room, ["bones"], 3);
      scatter(c, room, ["blood-stain"], 2);
      put(c, "rubble-pile", room.x + room.w - 1, room.y + 1, { solid: false });
      break;
    }
    case "home": {
      put(c, "table-small", cx, cy);
      put(c, "chair", cx - 0.8, cy, { r: 270, solid: false });
      const n = wallSide(c, room, "n");
      if (n.length) put(c, "bed", room.x + 0.7, room.y + 1.1);
      put(c, pick(c.rng, ["chest", "barrel", "sacks"]), room.x + room.w - 0.6, room.y + 0.6, { solid: false });
      if (room.w >= 4) put(c, "rug-round", cx, cy, { w: 1.6, z: 0 });
      break;
    }
    default: {
      if (big && c.rng() < 0.6)
        for (const [px, py] of [[room.x + 1.5, room.y + 1.5], [room.x + room.w - 1.5, room.y + 1.5], [room.x + 1.5, room.y + room.h - 1.5], [room.x + room.w - 1.5, room.y + room.h - 1.5]]) put(c, "pillar", px, py);
      if (c.rng() < 0.5) put(c, "brazier", cx, cy);
      scatter(c, room, ["bones", "rocks-small"], 1);
    }
  }
  if (f.has("bones") && room.kind !== "lair") scatter(c, room, ["bones"], 1);
  if (f.has("blood")) scatter(c, room, ["blood-stain"], 1);
}

const DUNGEON_KINDS: RoomKind[] = ["crypt", "library", "barracks", "storage", "shrine", "guard", "empty", "prison", "library", "storage"];

function dressDungeon(c: Ctx, rooms: Room[], h: SceneHints) {
  // Room kinds: the scene's first, the biggest room gets the grandest one.
  const bySize = [...rooms].sort((a, b) => b.w * b.h - a.w * a.h);
  const wanted = [...h.kinds];
  if (!wanted.length && bySize[0] && bySize[0].w >= 7 && c.rng() < 0.5) wanted.push(c.rng() < 0.5 ? "throne" : "shrine");
  for (const r of bySize) r.kind = wanted.shift() ?? (r === rooms[0] ? "guard" : r === rooms[rooms.length - 1] ? "lair" : pick(c.rng, DUNGEON_KINDS));
  // Echo the scene's room kinds so the whole map feels like that place.
  if (h.kinds.length) for (const r of rooms) if (!h.kinds.includes(r.kind!) && r !== rooms[0] && c.rng() < 0.5) r.kind = pick(c.rng, h.kinds);
  for (const r of rooms) {
    torches(c, r, r.w * r.h > 30 ? 2 : 1);
    furnish(c, r, h.features);
    cobwebs(c, r);
  }
  rubble(c, ["rubble-pile", "rocks-small"]);
}

/** Difficult-terrain squares get loose debris on top. */
function rubble(c: Ctx, keys: string[]) {
  for (let y = 0; y < c.rows; y++)
    for (let x = 0; x < c.cols; x++)
      if (c.g[y][x] === "," && c.rng() < 0.55) put(c, pick(c.rng, keys), x + 0.5 + (c.rng() - 0.5) * 0.4, y + 0.5 + (c.rng() - 0.5) * 0.4, { r: Math.floor(c.rng() * 360), on: ",", solid: false, z: 1, w: 0.9 + c.rng() * 0.6 });
}

function dressTavern(c: Ctx, rooms: Room[]) {
  const hall = rooms.find((r) => r.id === "hall");
  const back = rooms.find((r) => r.id === "back");
  if (hall) {
    hall.kind = "hall";
    // Bar counter along the inner (east) wall, a step out from it, shelves of bottles behind.
    const bx = hall.x + hall.w - 1.5;
    const y0 = hall.y + 2, y1 = hall.y + hall.h - 2;
    const len = y1 - y0;
    const seg = len >= 8 ? 2 : 1;
    for (let s = 0; s < seg; s++) {
      const l = len / seg;
      put(c, "bar-counter", bx, y0 + l * s + l / 2, { r: 90, w: l, h: 1 });
    }
    for (let y = hall.y + 1; y + 2 <= hall.y + hall.h - 1; y += 3) put(c, "shelf-bottles", hall.x + hall.w - 0.25, y + 1, { r: 90, solid: false, z: 1 });
    for (let y = y0 + 1; y < y1; y += 2) put(c, "stool", bx - 1.1, y + 0.5, { solid: false });
    put(c, "barrels-cluster", hall.x + hall.w - 1, hall.y + 1);
    // Hearth on the west wall.
    put(c, "hearth", hall.x + 0.7, hall.y + hall.h / 2, { r: 270 });
    put(c, "rug-round", hall.x + 3, hall.y + hall.h / 2, { w: 2.4, z: 0 });
    // Tables on a loose grid.
    const spots: [number, number][] = [];
    for (let y = hall.y + 2; y < hall.y + hall.h - 2; y += 3.5) for (let x = hall.x + 3.5; x < bx - 3; x += 3.5) spots.push([x + (c.rng() - 0.5) * 0.6, y + (c.rng() - 0.5) * 0.6]);
    for (const [x, y] of spots) put(c, c.rng() < 0.75 ? "table-round" : "table-small", x, y, { r: Math.floor(c.rng() * 4) * 90 });
    const longY = hall.y + hall.h - 2;
    put(c, "table-long", hall.x + hall.w / 2 - 2, longY);
    put(c, "rug-rect", hall.x + hall.w / 2 - 2, hall.y + 1.2, { w: 3, z: 0 });
    torches(c, hall, 2);
  }
  if (back) {
    back.kind = "kitchen";
    put(c, "cauldron", back.x + back.w / 2, back.y + 1);
    put(c, "table-small", back.x + back.w / 2, back.y + back.h / 2 + 1.5);
    put(c, "barrels-cluster", back.x + back.w - 1, back.y + back.h - 1);
    put(c, "crates-stack", back.x + 1, back.y + back.h - 1);
    put(c, "sacks", back.x + back.w - 0.8, back.y + 2.5, { solid: false });
    put(c, "shelf-bottles", back.x + back.w - 0.25, back.y + back.h / 2, { r: 90, solid: false, z: 1 });
  }
  // The street outside.
  for (let i = 0; i < 3; i++) {
    const cells: { x: number; y: number }[] = [];
    for (let y = 0; y < c.rows; y++) for (let x = 0; x < c.cols; x++) if (c.g[y][x] === "=") cells.push({ x, y });
    const p = cells.length ? pick(c.rng, cells) : null;
    if (p) put(c, pick(c.rng, ["barrel", "hay-bale", "crate"]), p.x + 0.5, p.y + 0.5, { on: "=", solid: false, r: Math.floor(c.rng() * 4) * 90 });
  }
}

function openCells(c: Ctx, ch = ".") {
  const out: { x: number; y: number }[] = [];
  for (let y = 0; y < c.rows; y++) for (let x = 0; x < c.cols; x++) if (c.g[y][x] === ch) out.push({ x, y });
  return out;
}

function nearWall(c: Ctx, x: number, y: number) {
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if ("# ".includes(c.g[y + dy]?.[x + dx] ?? " ")) return true;
  return false;
}

function dressCave(c: Ctx, h: SceneHints, foes: { x: number; y: number }) {
  const floor = openCells(c);
  const wallHug = floor.filter((p) => nearWall(c, p.x, p.y));
  let n = Math.round(floor.length / 28);
  for (let i = 0; i < n * 4 && n > 0; i++) {
    const p = pick(c.rng, wallHug);
    if (put(c, c.rng() < 0.7 ? "stalagmite" : pick(c.rng, ["boulder-a", "boulder-b"]), p.x + 0.5, p.y + 0.5, { r: Math.floor(c.rng() * 360) })) n--;
  }
  const glow = h.features.has("crystals") ? "crystals" : "mushrooms-glow";
  let g = h.features.has("mushrooms") || h.features.has("crystals") ? 6 : 3;
  const water = openCells(c, "~");
  const nearWater = floor.filter((p) => water.some((w) => Math.abs(w.x - p.x) + Math.abs(w.y - p.y) <= 2));
  for (let i = 0; i < g * 4 && g > 0; i++) {
    const p = pick(c.rng, nearWater.length && c.rng() < 0.5 ? nearWater : wallHug);
    if (put(c, glow === "crystals" && c.rng() < 0.3 ? "mushrooms-glow" : glow, p.x + 0.5, p.y + 0.5, { r: Math.floor(c.rng() * 360), solid: glow === "crystals" })) g--;
  }
  for (const p of water) if (c.rng() < 0.08) put(c, "rocks-small", p.x + 0.5, p.y + 0.5, { on: "~", solid: false, z: 0, r: Math.floor(c.rng() * 360) });
  // The foes' den.
  const den: Room = { id: "den", x: foes.x - 2, y: foes.y - 2, w: 5, h: 5 };
  scatter(c, den, ["bones"], h.features.has("bones") ? 4 : 2);
  if (h.features.has("camp")) put(c, "campfire", foes.x + 1.5, foes.y + 0.5);
  // A lair ringed with candles (stolen, ritual…): candelabras around the den light it up.
  if (h.features.has("candles"))
    for (const [dx, dy] of [[-2, -2], [2, -2], [-2, 2], [2, 2], [0, -3], [3, 0], [-3, 0], [0, 3]]) put(c, "candelabra", foes.x + dx + 0.5, foes.y + dy + 0.5, { solid: false });
  rubble(c, ["rocks-small", "rubble-pile"]);
  scatter(c, { id: "all", x: 0, y: 0, w: c.cols, h: c.rows }, ["rocks-small"], Math.round(floor.length / 40));
}

function treeKind(c: Ctx, h: SceneHints, biome: MapBiome) {
  if (h.features.has("deadwood") || h.floor === "mud" || h.floor === "sand") return c.rng() < 0.7 ? "tree-dead" : "tree-oak";
  if (h.features.has("pines") || h.floor === "snow") return c.rng() < 0.8 ? "tree-pine" : "tree-dead";
  if (h.features.has("birch")) return c.rng() < 0.7 ? "tree-birch" : "tree-oak";
  const r = c.rng();
  return biome === "road" ? (r < 0.55 ? "tree-oak" : r < 0.8 ? "tree-birch" : "tree-pine") : r < 0.5 ? "tree-oak" : r < 0.75 ? "tree-pine" : "tree-birch";
}

function dressOutdoor(c: Ctx, biome: MapBiome, h: SceneHints, starts: { party: { x: number; y: number }; foes: { x: number; y: number } }) {
  const swamp = h.floor === "mud";
  // Plains get a few trees and boulders of their own.
  if (biome === "plain") {
    const tryTree = (x: number, y: number) => {
      if (c.g[y]?.[x] !== "." || c.keep.some((q) => Math.abs(q.x - x) + Math.abs(q.y - y) <= 2)) return;
      c.g[y][x] = "T";
      const reach = reachable(c.g, c.anchor);
      if (reach !== c.reach - 1) c.g[y][x] = ".";
      else c.reach = reach;
    };
    // Groves and copses, not a uniform sprinkle.
    const groves = 3 + Math.floor(c.rng() * 3);
    for (let k = 0; k < groves; k++) {
      const gx = 2 + Math.floor(c.rng() * (c.cols - 4)), gy = 2 + Math.floor(c.rng() * (c.rows - 4));
      if (c.keep.some((q) => Math.hypot(q.x - gx, q.y - gy) < 5)) continue;
      const r = 2 + c.rng() * 2.5;
      for (let y = Math.floor(gy - r); y <= gy + r; y++) for (let x = Math.floor(gx - r); x <= gx + r; x++) if (Math.hypot(x - gx, y - gy) <= r && c.rng() < 0.62) tryTree(x, y);
      for (let y = Math.floor(gy - r - 1); y <= gy + r + 1; y++) for (let x = Math.floor(gx - r - 1); x <= gx + r + 1; x++) if (c.g[y]?.[x] === "." && Math.hypot(x - gx, y - gy) <= r + 1.2 && c.rng() < 0.3) c.g[y][x] = ",";
    }
    if (h.features.has("pond") || (!swamp && c.rng() < 0.45)) {
      const px = Math.floor(c.cols * (0.3 + c.rng() * 0.4)), py = Math.floor(c.rows * (0.2 + c.rng() * 0.6));
      const r = 1.6 + c.rng() * 1.4;
      for (let y = Math.floor(py - r); y <= py + r; y++)
        for (let x = Math.floor(px - r * 1.4); x <= px + r * 1.4; x++)
          if (c.g[y]?.[x] === "." && Math.hypot((x - px) / 1.4, y - py) <= r && !c.keep.some((q) => Math.abs(q.x - x) + Math.abs(q.y - y) <= 2)) c.g[y][x] = "~";
      c.reach = reachable(c.g, c.anchor);
    }
    let n = Math.round((c.cols * c.rows) / 110);
    for (let i = 0; i < n * 4 && n > 0; i++) {
      const p = pick(c.rng, openCells(c));
      if (Math.hypot(p.x - starts.party.x, p.y - starts.party.y) < 4 || Math.hypot(p.x - starts.foes.x, p.y - starts.foes.y) < 4) continue;
      if (c.rng() < 0.45) {
        if (put(c, pick(c.rng, ["boulder-a", "boulder-b"]), p.x + 0.5, p.y + 0.5, { r: Math.floor(c.rng() * 360) })) n--;
      } else {
        const prev = c.g[p.y][p.x];
        c.g[p.y][p.x] = "T";
        const reach = reachable(c.g, c.anchor);
        if (reach !== c.reach - 1) c.g[p.y][p.x] = prev;
        else (c.reach = reach), n--;
      }
    }
    if (swamp)
      for (let k = 0; k < 3; k++) {
        const p = pick(c.rng, openCells(c));
        for (const q of openCells(c)) if (Math.hypot(q.x - p.x, q.y - p.y) < 1.2 + c.rng() * 1.5 && Math.abs(q.x - c.anchor.x) + Math.abs(q.y - c.anchor.y) > 2) c.g[q.y][q.x] = "~";
        c.reach = reachable(c.g, c.anchor);
      }
  }
  // Every tree square gets a canopy (overlapping canopies read as woodland, not a grid).
  for (let y = 0; y < c.rows; y++)
    for (let x = 0; x < c.cols; x++) {
      if (c.g[y][x] !== "T") continue;
      const k = treeKind(c, h, biome);
      const base = DECOR_SIZE[k][0];
      put(c, k, x + 0.5 + (c.rng() - 0.5) * 0.5, y + 0.5 + (c.rng() - 0.5) * 0.5, { on: "T", solid: false, z: 2, r: Math.floor(c.rng() * 360), w: r2(base * (0.75 + c.rng() * 0.45)) });
    }
  // Undergrowth on difficult squares.
  for (let y = 0; y < c.rows; y++)
    for (let x = 0; x < c.cols; x++) {
      if (c.g[y][x] !== "," || c.rng() < 0.4) continue;
      const nearWater = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => c.g[y + dy]?.[x + dx] === "~");
      const k = swamp || nearWater ? "reeds" : h.floor === "snow" || h.floor === "sand" ? "rocks-small" : pick(c.rng, ["bush-a", "bush-b", "bush-a", "grass-tufts"]);
      put(c, k, x + 0.5 + (c.rng() - 0.5) * 0.3, y + 0.5 + (c.rng() - 0.5) * 0.3, { on: ",", solid: false, z: 1, r: Math.floor(c.rng() * 360), w: r2((DECOR_SIZE[k][0]) * (0.85 + c.rng() * 0.35)) });
    }
  // Water edges.
  for (const p of openCells(c, "~")) if (c.rng() < 0.12) put(c, swamp ? "reeds" : "rocks-small", p.x + 0.5, p.y + 0.5, { on: "~", solid: false, z: 1, r: Math.floor(c.rng() * 360) });
  // Clearing / camp.
  const camp = h.features.has("camp") || (biome === "forest" && c.rng() < 0.35);
  if (camp) {
    const at = biome === "road" ? { x: starts.foes.x - 3, y: starts.foes.y + 3 } : { x: Math.round(c.cols / 2), y: Math.round(c.rows / 2) };
    if (put(c, "campfire", at.x + 0.5, at.y + 0.5)) {
      put(c, "tent", at.x - 2, at.y - 1.5, { r: 0 });
      put(c, "log-fallen", at.x + 0.5, at.y + 2, { w: 2, solid: false, z: 1 });
      put(c, "sacks", at.x + 2.2, at.y - 0.5, { solid: false });
    }
  }
  if (biome === "road" || h.features.has("wagon")) {
    const roads = openCells(c, "=");
    for (let i = 0; i < 20 && roads.length; i++) {
      const p = pick(c.rng, roads.filter((q) => q.x > 6 && q.x < c.cols - 7));
      if (!p) break;
      if (put(c, "wagon", p.x + 0.5, p.y + 0.5, { on: "=", r: c.rng() < 0.5 ? 0 : 180 })) {
        put(c, pick(c.rng, ["crate", "barrel", "sacks"]), p.x + 2.4, p.y + 1.2, { solid: false, on: ".,=" });
        break;
      }
    }
  }
  // Fine dressing so open ground never reads as a flat fill.
  const open = openCells(c);
  const decals = h.floor === "snow" ? ["rocks-small", "grass-tufts"] : h.floor === "sand" ? ["rocks-small", "rocks-small", "grass-tufts"] : swamp ? ["reeds", "grass-tufts", "rocks-small"] : ["grass-tufts", "flowers", "rocks-small", "grass-tufts"];
  for (let i = 0; i < open.length / 28; i++) {
    const p = pick(c.rng, open);
    put(c, pick(c.rng, decals), p.x + c.rng(), p.y + c.rng(), { solid: false, z: 0, r: Math.floor(c.rng() * 360), w: r2(0.5 + c.rng() * 0.4) });
  }
  for (let i = 0; i < open.length / 120; i++) {
    const p = pick(c.rng, open);
    put(c, c.rng() < 0.5 ? "stump" : "log-fallen", p.x + 0.5, p.y + 0.5, { solid: false, z: 1, r: Math.floor(c.rng() * 360) });
  }
}

function dressCity(c: Ctx, h: SceneHints) {
  // Building interiors (walled boxes) become homes / shops.
  const seen = new Set<string>();
  for (let y = 1; y < c.rows - 1; y++)
    for (let x = 1; x < c.cols - 1; x++) {
      if (c.g[y][x] !== "." || seen.has(key(x, y)) || c.g[y - 1][x] !== "#" || c.g[y][x - 1] !== "#") continue;
      let w = 0, hh = 0;
      while (c.g[y][x + w] === ".") w++;
      while (c.g[y + hh]?.[x] === ".") hh++;
      for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) seen.add(key(x + i, y + j));
      const room: Room = { id: `house-${x}-${y}`, x, y, w, h: hh, kind: c.rng() < 0.3 ? "storage" : "home" };
      furnish(c, room, h.features);
    }
  const street = openCells(c, "=");
  const market = h.features.has("market") || c.rng() < 0.4;
  if (market) {
    let n = 3;
    for (let i = 0; i < 40 && n > 0; i++) {
      const p = pick(c.rng, street);
      if (put(c, "market-stall", p.x + 0.5, p.y + 0.5, { on: "=", r: Math.floor(c.rng() * 2) * 180 })) n--;
    }
  }
  if (h.features.has("well") || c.rng() < 0.6)
    for (let i = 0; i < 30; i++) {
      const p = pick(c.rng, street);
      if (put(c, "well", p.x + 1, p.y + 1, { on: "=" })) break;
    }
  // Clutter against building walls.
  const hug = street.filter((p) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => c.g[p.y + dy]?.[p.x + dx] === "#"));
  for (let i = 0; i < hug.length / 6; i++) {
    const p = pick(c.rng, hug);
    put(c, pick(c.rng, ["barrel", "crate", "sacks", "hay-bale", "barrels-cluster", "crates-stack"]), p.x + 0.5, p.y + 0.5, { on: "=", r: Math.floor(c.rng() * 4) * 90 });
  }
  if (h.features.has("wagon") || c.rng() < 0.5)
    for (let i = 0; i < 30; i++) {
      const p = pick(c.rng, street);
      if (put(c, "wagon", p.x + 0.5, p.y + 0.5, { on: "=", r: c.rng() < 0.5 ? 0 : 90 })) break;
    }
  for (let i = 0; i < street.length / 25; i++) {
    const p = pick(c.rng, street);
    put(c, pick(c.rng, ["rocks-small", "grass-tufts"]), p.x + c.rng(), p.y + c.rng(), { on: "=", solid: false, z: 0, r: Math.floor(c.rng() * 360), w: 0.6 });
  }
}

/**
 * Furnish a generated map in place. Mutates `g` (solid props → `o`, plains may gain trees/pools)
 * and the rooms' `kind`; returns the decor list and style.
 */
export function dressMap(
  g: string[][],
  biome: MapBiome,
  rooms: Room[],
  starts: { party: { x: number; y: number }; foes: { x: number; y: number } },
  rng: () => number,
  hints: SceneHints,
): { decor: MapDecor[]; style: MapStyle } {
  const c: Ctx = { g, rng, decor: [], cols: g[0].length, rows: g.length, anchor: starts.party, keep: [starts.party, starts.foes], reach: reachable(g, starts.party), used: new Set(), clutter: new Set() };
  switch (biome) {
    case "tavern":
      dressTavern(c, rooms);
      break;
    case "cave":
      dressCave(c, hints, starts.foes);
      break;
    case "city":
      dressCity(c, hints);
      break;
    case "forest":
    case "road":
    case "plain":
      dressOutdoor(c, biome, hints, starts);
      break;
    default:
      dressDungeon(c, rooms, hints);
  }
  // Floor decals first, furniture next, canopies on top (stable within a layer).
  c.decor.sort((a, b) => (a.z ?? 1) - (b.z ?? 1));
  return { decor: c.decor, style: defaultStyle(biome, hints) };
}
