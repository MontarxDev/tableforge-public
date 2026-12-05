/**
 * Reactive world: the physical state layered over a battle map that freeform actions change.
 *
 * - Props: furniture and features with SRD object stats (Breaking Objects: AC by material, HP by
 *   size, fragile or resilient), flammable / movable / cover, doors that lock and can be forced.
 * - Elevation: tokens carry `elevationFt`; surfaces (roofs, trees, ledges) have a height and a
 *   Climb DC. Sight from height looks over one-storey walls outdoors (hasLineOfSight3d), reach and
 *   range use distance3dFt, and falling deals the SRD 1d6 Bludgeoning per 10 ft (max 20d6) + Prone.
 * - Fire: burning squares spread to flammable neighbours each round (seeded, deterministic),
 *   burn out when their fuel is spent, shed light, and burn creatures standing in them (SRD
 *   Burning: 1d4 Fire at the start of each turn).
 * - Stimuli: noises (radius by loudness), smells, lights and visible events, perceived by
 *   creatures with passive Perception, muffled by walls (each wall or closed door in the way
 *   halves a noise's reach; smells don't pass walls at all).
 * - Privacy: worldForPlayer keeps only what the viewer's party can see or has perceived.
 *
 * Pure functions; the host owns persistence (the world lives on the active map as `world`).
 */
import { CELL_FT, blocksSight, footprint, gridDistanceFt, hasLineOfSight3d, isOutdoors, mulberry32, terrainAt, type BattleMap, type MapToken } from "./battlemap";
import { decorCells, type MapDecor } from "./battlemap-dress";
import { rollDice } from "./dice";
import type { HazardKind, Loudness, PropState, StimulusKind } from "./referee";
import type { CreatureMind } from "./minds";

// ───────────────────────────── SRD object statistics ─────────────────────────────

export type Material = "cloth" | "paper" | "rope" | "straw" | "glass" | "crystal" | "ice" | "wood" | "bone" | "stone" | "iron" | "steel";
/** SRD Breaking Objects — Armor Class by substance. */
export const OBJECT_AC: Record<Material, number> = { cloth: 11, paper: 11, rope: 11, straw: 11, glass: 13, crystal: 13, ice: 13, wood: 15, bone: 15, stone: 17, iron: 19, steel: 19 };
export type ObjSize = "tiny" | "small" | "medium" | "large";
/** SRD Breaking Objects — Hit Points by size (fragile / resilient average). */
export const OBJECT_HP: Record<ObjSize, { fragile: number; resilient: number }> = {
  tiny: { fragile: 2, resilient: 5 },
  small: { fragile: 3, resilient: 10 },
  medium: { fragile: 4, resilient: 18 },
  large: { fragile: 5, resilient: 27 },
};

export type Cover = "half" | "three_quarters" | "total";
export const COVER_AC: Record<Cover, number> = { half: 2, three_quarters: 5, total: 0 };

/** AC bonus from cover. Three-quarters cover is +5 on its own, not half cover scaled up. Total cover is not an AC bonus. */
export function coverAcBonus(cover: Cover | "none" | null | undefined): number {
  if (cover === "three_quarters") return 5;
  if (cover === "half") return COVER_AC.half;
  return 0;
}

export type WorldProp = {
  id: string;
  name: string;
  kind: string;
  /** Anchor square and the squares it covers. */
  x: number;
  y: number;
  cells: { x: number; y: number }[];
  material: Material;
  size: ObjSize;
  ac: number;
  hp: number;
  maxHp: number;
  flammable: boolean;
  movable: boolean;
  /** Strength (Athletics) DC to shove / lift it when it's heavy. */
  liftDc?: number;
  cover?: Cover | null;
  /** How tall it stands (ft): stand on it to be that high. */
  heightFt: number;
  /** Climb DC to get on top (absent: you just step up, or it can't be climbed). */
  climbDc?: number;
  door?: { locked: boolean; lockDc: number; forceDc: number };
  state: PropState;
  /** Rounds it has been burning. */
  burning?: number;
  /** Index into map.decor (the painted prop it is). */
  decor?: number;
};

export type SurfaceKind = "roof" | "tree" | "wall" | "ledge" | "rafters" | "balcony" | "cliff" | "chandelier" | "prop";
export type Surface = { id: string; name: string; kind: SurfaceKind; x: number; y: number; w: number; h: number; heightFt: number; climbDc: number };

export type Stimulus = {
  id: string;
  kind: StimulusKind;
  loudness: Loudness;
  radiusFt: number;
  x: number;
  y: number;
  z?: number;
  text: string;
  round: number;
  sourceTokenId?: string | null;
  /** Insight / Intelligence DC to see it for the trick it is. */
  trickDc?: number | null;
  /** Token ids that perceived it. */
  perceivedBy: string[];
};

export type Hazard = { id: string; kind: HazardKind; cells: { x: number; y: number }[]; roundsLeft?: number | null; text?: string };

export type WorldLog = { round: number; text: string };

export type WorldState = {
  round: number;
  seed: number;
  props: WorldProp[];
  surfaces: Surface[];
  /** "x,y" → rounds burning. */
  fire: Record<string, number>;
  burnt: string[];
  hazards: Hazard[];
  stimuli: Stimulus[];
  /** Enemy minds (goals, morale, memory) by token id — DM-only. */
  minds: Record<string, CreatureMind>;
  log: WorldLog[];
};

export const key = (x: number, y: number) => `${x},${y}`;
export const unkey = (k: string) => {
  const [x, y] = k.split(",").map(Number);
  return { x, y };
};

// ───────────────────────────── props from the painted map ─────────────────────────────

type Spec = { name: string; material: Material; size: ObjSize; fragile?: boolean; flammable?: boolean; movable?: boolean; liftDc?: number; cover?: Cover; heightFt?: number; climbDc?: number; lockable?: boolean };
/** What each painted prop is, physically. Unlisted kinds (rugs, stains, grass) are dressing. */
export const PROP_SPECS: Record<string, Spec> = {
  "table-round": { name: "round table", material: "wood", size: "medium", flammable: true, movable: true, cover: "half", heightFt: 3 },
  "table-long": { name: "long table", material: "wood", size: "large", flammable: true, movable: true, liftDc: 15, cover: "half", heightFt: 3 },
  "table-small": { name: "small table", material: "wood", size: "small", flammable: true, movable: true, cover: "half", heightFt: 3 },
  chair: { name: "chair", material: "wood", size: "small", fragile: true, flammable: true, movable: true },
  stool: { name: "stool", material: "wood", size: "tiny", fragile: true, flammable: true, movable: true },
  bench: { name: "bench", material: "wood", size: "medium", flammable: true, movable: true, heightFt: 2 },
  "bar-counter": { name: "bar counter", material: "wood", size: "large", flammable: true, cover: "three_quarters", heightFt: 4 },
  barrel: { name: "barrel", material: "wood", size: "medium", flammable: true, movable: true, liftDc: 12, cover: "half", heightFt: 4 },
  "barrels-cluster": { name: "stack of barrels", material: "wood", size: "large", flammable: true, cover: "three_quarters", heightFt: 5, climbDc: 10 },
  crate: { name: "crate", material: "wood", size: "small", flammable: true, movable: true, cover: "half", heightFt: 3 },
  "crates-stack": { name: "stack of crates", material: "wood", size: "large", flammable: true, cover: "three_quarters", heightFt: 6, climbDc: 10 },
  sacks: { name: "sacks of grain", material: "cloth", size: "small", flammable: true, movable: true, cover: "half", heightFt: 2 },
  hearth: { name: "hearth", material: "stone", size: "large", cover: "half", heightFt: 4 },
  "shelf-bottles": { name: "shelf of bottles", material: "glass", size: "medium", fragile: true, flammable: true, heightFt: 6 },
  cauldron: { name: "cauldron", material: "iron", size: "medium", movable: true, liftDc: 15, cover: "half", heightFt: 3 },
  bed: { name: "bed", material: "wood", size: "medium", flammable: true, movable: true, liftDc: 12, cover: "half", heightFt: 2 },
  cot: { name: "cot", material: "cloth", size: "medium", fragile: true, flammable: true, movable: true },
  chest: { name: "chest", material: "wood", size: "small", flammable: true, movable: true, liftDc: 12, cover: "half", heightFt: 2, lockable: true },
  desk: { name: "desk", material: "wood", size: "medium", flammable: true, movable: true, liftDc: 12, cover: "half", heightFt: 3 },
  bookshelf: { name: "bookshelf", material: "wood", size: "large", flammable: true, movable: true, liftDc: 15, cover: "three_quarters", heightFt: 7, climbDc: 12 },
  candelabra: { name: "candelabra", material: "iron", size: "small", movable: true },
  brazier: { name: "brazier", material: "iron", size: "small", movable: true, liftDc: 10 },
  torch: { name: "torch", material: "wood", size: "tiny", fragile: true, flammable: true, movable: true },
  altar: { name: "altar", material: "stone", size: "large", cover: "half", heightFt: 4 },
  statue: { name: "statue", material: "stone", size: "large", cover: "three_quarters", heightFt: 8, climbDc: 12 },
  sarcophagus: { name: "sarcophagus", material: "stone", size: "large", cover: "half", heightFt: 3 },
  throne: { name: "throne", material: "wood", size: "medium", flammable: true, cover: "half", heightFt: 5 },
  pillar: { name: "pillar", material: "stone", size: "large", cover: "three_quarters", heightFt: 15, climbDc: 15 },
  "weapon-rack": { name: "weapon rack", material: "wood", size: "medium", flammable: true, movable: true, cover: "half", heightFt: 5 },
  "prison-bars": { name: "iron bars", material: "iron", size: "large", heightFt: 10, climbDc: 12 },
  "tree-oak": { name: "oak", material: "wood", size: "large", flammable: true, cover: "three_quarters", heightFt: 25, climbDc: 10 },
  "tree-pine": { name: "pine", material: "wood", size: "large", flammable: true, cover: "three_quarters", heightFt: 30, climbDc: 12 },
  "tree-birch": { name: "birch", material: "wood", size: "large", flammable: true, cover: "half", heightFt: 20, climbDc: 12 },
  "tree-dead": { name: "dead tree", material: "wood", size: "large", flammable: true, cover: "half", heightFt: 20, climbDc: 10 },
  "bush-a": { name: "bush", material: "wood", size: "small", fragile: true, flammable: true, cover: "half", heightFt: 3 },
  "bush-b": { name: "bush", material: "wood", size: "small", fragile: true, flammable: true, cover: "half", heightFt: 3 },
  "boulder-a": { name: "boulder", material: "stone", size: "large", cover: "three_quarters", heightFt: 5, climbDc: 10 },
  "boulder-b": { name: "boulder", material: "stone", size: "large", cover: "three_quarters", heightFt: 6, climbDc: 10 },
  "log-fallen": { name: "fallen log", material: "wood", size: "large", flammable: true, cover: "half", heightFt: 3 },
  stump: { name: "stump", material: "wood", size: "small", flammable: true, heightFt: 2 },
  tent: { name: "tent", material: "cloth", size: "large", fragile: true, flammable: true },
  wagon: { name: "wagon", material: "wood", size: "large", flammable: true, movable: true, liftDc: 20, cover: "three_quarters", heightFt: 5, climbDc: 5 },
  well: { name: "well", material: "stone", size: "large", cover: "half", heightFt: 3 },
  "market-stall": { name: "market stall", material: "wood", size: "large", flammable: true, cover: "half", heightFt: 8, climbDc: 12 },
  fence: { name: "fence", material: "wood", size: "medium", flammable: true, cover: "half", heightFt: 4 },
  "hay-bale": { name: "hay bale", material: "straw", size: "small", flammable: true, movable: true, cover: "half", heightFt: 3 },
  stalagmite: { name: "stalagmite", material: "stone", size: "medium", cover: "half", heightFt: 6, climbDc: 15 },
  chandelier: { name: "chandelier", material: "iron", size: "medium", heightFt: 12 },
};

/**
 * Fire needs fuel. The floor only burns if it's wood or straw: plank floors (style "wood", or a
 * tavern with no style), straw / hay / thatch strewn floors. Stone, earth, cobbles, sand, snow,
 * bare ground and short grass don't carry a fire; dry undergrowth (",") and trees do. Doors are
 * wood and burn anywhere.
 */
export const FLAMMABLE_FLOORS: Record<string, { fuel: number; catch: number }> = {
  straw: { fuel: 2, catch: 0.7 },
  hay: { fuel: 2, catch: 0.7 },
  thatch: { fuel: 2, catch: 0.7 },
  rushes: { fuel: 2, catch: 0.7 },
  wood: { fuel: 1, catch: 0.3 },
  planks: { fuel: 1, catch: 0.3 },
  timber: { fuel: 1, catch: 0.3 },
};
export function floorMaterial(m: Pick<BattleMap, "style" | "biome">): string | null {
  const f = String(m.style?.floor ?? "").toLowerCase();
  // City maps: "." squares are building interiors, drawn as plank floors (the street is cobbled outside them).
  if (m.biome === "city" && (!f || f === "cobbles")) return "wood";
  if (f) return f;
  return m.biome === "tavern" ? "wood" : null;
}
function floorFuel(m: BattleMap, x: number, y: number): number {
  const t = terrainAt(m, x, y);
  if (t === "T") return 5;
  if (t === ",") return 2; // undergrowth, dry brush
  if (t === "+" || t === "/") return 3; // wooden doors
  if (t === ".") return FLAMMABLE_FLOORS[floorMaterial(m) ?? ""]?.fuel ?? 0;
  return 0;
}
/** How readily fire jumps onto a square with no flammable prop: dry brush and straw fast, planks slowly. */
function floorCatch(m: BattleMap, x: number, y: number): number {
  const t = terrainAt(m, x, y);
  if (t === "T") return 0.45;
  if (t === ",") return 0.5;
  if (t === "+" || t === "/") return 0.35;
  return FLAMMABLE_FLOORS[floorMaterial(m) ?? ""]?.catch ?? 0;
}
/** Spilled oil / grease burns (SRD Oil: 2 rounds) wherever it lies, even on stone. */
function slickFuel(w: WorldState, x: number, y: number): number {
  return w.hazards.some((h) => h.kind === "grease" && h.cells.some((c) => c.x === x && c.y === y)) ? 2 : 0;
}

const FUEL: Record<Material, number> = { cloth: 3, paper: 2, rope: 3, straw: 2, wood: 5, glass: 2, crystal: 0, ice: 0, bone: 0, stone: 0, iron: 0, steel: 0 };

function propFrom(d: MapDecor, i: number): WorldProp | null {
  const s = PROP_SPECS[d.k];
  if (!s) return null;
  const cells = decorCells(d);
  const hp = OBJECT_HP[s.size][s.fragile ? "fragile" : "resilient"];
  return {
    id: `p${i}`,
    name: s.name,
    kind: d.k,
    x: Math.floor(d.x),
    y: Math.floor(d.y),
    cells,
    material: s.material,
    size: s.size,
    ac: OBJECT_AC[s.material],
    hp,
    maxHp: hp,
    flammable: !!s.flammable,
    movable: !!s.movable,
    ...(s.liftDc ? { liftDc: s.liftDc } : {}),
    cover: s.cover ?? null,
    heightFt: s.heightFt ?? 0,
    ...(s.climbDc ? { climbDc: s.climbDc } : {}),
    ...(s.lockable ? { door: { locked: false, lockDc: 15, forceDc: 15 } } : {}),
    state: "intact",
    decor: i,
  };
}

/** Build (or refresh) the world for a map: props from the painted decor and doors from the tiles. */
export function worldFromMap(m: BattleMap, prev?: WorldState | null): WorldState {
  if (prev) return prev;
  const props: WorldProp[] = [];
  (m.decor ?? []).forEach((d, i) => {
    const p = propFrom(d, i);
    if (p) props.push(p);
  });
  const secret = new Set((m.secrets ?? []).filter((s) => !s.found).map((s) => key(s.x, s.y)));
  for (let y = 0; y < m.rows; y++)
    for (let x = 0; x < m.cols; x++) {
      const t = terrainAt(m, x, y);
      if ((t !== "+" && t !== "/") || secret.has(key(x, y))) continue;
      props.push({
        id: `door-${x}-${y}`,
        name: "door",
        kind: "door",
        x,
        y,
        cells: [{ x, y }],
        material: "wood",
        size: "medium",
        ac: OBJECT_AC.wood,
        hp: OBJECT_HP.medium.resilient,
        maxHp: OBJECT_HP.medium.resilient,
        flammable: true,
        movable: false,
        heightFt: 0,
        cover: null,
        door: { locked: false, lockDc: 15, forceDc: 15 },
        state: t === "/" ? "open" : "closed",
      });
    }
  return { round: 0, seed: (m.seed ?? 1) >>> 0, props, surfaces: [], fire: {}, burnt: [], hazards: [], stimuli: [], minds: {}, log: [] };
}

export const propAt = (w: WorldState, x: number, y: number) => w.props.find((p) => p.state !== "burnt" && p.state !== "broken" && p.cells.some((c) => c.x === x && c.y === y)) ?? w.props.find((p) => p.cells.some((c) => c.x === x && c.y === y));

/** Find a prop by id, exact name, or the nearest one whose name / kind matches the words. */
export function findProp(w: WorldState, ref: string, near?: { x: number; y: number }): WorldProp | null {
  const r = ref.trim().toLowerCase();
  if (!r) return null;
  const byId = w.props.find((p) => p.id === ref);
  if (byId) return byId;
  const words = r.replace(/^the |^a |^an /, "").split(/\s+/).filter((x) => x.length > 2);
  const scored = w.props
    .map((p) => {
      const hay = `${p.name} ${p.kind}`.toLowerCase();
      const hit = hay === r ? 10 : words.filter((wd) => hay.includes(wd.replace(/s$/, ""))).length;
      return { p, hit, d: near ? gridDistanceFt(near, p) : 0 };
    })
    .filter((s) => s.hit > 0)
    .sort((a, b) => b.hit - a.hit || a.d - b.d);
  return scored[0]?.p ?? null;
}

// ───────────────────────────── elevation & falling ─────────────────────────────

/** SRD Falling: 1d6 Bludgeoning per 10 ft fallen (max 20d6); land Prone unless you avoid all damage. */
export function fallDice(heightFt: number): string | null {
  const n = Math.min(20, Math.floor(Math.max(0, heightFt) / 10));
  return n > 0 ? `${n}d6` : null;
}

/** Believable heights (ft) by what someone stands on, for checking a model's number. */
export const HEIGHT_RANGE: Record<string, [number, number]> = {
  roof: [8, 40],
  tree: [8, 60],
  wall: [5, 40],
  ledge: [3, 60],
  rafters: [8, 25],
  balcony: [8, 30],
  cliff: [10, 200],
  chandelier: [8, 30],
  prop: [1, 12],
};

/**
 * The model's height for an elevation effect, honoured when it is in range and plausible: near what
 * the map knows stands there (a 4-ft barrel is not 40 ft tall; a two-storey roof may be 20 ft where
 * the map guessed 15) and inside the believable range for the kind of perch. Otherwise the map's
 * height (or the nearest believable value) is used, with a reason for the DM.
 */
export function plausibleHeightFt(given: number | null | undefined, opts: { knownFt?: number | null; kind?: string | null } = {}): { heightFt: number; honored: boolean; reason?: string } {
  const r5 = (n: number) => Math.round(n / CELL_FT) * CELL_FT;
  const known = opts.knownFt && opts.knownFt > 0 ? opts.knownFt : null;
  const range = HEIGHT_RANGE[opts.kind ?? ""] ?? null;
  if (given == null || !Number.isFinite(given) || given <= 0) {
    if (given === 0) return { heightFt: 0, honored: true };
    return known ? { heightFt: r5(known), honored: false, reason: "no height given; using the map's" } : { heightFt: 0, honored: false, reason: "no height given" };
  }
  const g = Math.min(200, Math.max(CELL_FT, r5(given)));
  if (known) {
    const lo = Math.max(1, Math.min(known * 0.5, known - 5)),
      hi = Math.max(known * 2, known + 10);
    if (given < lo || given > hi) return { heightFt: Math.max(CELL_FT, r5(known)), honored: false, reason: `${given} ft is not plausible for a ${opts.kind ?? "perch"} the map has at ${known} ft` };
    return { heightFt: g, honored: true };
  }
  if (range && (given < range[0] || given > range[1])) {
    const c = Math.min(range[1], Math.max(range[0], given));
    return { heightFt: Math.max(CELL_FT, r5(c)), honored: false, reason: `${given} ft is outside ${range[0]}–${range[1]} ft for a ${opts.kind}` };
  }
  return { heightFt: g, honored: true };
}

/** Typical Climb DCs (SRD: improvise with the DC table). */
export const CLIMB_DC = { ladder: 0, rope_knotted: 5, tree: 10, rough_wall: 15, roof_from_barrel: 12, smooth_wall: 20, slick: 25 } as const;

/** The height and Climb DC of what is at / next to a square, if anything climbable. */
export function climbableNear(m: BattleMap, w: WorldState, x: number, y: number): { name: string; heightFt: number; climbDc: number; x: number; y: number } | null {
  const opts: { name: string; heightFt: number; climbDc: number; x: number; y: number; d: number }[] = [];
  for (const s of w.surfaces) if (x >= s.x - 1 && x <= s.x + s.w && y >= s.y - 1 && y <= s.y + s.h) opts.push({ name: s.name, heightFt: s.heightFt, climbDc: s.climbDc, x: Math.max(s.x, Math.min(x, s.x + s.w - 1)), y: Math.max(s.y, Math.min(y, s.y + s.h - 1)), d: 0 });
  for (const p of w.props) {
    if (!p.heightFt || p.state === "burnt" || p.state === "broken") continue;
    const c = p.cells.find((c) => Math.abs(c.x - x) <= 1 && Math.abs(c.y - y) <= 1);
    if (c) opts.push({ name: p.name, heightFt: p.heightFt, climbDc: p.climbDc ?? 0, x: c.x, y: c.y, d: 1 });
  }
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const t = terrainAt(m, x + dx, y + dy);
    if (t === "T") opts.push({ name: "tree", heightFt: 25, climbDc: 10, x: x + dx, y: y + dy, d: 2 });
    else if (t === "#" && m.biome !== "dungeon" && m.biome !== "cave") opts.push({ name: m.biome === "tavern" ? "wall (to the rafters)" : "wall to the roof", heightFt: m.biome === "tavern" ? 10 : 15, climbDc: 15, x: x + dx, y: y + dy, d: 3 });
  }
  opts.sort((a, b) => a.d - b.d);
  const o = opts[0];
  return o ? { name: o.name, heightFt: o.heightFt, climbDc: o.climbDc, x: o.x, y: o.y } : null;
}

// ───────────────────────────── fire ─────────────────────────────

export const cellFuel = (m: BattleMap, w: WorldState, x: number, y: number) => {
  if (w.burnt.includes(key(x, y))) return 0;
  const p = propAt(w, x, y);
  const pf = p && p.flammable && p.state !== "burnt" ? FUEL[p.material] + (p.size === "large" ? 2 : 0) : 0;
  return Math.max(pf, floorFuel(m, x, y), slickFuel(w, x, y));
};

export type FireTick = { spread: { x: number; y: number }[]; burntOut: { x: number; y: number }[]; propsBurnt: WorldProp[]; creaturesBurning: MapToken[]; smoke: { x: number; y: number }[] };

/**
 * Set a square alight (a torch, Fire Bolt, burning oil). Fire needs fuel: a bare stone or earth
 * square with nothing flammable on it doesn't catch (returns false) unless `force` is set, which is
 * for magical or alchemical fire (a fire hazard, Wall of Fire) that flares for a round without fuel.
 */
export function ignite(m: BattleMap, w: WorldState, x: number, y: number, opts: { force?: boolean } = {}): boolean {
  if (x < 0 || y < 0 || x >= m.cols || y >= m.rows) return false;
  const t = terrainAt(m, x, y);
  if (t === "~" || t === " ") return false;
  if (!opts.force && cellFuel(m, w, x, y) <= 0) return false;
  const k = key(x, y);
  if (w.fire[k] === undefined) w.fire[k] = 0;
  const p = propAt(w, x, y);
  if (p && p.flammable && p.state !== "burnt") {
    p.state = "burning";
    p.burning = p.burning ?? 0;
  }
  return true;
}

export function extinguish(w: WorldState, x: number, y: number, radius = 0) {
  for (const k of Object.keys(w.fire)) {
    const c = unkey(k);
    if (Math.max(Math.abs(c.x - x), Math.abs(c.y - y)) <= radius) delete w.fire[k];
  }
  for (const p of w.props) if (p.state === "burning" && p.cells.some((c) => Math.max(Math.abs(c.x - x), Math.abs(c.y - y)) <= radius)) p.state = "extinguished";
}

/**
 * One round of fire. Each burning square has a seeded chance to catch each flammable orthogonal
 * neighbour (props catch more easily than plank floors), burns for as many rounds as it has fuel,
 * then is burnt out. Burning props take 1d4 Fire a round and are destroyed at 0 HP. Creatures in
 * a burning square are returned (SRD Burning: 1d4 Fire at the start of each of their turns).
 */
export function tickFire(m: BattleMap, w: WorldState): FireTick {
  const rng = mulberry32((w.seed ^ Math.imul(w.round + 1, 2654435761)) >>> 0);
  const out: FireTick = { spread: [], burntOut: [], propsBurnt: [], creaturesBurning: [], smoke: [] };
  const burning = Object.keys(w.fire).sort();
  const next: Record<string, number> = {};
  for (const k of burning) {
    const { x, y } = unkey(k);
    const age = w.fire[k] + 1;
    const fuel = cellFuel(m, w, x, y);
    if (age > Math.max(1, fuel)) {
      out.burntOut.push({ x, y });
      if (fuel > 0) w.burnt.push(k);
      // Oil / grease that burned is gone (no longer slick).
      for (const h of w.hazards) if (h.kind === "grease") h.cells = h.cells.filter((c) => c.x !== x || c.y !== y);
      w.hazards = w.hazards.filter((h) => h.kind !== "grease" || h.cells.length > 0);
      // Its fuel is spent: whatever was burning here is ash.
      const p = propAt(w, x, y);
      if (p && p.flammable && p.state !== "burnt") {
        p.state = "burnt";
        p.hp = 0;
        p.cover = null;
        out.propsBurnt.push(p);
      }
      continue;
    }
    next[k] = age;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx,
        ny = y + dy,
        nk = key(nx, ny);
      if (w.fire[nk] !== undefined || next[nk] !== undefined) continue;
      const f = cellFuel(m, w, nx, ny);
      if (f <= 0) continue;
      const p = propAt(w, nx, ny);
      const chance = p?.flammable && p.state !== "burnt" ? (p.material === "straw" || p.material === "cloth" || p.material === "paper" ? 0.8 : 0.55) : slickFuel(w, nx, ny) ? 0.9 : floorCatch(m, nx, ny);
      if (rng() < chance) {
        next[nk] = 0;
        out.spread.push({ x: nx, y: ny });
      }
    }
  }
  w.fire = next;
  // Props: catch from burning squares, take damage, burn away.
  for (const p of w.props) {
    if (p.state === "burnt" || !p.flammable || out.propsBurnt.includes(p)) continue;
    const lit = p.cells.some((c) => next[key(c.x, c.y)] !== undefined);
    if (!lit) {
      if (p.state === "burning") p.state = "extinguished";
      continue;
    }
    p.state = "burning";
    p.burning = (p.burning ?? 0) + 1;
    p.hp = Math.max(0, p.hp - rollDice("1d4", rng).total);
    if (p.hp <= 0) {
      p.state = "burnt";
      p.cover = null;
      out.propsBurnt.push(p);
    }
  }
  for (const t of m.tokens) {
    if (t.kind === "object" || (t.elevationFt ?? 0) >= 10) continue;
    if (footprint(t).some((c) => next[key(c.x, c.y)] !== undefined)) out.creaturesBurning.push(t);
  }
  // Smoke drifts one square around anything that has burned two rounds.
  const smoke = new Set<string>();
  for (const [k, age] of Object.entries(next))
    if (age >= 2) {
      const { x, y } = unkey(k);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nk = key(x + dx, y + dy);
        if (next[nk] === undefined && !blocksSight(terrainAt(m, x + dx, y + dy))) smoke.add(nk);
      }
    }
  out.smoke = [...smoke].map(unkey);
  w.hazards = w.hazards.filter((h) => h.id !== "smoke");
  if (smoke.size) w.hazards.push({ id: "smoke", kind: "smoke", cells: out.smoke, text: "Thick smoke (heavily obscured)" });
  return out;
}

// ───────────────────────────── stimuli ─────────────────────────────

/** How far each kind of stimulus carries at each loudness (ft). Thunderwave's boom carries 300 ft (SRD). */
export const STIMULUS_FT: Record<StimulusKind, Record<Loudness, number>> = {
  noise: { faint: 15, normal: 60, loud: 150, very_loud: 300 },
  smell: { faint: 10, normal: 30, loud: 60, very_loud: 120 },
  light: { faint: 30, normal: 60, loud: 120, very_loud: 300 },
  sight: { faint: 30, normal: 60, loud: 120, very_loud: 240 },
};
/** Passive Perception DC to notice, by loudness. */
export const STIMULUS_DC: Record<Loudness, number> = { faint: 15, normal: 10, loud: 5, very_loud: 0 };

export type Perceived = { tokenId: string; name: string; kind: MapToken["kind"]; distanceFt: number; walls: number; dc: number; passive: number; perceived: boolean; why: string };

/** Walls and closed doors between two squares (each counted once). */
export function wallsBetween(m: BattleMap, ax: number, ay: number, bx: number, by: number): number {
  const steps = Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 3);
  let n = 0;
  let last = "";
  for (let i = 1; i < steps; i++) {
    const x = Math.floor(ax + 0.5 + ((bx - ax) * i) / steps);
    const y = Math.floor(ay + 0.5 + ((by - ay) * i) / steps);
    const k = key(x, y);
    if (k === last || (x === ax && y === ay) || (x === bx && y === by)) continue;
    last = k;
    const t = terrainAt(m, x, y);
    if (t === "#" || t === "+") n++;
  }
  return n;
}

/**
 * Who notices a stimulus. Noises: within the radius, halved for every wall or closed door in the
 * way, then passive Perception vs the loudness DC. Smells: walls block; open air and open doors
 * carry them. Lights and visible events need line of sight (from height too).
 */
export function perceiveStimulus(m: BattleMap, s: Pick<Stimulus, "kind" | "loudness" | "radiusFt" | "x" | "y" | "z" | "sourceTokenId">, passive: (t: MapToken) => number, opts: { keenSmell?: (t: MapToken) => boolean; keenHearing?: (t: MapToken) => boolean } = {}): Perceived[] {
  const out: Perceived[] = [];
  for (const t of m.tokens) {
    if (t.kind === "object" || t.id === s.sourceTokenId) continue;
    if (t.hp !== undefined && t.hp !== null && t.hp <= 0) continue;
    const d = gridDistanceFt(t, s);
    // Up on a roof outdoors, sound carries over the rooftops instead of through the walls.
    const walls = isOutdoors(m) && (s.z ?? 0) >= 10 ? 0 : wallsBetween(m, s.x, s.y, t.x, t.y);
    let reach = s.radiusFt;
    let dc = STIMULUS_DC[s.loudness];
    let why = "";
    if (s.kind === "noise") {
      reach = s.radiusFt / Math.pow(2, walls);
      if (opts.keenHearing?.(t)) dc -= 5;
      why = walls ? `muffled by ${walls} wall${walls > 1 ? "s" : ""}` : "";
    } else if (s.kind === "smell") {
      if (walls) reach = 0;
      if (opts.keenSmell?.(t)) dc -= 5;
      why = walls ? "walls keep the smell in" : "";
    } else {
      const los = hasLineOfSight3d(m, { x: t.x, y: t.y, z: t.elevationFt ?? 0 }, { x: s.x, y: s.y, z: s.z ?? 0 });
      if (!los) reach = 0;
      why = los ? "" : "out of sight";
    }
    // Well inside its carrying distance (half or less) a sound, smell or glimmer is hard to miss.
    const close = reach > 0 && d <= reach / 2;
    if (close) dc -= 5;
    const pp = passive(t);
    const inRange = d <= reach + 0.01;
    const perceived = inRange && pp >= dc;
    out.push({ tokenId: t.id, name: t.name, kind: t.kind, distanceFt: d, walls, dc, passive: pp, perceived, why: perceived ? why || "noticed" : !inRange ? why || "too far" : `passive Perception ${pp} < DC ${dc}` });
  }
  return out;
}

/** A compass direction from one square to another ("north-east"). */
export function direction(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const dx = to.x - from.x,
    dy = to.y - from.y;
  if (!dx && !dy) return "right here";
  const a = (Math.atan2(-dy, dx) * 180) / Math.PI;
  const names = ["east", "north-east", "north", "north-west", "west", "south-west", "south", "south-east"];
  return names[Math.round(((a + 360) % 360) / 45) % 8];
}

// ───────────────────────────── hazards ─────────────────────────────

export function hazardCells(m: BattleMap, at: { x: number; y: number }, radiusFt = 5) {
  const r = Math.max(0, Math.round(radiusFt / CELL_FT) - 1);
  const out: { x: number; y: number }[] = [];
  for (let y = at.y - r; y <= at.y + r; y++) for (let x = at.x - r; x <= at.x + r; x++) if (x >= 0 && y >= 0 && x < m.cols && y < m.rows && !blocksSight(terrainAt(m, x, y))) out.push({ x, y });
  return out;
}

export function tickHazards(w: WorldState) {
  w.hazards = w.hazards
    .map((h) => (h.roundsLeft == null ? h : { ...h, roundsLeft: h.roundsLeft - 1 }))
    .filter((h) => h.roundsLeft == null || h.roundsLeft > 0);
  w.stimuli = w.stimuli.filter((s) => w.round - s.round < 10);
}

// ───────────────────────────── privacy ─────────────────────────────

export type PlayerWorld = {
  round: number;
  props: Pick<WorldProp, "id" | "name" | "kind" | "x" | "y" | "cells" | "cover" | "heightFt" | "state">[];
  surfaces: Pick<Surface, "id" | "name" | "kind" | "x" | "y" | "w" | "h" | "heightFt">[];
  fire: string[];
  hazards: Pick<Hazard, "id" | "kind" | "cells">[];
  /** Only what this viewer's party perceived; where it came from only when the spot is in sight. */
  stimuli: { id: string; kind: StimulusKind; text: string; round: number; at?: { x: number; y: number }; dir?: string }[];
};

/**
 * The world a player may know: props and surfaces in explored squares (live state only while in
 * sight right now), fire and hazards only in squares they see now (a stench only if they're in
 * it), stimuli only when one of their viewers perceived them — never enemy minds, hidden DCs,
 * object HP, stimulus sources they couldn't see, or the log.
 */
export function worldForPlayer(w: WorldState | undefined | null, m: BattleMap, viewers: MapToken[], seeNow: (x: number, y: number) => boolean, explored: (x: number, y: number) => boolean): PlayerWorld | undefined {
  if (!w) return undefined;
  const mine = new Set(viewers.map((v) => v.id));
  const myCells = new Set(viewers.flatMap((v) => footprint(v).map((c) => key(c.x, c.y))));
  const props = w.props
    .filter((p) => p.cells.some((c) => explored(c.x, c.y)))
    .map((p) => {
      const live = p.cells.some((c) => seeNow(c.x, c.y));
      // A lock can't be seen: locked / unlocked doors read as closed until someone tries them.
      const seen: PropState = p.state === "locked" || p.state === "unlocked" ? "closed" : p.state;
      return { id: p.id, name: p.name, kind: p.kind, x: p.x, y: p.y, cells: p.cells, cover: p.cover, heightFt: p.heightFt, state: live ? seen : p.kind === "door" ? seen : ("intact" as PropState) };
    })
    // A lit-up / broken prop out of sight shows as last-known (intact); door state follows the tiles.
    .map((p) => (p.kind === "door" && !p.cells.some((c) => seeNow(c.x, c.y)) ? { ...p, state: (terrainAt(m, p.x, p.y) === "/" ? "open" : "closed") as PropState } : p));
  const surfaces = w.surfaces.filter((s) => explored(s.x, s.y)).map((s) => ({ id: s.id, name: s.name, kind: s.kind, x: s.x, y: s.y, w: s.w, h: s.h, heightFt: s.heightFt }));
  const fire = Object.keys(w.fire).filter((k) => {
    const c = unkey(k);
    return seeNow(c.x, c.y);
  });
  const hazards = w.hazards
    .map((h) => ({ id: h.id, kind: h.kind, cells: h.kind === "stench" ? h.cells.filter((c) => myCells.has(key(c.x, c.y))) : h.cells.filter((c) => seeNow(c.x, c.y)) }))
    .filter((h) => h.cells.length);
  const anchor = viewers[0];
  const stimuli = w.stimuli
    .filter((s) => s.perceivedBy.some((id) => mine.has(id)) || (s.sourceTokenId && mine.has(s.sourceTokenId)))
    .map((s) => {
      const visible = seeNow(s.x, s.y) || (s.sourceTokenId ? mine.has(s.sourceTokenId) : false);
      return { id: s.id, kind: s.kind, text: s.text, round: s.round, ...(visible ? { at: { x: s.x, y: s.y } } : anchor ? { dir: direction(anchor, s) } : {}) };
    });
  return { round: w.round, props, surfaces, fire, hazards, stimuli };
}

/** The DM's world view (everything, same shape as a player's). */
export function worldViewForDm(w: WorldState | undefined | null): PlayerWorld | undefined {
  if (!w) return undefined;
  return {
    round: w.round,
    props: w.props.map((p) => ({ id: p.id, name: p.name, kind: p.kind, x: p.x, y: p.y, cells: p.cells, cover: p.cover, heightFt: p.heightFt, state: p.state })),
    surfaces: w.surfaces.map((s) => ({ id: s.id, name: s.name, kind: s.kind, x: s.x, y: s.y, w: s.w, h: s.h, heightFt: s.heightFt })),
    fire: Object.keys(w.fire),
    hazards: w.hazards.map((h) => ({ id: h.id, kind: h.kind, cells: h.cells })),
    stimuli: w.stimuli.map((s) => ({ id: s.id, kind: s.kind, text: s.text, round: s.round, at: { x: s.x, y: s.y } })),
  };
}
