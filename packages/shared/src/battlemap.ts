/**
 * Battle maps: a 5-ft square grid with terrain, tokens, fog of war and area templates.
 * Pure functions shared by host (authoritative validation) and client (preview / rendering).
 *
 * Terrain is one character per cell, rows top→bottom:
 *   ' ' void (outside the map)   '.' floor        '#' wall          '+' closed door   '/' open door
 *   ',' difficult (rubble, undergrowth)          '~' water (difficult)                 'T' tree (blocks)
 *   'o' obstacle (table, crate: blocks movement, not sight)            '=' road / path (floor)
 */
import { dressMap, parseScene, type MapDecor, type MapStyle, type RoomKind } from "./battlemap-dress";
import { worldForPlayer, worldViewForDm, type PlayerWorld, type WorldState } from "./world";
import { publicTimers } from "./map-timers";
import { glowGrid, gridRows, hiddenInObscurement, lightGrid, lightingFromAmbient, obscuredMask, seesToken, sightGrid, viewersFor, type LightSource, type MapLighting, type Senses } from "./vision";

export const CELL_FT = 5;

export type MapBiome = "dungeon" | "cave" | "forest" | "tavern" | "road" | "city" | "plain";
export const MAP_BIOMES: MapBiome[] = ["dungeon", "cave", "forest", "tavern", "road", "city", "plain"];
export const TERRAIN_CHARS = [" ", ".", "#", "+", "/", ",", "~", "T", "o", "=", "^"] as const;
export type TerrainChar = (typeof TERRAIN_CHARS)[number];
export const TERRAIN_LABEL: Record<TerrainChar, string> = {
  " ": "Void",
  ".": "Floor",
  "#": "Wall",
  "+": "Door (closed)",
  "/": "Door (open)",
  ",": "Difficult terrain",
  "~": "Water (difficult)",
  T: "Tree",
  o: "Obstacle",
  "=": "Road",
  "^": "Stairs",
};

export type TokenKind = "pc" | "monster" | "npc" | "object";
export type HpStatus = "healthy" | "bloodied" | "down";

export type TokenAttack = { name: string; toHit?: number | null; damage?: string | null };

export type MapToken = {
  id: string;
  name: string;
  kind: TokenKind;
  x: number;
  y: number;
  /** Squares per side: 1 Medium/Small/Tiny, 2 Large, 3 Huge, 4 Gargantuan. */
  size: number;
  characterId?: string | null;
  combatantId?: string | null;
  /** Player view only: a foe in the fight the viewer can't see right now (location known, not hidden). */
  unseen?: boolean;
  ownerUserId?: string | null;
  artUrl?: string | null;
  monsterSlug?: string | null;
  creatureType?: string | null;
  hp?: number | null;
  maxHp?: number | null;
  conditions?: string[];
  hidden?: boolean;
  /** Display label shared with the turn bar ("Goblin B"); falls back to name. */
  label?: string | null;
  speedFt?: number;
  /** Feet moved during the current turn (reset when initiative advances). */
  movedFt?: number;
  /** Extra movement from Dash this turn (reset with movedFt). */
  dashFt?: number;
  /** Bright light radius this token carries (torch 20). Used by line-of-sight fog. */
  lightFt?: number | null;
  /** Light this token carries (torch 20/20, Light cantrip...). null = none; undefined = legacy lightFt. */
  light?: LightSource | null;
  /** Darkvision / blindsight / truesight ranges (ft) from the species or monster stat block. */
  senses?: Senses;
  /** Public status (always present on player views; exact HP is DM-only). */
  status?: HpStatus;
  /** Height above the floor (roof, tree, ledge, chandelier) in feet; affects reach, range and sight. */
  elevationFt?: number;
  /** What it stands on up there ("roof", "tree"). */
  surface?: string | null;
  /** Armor Class, when known (from the sheet or monster stat block). Used by the aim hit-chance preview. */
  ac?: number | null;
  /** DM-only attack summary from the SRD stat block ("Scimitar +4, 1d6+2 Slashing"). */
  attacks?: TokenAttack[] | null;
  /** Saving throw bonuses by ability (str, dex, …), when known. */
  saveBonuses?: Partial<Record<string, number>> | null;
  /** Journal / codex entry this token is linked to (DM Build view). */
  journalEntryId?: string | null;
  /** Adventure or encounter id this token belongs to (DM Build view). */
  encounterId?: string | null;
  /** Which side this token fights on. NPCs default to the party; monsters default to the enemy. */
  side?: "ally" | "enemy";
  /** Attitude toward the party. Separate from fight side. Unset NPCs are not treated as friendly. */
  disposition?: "friendly" | "neutral" | "hostile";
  /** Allies who share a group can react when one of them is attacked. */
  group?: string | null;
};

/** Party side unless the token is marked enemy, or it is a monster. */
export function tokenFightSide(t: { kind?: string; side?: "ally" | "enemy" | null } | null | undefined): "ally" | "enemy" {
  if (t?.side === "ally" || t?.side === "enemy") return t.side;
  if (t?.kind === "pc" || t?.kind === "npc") return "ally";
  return "enemy";
}

export type TemplateShape = "sphere" | "cube" | "cone" | "line" | "cylinder" | "emanation";
export const TEMPLATE_SHAPES: TemplateShape[] = ["sphere", "cube", "cone", "line", "cylinder", "emanation"];

export type AreaTemplate = {
  id: string;
  shape: TemplateShape;
  sizeFt: number;
  /** Line width (default 5 ft). */
  widthFt?: number;
  /** Origin in grid units (cell corners are integers; a cell centre is x+0.5). */
  ox: number;
  oy: number;
  /** Direction in degrees (0 = east, 90 = south) for cone / line / cube. */
  dir?: number;
  label?: string;
  spellSlug?: string | null;
  /** Emanations radiate from a creature's space and move with it. */
  tokenId?: string | null;
  /**
   * Effect on vision: "darkness" (SRD Darkness: darkvision can't see through it, nonmagical light can't
   * illuminate it; implied by spellSlug "darkness"), or "fog" (heavily obscured: opaque fog or thick
   * smoke; implied by Fog Cloud, Stinking Cloud, Cloudkill, Sleet Storm, Incendiary Cloud).
   */
  effect?: "darkness" | "fog" | null;
  /** Character whose concentration keeps it up (cleared when that concentration ends). */
  casterId?: string | null;
  color?: string;
  byUserId?: string | null;
  createdAt?: string;
  /** A zone that forces a save when a creature is in it at the start or end of its turn, or when it enters. */
  tickWhen?: "start" | "end" | null;
  tickEnter?: boolean;
  tickSave?: string | null;
  tickDamage?: string | null;
  tickType?: string | null;
  tickHalf?: boolean;
  tickDc?: number | null;
  /** combatantId → combat round already resolved, so a creature is affected at most once per turn. */
  ticked?: Record<string, number>;
  /** Round in which a movable zone (Flaming Sphere) was already rolled. */
  movedRound?: number;
};

export type MapImage = {
  url: string;
  /** Image pixels per grid square and offset of the grid origin within the image (calibration). */
  cellPx: number;
  offsetX: number;
  offsetY: number;
  opacity?: number;
};

export type FogMode = "dm" | "los";

export type SecretDoor = { x: number; y: number; /** Wisdom (Perception) / Intelligence (Investigation) DC to notice. */ dc: number; found?: boolean };

/**
 * Note on a map. No audience (or "dm") is a DM note and never leaves in a player view.
 * "table" is a player-visible pin, optionally pointing at a journal entry or a handout.
 */
export type MapPin = {
  id: string;
  x: number;
  y: number;
  title: string;
  text?: string;
  audience?: "dm" | "table";
  refKind?: "journal" | "handout" | null;
  refId?: string | null;
};

/** Ink and labels. `dm` marks never leave the host on a player view. Separate from terrain paint. */
export type MapMark = {
  id: string;
  layer: "dm" | "table";
  kind: "free" | "line" | "rect" | "circle" | "text";
  points: { x: number; y: number }[];
  text?: string;
  color?: string;
};

export type BattleMap = {
  id: string;
  campaignId: string;
  name: string;
  biome: MapBiome;
  cols: number;
  rows: number;
  tiles: string[];
  image?: MapImage | null;
  /** Show painted terrain under an image map (off: image only + invisible walls). */
  showTerrain?: boolean;
  /**
   * revealed = explored (DM-revealed or seen at some point). visible = what the party sees right
   * now (line-of-sight mode only; computed per response, never stored).
   */
  fog: {
    enabled: boolean;
    mode: FogMode;
    revealed: string[];
    visible?: string[];
    /** Per-square sight for this viewer: 0 unseen, 1 dim, 2 bright, 3 gray (darkvision in darkness). Computed per response. */
    sight?: string[];
    /** Players' views: carried-light warmth 0–9 per square, only inside current sight. */
    glow?: string[];
    /** Players see what any party member sees (off: each player sees through their own character). */
    shared?: boolean;
  };
  /** Ambient light (DM override); else derived from style.ambient / biome (see mapLighting). */
  lighting?: MapLighting | null;
  /** Weather overlay (rain, fog, snow, nightfall). Visible to players. */
  weather?: import("./map-weather").MapWeather | null;
  encounterTables?: import("./map-encounters").EncounterTable[];
  timers?: import("./map-timers").MapTimer[];
  /** Secret doors: the tile is a door for the DM and rules, a wall to players until found. */
  secrets?: SecretDoor[];
  /** Closed doors the players cannot open. The door square stays '+' until the DM opens it. Stripped from player views. */
  doorLocks?: { x: number; y: number }[];
  /** Ink and labels, separate from terrain paint. DM-layer marks are stripped from player views. */
  marks?: MapMark[];
  /** Default light radius used by line-of-sight fog when a token carries none (ft). */
  lightFt: number;
  tokens: MapToken[];
  templates: AreaTemplate[];
  rooms?: { id: string; x: number; y: number; w: number; h: number; kind?: RoomKind }[];
  /** Painted props (furniture, trees, light sources) drawn over the terrain; cosmetic except that solid ones sit on `o` squares. */
  decor?: MapDecor[];
  /** Texture / wall / lighting look chosen by the generator (renderer falls back to biome defaults). */
  style?: MapStyle;
  seed?: number;
  activeTokenId?: string | null;
  /** Reactive world: props, surfaces, fire, hazards, stimuli and enemy minds (DM view; players get worldForPlayer). */
  world?: WorldState | null;
  /** What the viewer knows of the world (computed per response: the DM gets all, players worldForPlayer). */
  worldView?: PlayerWorld;
  /** Where the party / foes are auto-placed (from the generator; image maps use the left / right). */
  starts?: { party: { x: number; y: number }; foes: { x: number; y: number } };
  /** Notes and link pins. Missing audience or "dm" is stripped from player views; "table" is shown. */
  pins?: MapPin[];
  /** DM background override: biome default, uploaded image, solid colour, or a floor texture. */
  background?: import("./map-background").MapBackground | null;
  /** Named stages the DM can jump between (Build view). Stripped from player views. */
  stages?: import("./map-stage").MapStage[];
  activeStageId?: string | null;
  /** Music / mood the current stage asked for (host also sets the campaign mood). */
  stageMusic?: string | null;
  /** If/then triggers (Build view). Stripped from player views. */
  triggers?: import("./map-triggers").MapTrigger[];
  triggerLog?: import("./map-triggers").TriggerLogEntry[];
  version: number;
  updatedAt?: string;
};

// ───────────────────────────── basics ─────────────────────────────

export function mulberry32(a: number) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const terrainAt = (m: Pick<BattleMap, "tiles" | "cols" | "rows">, x: number, y: number): TerrainChar =>
  x < 0 || y < 0 || x >= m.cols || y >= m.rows ? " " : ((m.tiles[y]?.[x] ?? " ") as TerrainChar);

/** Can a creature stand in / move through this cell? (doors open as you pass) */
export const isPassable = (t: TerrainChar) => t === "." || t === "," || t === "~" || t === "=" || t === "/" || t === "+" || t === "^";
/** Does this cell block line of sight? */
export const blocksSight = (t: TerrainChar) => t === "#" || t === "+" || t === "T" || t === " ";
export const isDifficult = (t: TerrainChar) => t === "," || t === "~";

export function setTerrain(m: BattleMap, cells: { x: number; y: number }[], t: TerrainChar): string[] {
  const rows = m.tiles.map((r) => r.padEnd(m.cols, " ").split(""));
  for (const c of cells) if (c.x >= 0 && c.y >= 0 && c.x < m.cols && c.y < m.rows) rows[c.y][c.x] = t;
  return rows.map((r) => r.join(""));
}

export function hpStatus(hp?: number | null, maxHp?: number | null): HpStatus {
  if (hp == null || !maxHp) return "healthy";
  if (hp <= 0) return "down";
  return hp <= maxHp / 2 ? "bloodied" : "healthy";
}

export function sizeSquares(size?: string | null): number {
  const s = String(size ?? "").toLowerCase();
  return s.startsWith("garg") ? 4 : s.startsWith("huge") ? 3 : s.startsWith("large") ? 2 : 1;
}

export function footprint(t: Pick<MapToken, "x" | "y" | "size">, at?: { x: number; y: number }) {
  const out: { x: number; y: number }[] = [];
  const x0 = at?.x ?? t.x;
  const y0 = at?.y ?? t.y;
  for (let dy = 0; dy < (t.size || 1); dy++) for (let dx = 0; dx < (t.size || 1); dx++) out.push({ x: x0 + dx, y: y0 + dy });
  return out;
}

/** 5e grid distance (each square, diagonals included, is 5 ft). */
export function gridDistanceFt(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.max(Math.abs(Math.round(a.x) - Math.round(b.x)), Math.abs(Math.round(a.y) - Math.round(b.y))) * CELL_FT;
}

// ───────────────────────────── fog ─────────────────────────────

export const emptyFog = (cols: number, rows: number, value = "0") => Array.from({ length: rows }, () => value.repeat(cols));
export const isRevealed = (m: BattleMap, x: number, y: number) => !m.fog.enabled || m.fog.revealed[y]?.[x] === "1";

export function revealCells(m: BattleMap, cells: { x: number; y: number }[], value: "0" | "1" = "1"): string[] {
  const rows = m.fog.revealed.map((r) => r.padEnd(m.cols, "0").split(""));
  while (rows.length < m.rows) rows.push("0".repeat(m.cols).split(""));
  for (const c of cells) if (c.x >= 0 && c.y >= 0 && c.x < m.cols && c.y < m.rows) rows[c.y][c.x] = value;
  return rows.map((r) => r.join(""));
}

export function cellsInRect(x0: number, y0: number, x1: number, y1: number) {
  const out: { x: number; y: number }[] = [];
  for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) out.push({ x, y });
  return out;
}

export function cellsInRadius(m: Pick<BattleMap, "cols" | "rows">, cx: number, cy: number, radiusFt: number) {
  const r = radiusFt / CELL_FT;
  const out: { x: number; y: number }[] = [];
  for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r); y++)
    for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r); x++) {
      if (x < 0 || y < 0 || x >= m.cols || y >= m.rows) continue;
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r + 0.01) out.push({ x, y });
    }
  return out;
}

/** Is the centre of cell b visible from the centre of cell a? Walls, closed doors and trees block. */
export function hasLineOfSight(m: BattleMap, ax: number, ay: number, bx: number, by: number) {
  const x0 = ax + 0.5,
    y0 = ay + 0.5,
    x1 = bx + 0.5,
    y1 = by + 0.5;
  const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 3);
  for (let i = 1; i < steps; i++) {
    const x = Math.floor(x0 + ((x1 - x0) * i) / steps);
    const y = Math.floor(y0 + ((y1 - y0) * i) / steps);
    if ((x === ax && y === ay) || (x === bx && y === by)) continue;
    if (blocksSight(terrainAt(m, x, y))) return false;
  }
  return true;
}

/** Open to the sky: walls are one-storey buildings, so someone on a roof or in a tree sees over them. */
export const isOutdoors = (m: Pick<BattleMap, "biome">) => m.biome === "forest" || m.biome === "road" || m.biome === "city" || m.biome === "plain";

/** Height (ft) of what stands in a square, for sight from (or to) somewhere high. Indoors walls reach the ceiling. */
export function obstacleHeightFt(m: Pick<BattleMap, "tiles" | "cols" | "rows" | "biome">, x: number, y: number): number {
  const t = terrainAt(m, x, y);
  if (!blocksSight(t)) return 0;
  if (t === " " || !isOutdoors(m)) return Infinity;
  return t === "T" ? 25 : 12;
}

/**
 * Line of sight between two points that may be off the ground (z = elevation in ft). Eyes sit
 * ~5 ft above the feet; a blocking square only blocks where the sight line passes below its top.
 * With both on the ground this is exactly hasLineOfSight.
 */
export function hasLineOfSight3d(m: BattleMap, a: { x: number; y: number; z?: number }, b: { x: number; y: number; z?: number }) {
  const za = a.z ?? 0,
    zb = b.z ?? 0;
  if (!za && !zb) return hasLineOfSight(m, a.x, a.y, b.x, b.y);
  const x0 = a.x + 0.5,
    y0 = a.y + 0.5,
    x1 = b.x + 0.5,
    y1 = b.y + 0.5;
  const ea = za + 5,
    eb = zb + 3;
  const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 3);
  for (let i = 1; i < steps; i++) {
    const x = Math.floor(x0 + ((x1 - x0) * i) / steps);
    const y = Math.floor(y0 + ((y1 - y0) * i) / steps);
    if ((x === a.x && y === a.y) || (x === b.x && y === b.y)) continue;
    const h = obstacleHeightFt(m, x, y);
    if (h && ea + ((eb - ea) * i) / steps <= h) return false;
  }
  return true;
}

/** Distance with height (5-ft grid, the higher of ground distance and height difference — reach and range use this). */
export function distance3dFt(a: { x: number; y: number; z?: number | null }, b: { x: number; y: number; z?: number | null }) {
  return Math.max(gridDistanceFt(a, b), Math.round(Math.abs((a.z ?? 0) - (b.z ?? 0)) / CELL_FT) * CELL_FT);
}

/**
 * Cells seen by a viewer at (x,y) within radius. Blocking cells (walls) that are adjacent to a
 * visible cell are included so you see the wall you are looking at.
 */
export function visibleCells(m: BattleMap, x: number, y: number, radiusFt: number) {
  const out: { x: number; y: number }[] = [];
  for (const c of cellsInRadius(m, x + 0.5, y + 0.5, radiusFt)) {
    if (hasLineOfSight(m, x, y, c.x, c.y)) out.push(c);
  }
  return out;
}

function sightCells(m: BattleMap, viewers: MapToken[]) {
  const g = sightGrid(m, viewers, lightGrid(m));
  const cells: { x: number; y: number }[] = [];
  for (let i = 0; i < g.length; i++) if (g[i]) cells.push({ x: i % m.cols, y: Math.floor(i / m.cols) });
  return cells;
}
const partySight = (m: BattleMap) => sightCells(m, m.tokens.filter((t) => t.kind === "pc"));

/** Line-of-sight reveal from every PC token (adds to what has been explored). */
export function revealFromParty(m: BattleMap): string[] {
  if (!m.fog.enabled || m.fog.mode !== "los") return m.fog.revealed;
  return revealCells(m, partySight(m));
}

/** Cells the party can see right now (line-of-sight fog), as fog rows of "0"/"1". */
export function currentlyVisible(m: BattleMap): string[] | undefined {
  if (!m.fog.enabled || m.fog.mode !== "los") return undefined;
  return revealCells({ ...m, fog: { ...m.fog, revealed: emptyFog(m.cols, m.rows) } }, partySight(m));
}

/** Can players see this cell now? (explored-but-out-of-sight cells are remembered terrain only) */
export function isVisibleNow(m: BattleMap, x: number, y: number) {
  if (!m.fog.enabled) return true;
  if (m.fog.revealed[y]?.[x] !== "1") return false;
  return m.fog.mode !== "los" || !m.fog.visible || m.fog.visible[y]?.[x] === "1";
}

// ───────────────────────────── templates ─────────────────────────────

const CONE_HALF = Math.atan(0.5); // a 5e cone is as wide as it is long at every point

/** Cells covered by an area of effect (a cell counts when its centre is inside the area). */
export function templateCells(m: Pick<BattleMap, "cols" | "rows"> & { tokens?: MapToken[] }, t: AreaTemplate) {
  const L = t.sizeFt / CELL_FT;
  if (t.shape === "emanation") {
    // Extends sizeFt in every direction from the creature's space (5-ft diagonals), not its own space.
    const anchor = t.tokenId ? m.tokens?.find((k) => k.id === t.tokenId) : null;
    const x0 = anchor ? anchor.x : Math.floor(t.ox);
    const y0 = anchor ? anchor.y : Math.floor(t.oy);
    const n = anchor?.size || 1;
    const out: { x: number; y: number }[] = [];
    for (let y = Math.max(0, y0 - L); y <= Math.min(m.rows - 1, y0 + n - 1 + L); y++)
      for (let x = Math.max(0, x0 - L); x <= Math.min(m.cols - 1, x0 + n - 1 + L); x++) {
        const d = Math.max(x0 - x, 0, x - (x0 + n - 1), y0 - y, y - (y0 + n - 1));
        if (d >= 1 && d <= L) out.push({ x, y });
      }
    return out;
  }
  const W = (t.widthFt ?? 5) / CELL_FT;
  const a = ((t.dir ?? 0) * Math.PI) / 180;
  const ux = Math.cos(a),
    uy = Math.sin(a);
  const out: { x: number; y: number }[] = [];
  for (let y = 0; y < m.rows; y++)
    for (let x = 0; x < m.cols; x++) {
      const px = x + 0.5 - t.ox,
        py = y + 0.5 - t.oy;
      const along = px * ux + py * uy;
      const perp = -px * uy + py * ux;
      let inside = false;
      switch (t.shape) {
        case "sphere":
        case "cylinder":
          inside = Math.hypot(px, py) <= L + 1e-6;
          break;
        case "cube": {
          // Origin on the middle of one face; the cube extends along dir.
          inside = along >= -1e-6 && along <= L + 1e-6 && Math.abs(perp) <= L / 2 + 1e-6;
          break;
        }
        case "cone": {
          const d = Math.hypot(px, py);
          inside = d > 1e-6 && d <= L + 1e-6 && Math.abs(Math.atan2(perp, along)) <= CONE_HALF + 1e-6;
          break;
        }
        case "line":
          inside = along >= -1e-6 && along <= L + 1e-6 && Math.abs(perp) <= W / 2 + 1e-6;
          break;
      }
      if (inside) out.push({ x, y });
    }
  return out;
}

export function tokensInTemplate(m: BattleMap, t: AreaTemplate): MapToken[] {
  const set = new Set(templateCells(m, t).map((c) => `${c.x},${c.y}`));
  return m.tokens.filter((tok) => footprint(tok).some((c) => set.has(`${c.x},${c.y}`)));
}

/** Area of effect from SRD spell data (structured field first, then the spell text). */
export function spellArea(spell: { data?: any; textMarkdown?: string } | null | undefined): { shape: TemplateShape; sizeFt: number; widthFt?: number; inferred?: boolean } | null {
  if (!spell) return null;
  const aoe = spell.data?.areaOfEffect;
  const text = String(spell.textMarkdown ?? "").replace(/(\d)foot\b/gi, "$1-foot");
  if (aoe?.type && aoe?.size) {
    const shape = String(aoe.type).toLowerCase() as TemplateShape;
    if (TEMPLATE_SHAPES.includes(shape)) {
      const w = shape === "line" ? text.match(/(\d+)\s*feet wide|(\d+)-foot-wide|(\d+) feet wide/i) : null;
      return { shape, sizeFt: Number(aoe.size), ...(w ? { widthFt: Number(w[1] ?? w[2] ?? w[3]) } : {}) };
    }
  }
  const line = text.match(/(\d+)\s*feet long and (\d+)\s*feet wide|(\d+)-foot[- ]long,? (\d+)-foot[- ]wide/i);
  if (line) return { shape: "line", sizeFt: Number(line[1] ?? line[3]), widthFt: Number(line[2] ?? line[4]) };
  const wall = text.match(/up to (\d+) feet long(?:,\s*(\d+) feet high)?, and (\d+) (?:feet|foot) thick/i);
  if (wall) return { shape: "line", sizeFt: Number(wall[1]), widthFt: Number(wall[3]), inferred: true };
  const wall2 = text.match(/make the wall up to (\d+) feet long/i);
  if (wall2) return { shape: "line", sizeFt: Number(wall2[1]), widthFt: 5, inferred: true };
  const diameter = text.match(/(\d+)-foot-diameter[- ](sphere|cylinder)/i);
  if (diameter) return { shape: diameter[2].toLowerCase() as TemplateShape, sizeFt: Number(diameter[1]) };
  // "5-foot-radius, 40-foot-high Cylinder" / "15-foot Cube" / "10-foot Emanation"
  const shaped = text.match(/(\d+)-foot(?:-radius)?(?:,\s*\d+-foot(?:-high)?)?[- ](sphere|cone|cube|line|cylinder|emanation)/i);
  if (shaped) return { shape: shaped[2].toLowerCase() as TemplateShape, sizeFt: Number(shaped[1]) };
  const square = text.match(/(\d+)-foot squares?\b/i);
  if (square) return { shape: "cube", sizeFt: Number(square[1]) };
  const r = text.match(/(\d+)-foot[- ]radius/i);
  if (r) return { shape: "sphere", sizeFt: Number(r[1]) };
  const radiusOf = text.match(/radius (?:of |up to )?(\d+) feet/i);
  if (radiusOf) return { shape: "sphere", sizeFt: Number(radiusOf[1]), inferred: true };
  const cubeUpTo = text.match(/\bCube\b[^.]*?(?:as large as |up to )?(\d+) feet/i);
  if (cubeUpTo) return { shape: "cube", sizeFt: Number(cubeUpTo[1]), inferred: true };
  const globe = text.match(/globe with a radius of up to (\d+) feet/i);
  if (globe) return { shape: "sphere", sizeFt: Number(globe[1]), inferred: true };
  return null;
}

// ───────────────────────────── movement ─────────────────────────────

export type MoveCheck = { ok: boolean; costFt: number; path: { x: number; y: number }[]; error?: string };

/** Spells whose area is difficult terrain (SRD). Spike Growth also hurts to cross. */
export const DIFFICULT_SPELLS = new Set(["grease", "web", "spike-growth", "entangle", "plant-growth", "sleet-storm", "evards-black-tentacles", "black-tentacles", "wall-of-thorns", "earth-tremor"]);
const HURTFUL_SPELLS = new Set(["spike-growth", "wall-of-thorns", "cloudkill", "incendiary-cloud", "stinking-cloud", "wall-of-fire", "moonbeam", "spirit-guardians", "evards-black-tentacles", "black-tentacles"]);

/**
 * What moving through each square costs beyond the terrain: difficult (1) where a hazard or spell
 * makes it so (grease, rubble, shallow water, Web, Spike Growth, Entangle…; SRD difficult terrain:
 * every foot costs an extra foot, and it doesn't stack), and danger (1) where entering hurts or
 * risks a fall (fire, grease, Spike Growth, a damaging cloud). Pathing pays for difficult squares
 * and steers around danger when a safe way costs the same or a little more.
 * Reads the DM's world, or the player's view of it (hazards they have seen).
 */
export function moveField(m: Pick<BattleMap, "cols" | "rows" | "templates" | "tokens"> & { world?: BattleMap["world"]; worldView?: BattleMap["worldView"] }): { difficult: Uint8Array; danger: Uint8Array } | null {
  const hazards = m.world?.hazards ?? m.worldView?.hazards ?? [];
  const fire = m.world ? Object.keys(m.world.fire ?? {}) : (m.worldView?.fire ?? []);
  const ts = (m.templates ?? []).filter((t) => t.spellSlug && (DIFFICULT_SPELLS.has(t.spellSlug) || HURTFUL_SPELLS.has(t.spellSlug)));
  if (!hazards.length && !fire.length && !ts.length) return null;
  const difficult = new Uint8Array(m.cols * m.rows);
  const danger = new Uint8Array(m.cols * m.rows);
  const mark = (g: Uint8Array, x: number, y: number) => x >= 0 && y >= 0 && x < m.cols && y < m.rows && (g[y * m.cols + x] = 1);
  for (const h of hazards) {
    const hard = h.kind === "grease" || h.kind === "difficult" || h.kind === "water";
    const hurts = h.kind === "grease" || h.kind === "fire";
    for (const c of h.cells) {
      if (hard) mark(difficult, c.x, c.y);
      if (hurts) mark(danger, c.x, c.y);
    }
  }
  for (const k of fire) {
    const [x, y] = k.split(",").map(Number);
    mark(danger, x, y);
  }
  for (const t of ts)
    for (const c of templateCells(m, t)) {
      if (DIFFICULT_SPELLS.has(t.spellSlug!)) mark(difficult, c.x, c.y);
      if (HURTFUL_SPELLS.has(t.spellSlug!)) mark(danger, c.x, c.y);
    }
  return { difficult, danger };
}

/** Feet to enter a square (any part of the footprint difficult: 10, else 5). */
export function enterCostFt(m: Pick<BattleMap, "tiles" | "cols" | "rows">, field: ReturnType<typeof moveField>, cells: { x: number; y: number }[]): number {
  return cells.some((c) => isDifficult(terrainAt(m, c.x, c.y)) || Boolean(field?.difficult[c.y * m.cols + c.x])) ? 10 : 5;
}

/**
 * Cheapest path for a token to (tx,ty): 5 ft per square (diagonals too), difficult terrain
 * (terrain, grease, rubble, Web, Spike Growth…; see moveField) costs double, walls / trees /
 * obstacles block, enemies block passing, nobody may end on an occupied square, and it steers
 * around squares that hurt when that costs little. Dijkstra over the grid.
 */
export function findPath(m: BattleMap, token: MapToken, tx: number, ty: number, maxFt = Infinity): MoveCheck {
  const size = token.size || 1;
  const enemyOf = (o: MapToken) => (token.kind === "pc" || token.kind === "npc" ? o.kind === "monster" : o.kind === "pc" || o.kind === "npc");
  const occ = new Map<string, MapToken>();
  // Hidden objects (traps, DM-only props) never block: you can walk onto a pit trap you can't see.
  for (const o of m.tokens) if (o.id !== token.id && !(o.kind === "object" && o.hidden) && (o.status ?? hpStatus(o.hp, o.maxHp)) !== "down") for (const c of footprint(o)) occ.set(`${c.x},${c.y}`, o);
  const standable = (x: number, y: number, final: boolean) =>
    footprint({ x, y, size }).every((c) => {
      if (!isPassable(terrainAt(m, c.x, c.y))) return false;
      const o = occ.get(`${c.x},${c.y}`);
      if (!o) return true;
      if (final) return false;
      return !enemyOf(o) || size >= o.size + 2 || o.size >= size + 2; // 5e: you can move through a creature 2+ sizes different
    });
  const field = moveField(m);
  const cost = (x: number, y: number) => enterCostFt(m, field, footprint({ x, y, size }));
  // Search weight: real feet, plus a small toll for squares that hurt (fire, grease, Spike Growth) so
  // the route goes around them when a safe way costs no more than 10 ft extra. Feet are reported exactly.
  const toll = (x: number, y: number) => (field && footprint({ x, y, size }).some((c) => field.danger[c.y * m.cols + c.x]) ? 10.5 : 0);
  if (tx === token.x && ty === token.y) return { ok: true, costFt: 0, path: [{ x: tx, y: ty }] };
  if (!standable(tx, ty, true)) return { ok: false, costFt: 0, path: [], error: "That square is blocked or occupied" };
  const key = (x: number, y: number) => y * m.cols + x;
  const dist = new Map<number, number>([[key(token.x, token.y), 0]]);
  const prev = new Map<number, number>();
  const open: [number, number, number][] = [[0, token.x, token.y]];
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
    const [d, x, y] = open.splice(bi, 1)[0];
    if (d > (dist.get(key(x, y)) ?? Infinity)) continue;
    if (x === tx && y === ty) break;
    // Explore a little past the budget so "too far" gets a real cost (and a helpful message).
    if (Number.isFinite(maxFt) && d >= maxFt * 2 + 30) continue;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx,
          ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= m.cols || ny >= m.rows) continue;
        if (!standable(nx, ny, nx === tx && ny === ty)) continue;
        // No squeezing diagonally between two blocking cells.
        if (dx && dy && !isPassable(terrainAt(m, x + dx, y)) && !isPassable(terrainAt(m, x, y + dy))) continue;
        const nd = d + cost(nx, ny) + toll(nx, ny);
        if (nd < (dist.get(key(nx, ny)) ?? Infinity)) {
          dist.set(key(nx, ny), nd);
          prev.set(key(nx, ny), key(x, y));
          open.push([nd, nx, ny]);
        }
      }
  }
  if (dist.get(key(tx, ty)) == null) return { ok: false, costFt: 0, path: [], error: "No path to that square" };
  const path: { x: number; y: number }[] = [];
  let k: number | undefined = key(tx, ty);
  while (k != null) {
    path.unshift({ x: k % m.cols, y: Math.floor(k / m.cols) });
    k = prev.get(k);
  }
  const total = path.slice(1).reduce((n, c) => n + cost(c.x, c.y), 0);
  if (total > maxFt) return { ok: false, costFt: total, path, error: `Needs ${total} ft — only ${maxFt} ft of movement left` };
  return { ok: true, costFt: total, path };
}

/** Nearest free standable cell to (x,y) for a token of this size (spiral search). */
export function nearestFreeCell(m: BattleMap, x: number, y: number, size = 1, taken: Set<string> = new Set()) {
  const occ = new Set(taken);
  for (const o of m.tokens) for (const c of footprint(o)) occ.add(`${c.x},${c.y}`);
  for (let r = 0; r < Math.max(m.cols, m.rows); r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const cx = x + dx,
          cy = y + dy;
        const ok = footprint({ x: cx, y: cy, size }).every((c) => isPassable(terrainAt(m, c.x, c.y)) && terrainAt(m, c.x, c.y) !== "+" && !occ.has(`${c.x},${c.y}`));
        if (ok) return { x: cx, y: cy };
      }
  return null;
}

// ───────────────────────────── player view ─────────────────────────────

/** Terrain as players know it: secret doors nobody has found are wall. */
export function playerTiles(m: Pick<BattleMap, "tiles" | "secrets">): string[] {
  const hidden = (m.secrets ?? []).filter((s) => !s.found);
  if (!hidden.length) return m.tiles;
  const rows = m.tiles.map((r) => r.split(""));
  for (const s of hidden) if (rows[s.y]?.[s.x] !== undefined) rows[s.y][s.x] = "#";
  return rows.map((r) => r.join(""));
}

export type Viewer = { userId?: string | null };

/**
 * What a player may see. Fog: unexplored terrain is blanked; props, rooms and secrets that were
 * never seen are dropped; tokens show only while the viewer sees them now (their own character's
 * eyes, or the whole party's with shared vision). No viewer = the shared table screen: the party
 * union. Exact HP is replaced by a public status. The DM gets everything (plus status).
 */
export function viewForPlayer(m0: BattleMap, viewer?: Viewer): BattleMap {
  const fogOn = m0.fog.enabled;
  const losFog = fogOn && m0.fog.mode === "los";
  let m: BattleMap = m0;
  if (losFog) {
    const light = lightGrid(m0);
    const sight = sightGrid(m0, viewersFor(m0, viewer?.userId, m0.fog.shared), light);
    // Carried-light warmth only where this viewer sees right now: a torch behind a corner lights
    // the squares you can see, but never shows (or sends) where its unseen holder stands.
    const warm = glowGrid(m0).map((v, i) => (sight[i] ? v : 0));
    const glow = warm.some((v) => v > 0) ? gridRows(m0, warm) : undefined;
    m = { ...m0, fog: { ...m0.fog, visible: gridRows(m0, sight, (v) => (v ? "1" : "0")), sight: gridRows(m0, sight), glow } };
  } else m = { ...m0, fog: { ...m0.fog, visible: undefined, sight: undefined, glow: undefined } };
  const known = playerTiles(m);
  const explored = (x: number, y: number) => !fogOn || m.fog.revealed[y]?.[x] === "1";
  const tiles = fogOn ? known.map((row, y) => row.split("").map((ch, x) => (explored(x, y) ? ch : " ")).join("")) : known;
  // Someone up high is seen (or not) along a 3D sight line, not by the square under them.
  const eyes = losFog ? viewersFor(m0, viewer?.userId, m0.fog.shared) : [];
  const light3d = losFog && m0.tokens.some((t) => t.kind !== "pc" && (t.elevationFt ?? 0) > 0) ? lightGrid(m0) : null;
  const fogMask = losFog ? obscuredMask(m0) : null;
  const inSight = (t: MapToken) =>
    (light3d && (t.elevationFt ?? 0) > 0 ? seesToken(m0, eyes, t, light3d) : footprint(t).some((c) => isVisibleNow(m, c.x, c.y))) &&
    // Inside a smoke bank or fog cloud a creature can't be seen (its square may be: the face of the cloud).
    !(fogMask && hiddenInObscurement(m0, eyes, t, fogMask));
  // In a fight, a foe that isn't hidden has a known location even out of sight (SRD "Unseen Attackers and
  // Targets": you attack it with disadvantage). Playtest: the first player in initiative couldn't see the rat at all.
  const seenNow = new Map<string, boolean>();
  const shown = (t: MapToken) => {
    if (t.kind === "pc") return footprint(t).some((c) => explored(c.x, c.y));
    const v = inSight(t);
    seenNow.set(t.id, v);
    return v || Boolean(t.combatantId);
  };
  const tokens = m.tokens
    // Your own party is always on the map; anything else only while it is in sight right now (or fighting).
    .filter((t) => !t.hidden && (!fogOn || shown(t)))
    .map((t) => {
      const status = hpStatus(t.hp, t.maxHp);
      const pub: MapToken = { ...t, status };
      if (fogOn && t.kind !== "pc" && seenNow.get(t.id) === false) pub.unseen = true;
      if (t.kind !== "pc") {
        delete pub.hp;
        delete pub.maxHp;
        delete pub.monsterSlug;
        delete pub.senses;
        delete pub.attacks;
        // Its light shows as lit squares (fog.glow), not as a property of the creature.
        if (losFog) {
          delete pub.light;
          delete pub.lightFt;
        }
      }
      return pub;
    });
  const decor = fogOn && m.decor ? m.decor.filter((d) => explored(Math.floor(d.x), Math.floor(d.y))) : m.decor;
  const seeNow = (x: number, y: number) => !fogOn || (losFog ? m.fog.visible?.[y]?.[x] === "1" : explored(x, y));
  const worldView = worldForPlayer(m0.world, m0, viewersFor(m0, viewer?.userId, m0.fog.shared || !fogOn), seeNow, explored);
  const tokensPub = tokens.map((tok) => {
    const pub: MapToken = { ...tok };
    delete pub.journalEntryId;
    delete pub.encounterId;
    return pub;
  });
  const tableMarks = (m0.marks ?? []).filter((k) => k.layer === "table");
  const tablePins = (m0.pins ?? []).filter((p) => p.audience === "table");
  const out: BattleMap = { ...m, tiles, tokens: tokensPub, decor, rooms: undefined, seed: undefined, starts: undefined, secrets: undefined, world: undefined, worldView, pins: tablePins.length ? tablePins : undefined, marks: tableMarks.length ? tableMarks : undefined, doorLocks: undefined, stages: undefined, activeStageId: undefined, stageMusic: undefined, triggers: undefined, triggerLog: undefined, encounterTables: undefined, timers: publicTimers(m.timers) };
  return out;
}

/** Attach the party's current sight (line-of-sight fog) to a map view. */
export function withVision(m: BattleMap): BattleMap {
  if (!m.fog.enabled || m.fog.mode !== "los") return m.fog.visible || m.fog.sight ? { ...m, fog: { ...m.fog, visible: undefined, sight: undefined } } : m;
  const g = sightGrid(m, m.tokens.filter((t) => t.kind === "pc"), lightGrid(m));
  return { ...m, fog: { ...m.fog, visible: gridRows(m, g, (v) => (v ? "1" : "0")), sight: gridRows(m, g) } };
}

export const withStatus = (m: BattleMap): BattleMap => {
  const v = withVision(m);
  return { ...v, worldView: worldViewForDm(m.world), tokens: v.tokens.map((t) => ({ ...t, status: hpStatus(t.hp, t.maxHp) })) };
};

/** Searching: secret doors within 15 ft of the searcher whose DC the check total meets are found. */
export function findSecrets(m: BattleMap, searcher: Pick<MapToken, "x" | "y" | "size"> | null, total: number | null, rangeFt = 15): SecretDoor[] {
  return (m.secrets ?? []).filter((s) => {
    if (s.found) return false;
    if (total != null && total < s.dc) return false;
    if (!searcher) return true;
    return footprint(searcher).some((c) => gridDistanceFt(c, s) <= rangeFt);
  });
}

export function revealSecrets(m: BattleMap, found: SecretDoor[]): BattleMap {
  if (!found.length) return m;
  const key = new Set(found.map((s) => `${s.x},${s.y}`));
  return { ...m, secrets: (m.secrets ?? []).map((s) => (key.has(`${s.x},${s.y}`) ? { ...s, found: true } : s)) };
}

// ───────────────────────────── generators ─────────────────────────────

export type GenOptions = {
  biome: MapBiome;
  seed?: number;
  cols?: number;
  rows?: number;
  name?: string;
  /** Narrated scene ("a candle-lit crypt under the chapel, bones everywhere") → room kinds, props, ground, light. */
  scene?: string;
  /** Dungeons get a hidden vault behind a secret door unless this is false. */
  secrets?: boolean;
  /** Fixed ambient light (pre-built adventure maps); default: from the scene's ambient. */
  lighting?: MapLighting | null;
};
export type GenResult = Pick<BattleMap, "biome" | "cols" | "rows" | "tiles" | "rooms" | "seed" | "name" | "lightFt" | "decor" | "style" | "lighting" | "secrets"> & {
  starts: NonNullable<BattleMap["starts"]>;
};

const grid = (cols: number, rows: number, ch: string) => Array.from({ length: rows }, () => Array.from({ length: cols }, () => ch));
const inB = (g: string[][], x: number, y: number) => y >= 0 && y < g.length && x >= 0 && x < g[0].length;

function carveRect(g: string[][], x: number, y: number, w: number, h: number, ch = ".") {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (inB(g, i, j)) g[j][i] = ch;
}

/** Outline floor with walls; everything else stays void. */
function wallUp(g: string[][]) {
  for (let y = 0; y < g.length; y++)
    for (let x = 0; x < g[0].length; x++) {
      if (g[y][x] !== " ") continue;
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1 && !near; dx++) if (inB(g, x + dx, y + dy) && ".,~+/=o".includes(g[y + dy][x + dx])) near = true;
      if (near) g[y][x] = "#";
    }
}

function largestRegion(g: string[][], passable: (c: string) => boolean) {
  const rows = g.length,
    cols = g[0].length;
  const seen = new Uint8Array(rows * cols);
  let best: number[] = [];
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      if (seen[y * cols + x] || !passable(g[y][x])) continue;
      const comp: number[] = [];
      const q = [y * cols + x];
      seen[y * cols + x] = 1;
      while (q.length) {
        const k = q.pop()!;
        comp.push(k);
        const cx = k % cols,
          cy = Math.floor(k / cols);
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nx = cx + dx,
            ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const nk = ny * cols + nx;
          if (!seen[nk] && passable(g[ny][nx])) {
            seen[nk] = 1;
            q.push(nk);
          }
        }
      }
      if (comp.length > best.length) best = comp;
    }
  return new Set(best);
}

function genDungeon(rng: () => number, cols: number, rows: number) {
  const g = grid(cols, rows, " ");
  const rooms: { id: string; x: number; y: number; w: number; h: number }[] = [];
  for (let tries = 0; tries < 200 && rooms.length < Math.max(4, Math.round((cols * rows) / 90)); tries++) {
    const w = 4 + Math.floor(rng() * 5),
      h = 3 + Math.floor(rng() * 4);
    const x = 1 + Math.floor(rng() * (cols - w - 2)),
      y = 1 + Math.floor(rng() * (rows - h - 2));
    if (rooms.some((r) => x < r.x + r.w + 2 && x + w + 2 > r.x && y < r.y + r.h + 2 && y + h + 2 > r.y)) continue;
    rooms.push({ id: `room-${rooms.length + 1}`, x, y, w, h });
  }
  rooms.sort((a, b) => a.x - b.x);
  rooms.forEach((r, i) => (r.id = `room-${i + 1}`));
  for (const r of rooms) carveRect(g, r.x, r.y, r.w, r.h);
  const corridor = (ax: number, ay: number, bx: number, by: number) => {
    const horizFirst = rng() < 0.5;
    const path: [number, number][] = [];
    let x = ax,
      y = ay;
    const stepX = () => {
      while (x !== bx) {
        x += Math.sign(bx - x);
        path.push([x, y]);
      }
    };
    const stepY = () => {
      while (y !== by) {
        y += Math.sign(by - y);
        path.push([x, y]);
      }
    };
    if (horizFirst) (stepX(), stepY());
    else (stepY(), stepX());
    for (const [px, py] of path) if (g[py][px] === " ") g[py][px] = "c";
  };
  const centre = (r: (typeof rooms)[number]) => [r.x + Math.floor(r.w / 2), r.y + Math.floor(r.h / 2)] as const;
  for (let i = 0; i < rooms.length - 1; i++) corridor(...centre(rooms[i]), ...centre(rooms[i + 1]));
  if (rooms.length > 3) corridor(...centre(rooms[0]), ...centre(rooms[2]));
  // Doors where a corridor enters a room.
  for (let y = 1; y < rows - 1; y++)
    for (let x = 1; x < cols - 1; x++) {
      if (g[y][x] !== "c") continue;
      const roomN = [g[y - 1][x], g[y + 1][x], g[y][x - 1], g[y][x + 1]].filter((c) => c === ".").length;
      const lineH = g[y][x - 1] !== " " && g[y][x + 1] !== " " && g[y - 1][x] === " " && g[y + 1][x] === " ";
      const lineV = g[y - 1][x] !== " " && g[y + 1][x] !== " " && g[y][x - 1] === " " && g[y][x + 1] === " ";
      if (roomN === 1 && (lineH || lineV) && rng() < 0.55) g[y][x] = "+";
    }
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (g[y][x] === "c") g[y][x] = ".";
  // Rubble (furniture and pillars come from the set dressing pass).
  for (const r of rooms) {
    if (rng() < 0.6) {
      const n = 2 + Math.floor(rng() * 4);
      const cx = r.x + Math.floor(rng() * r.w),
        cy = r.y + Math.floor(rng() * r.h);
      for (let i = 0; i < n; i++) {
        const x = cx + Math.floor(rng() * 3) - 1,
          y = cy + Math.floor(rng() * 3) - 1;
        if (inB(g, x, y) && g[y][x] === ".") g[y][x] = ",";
      }
    }
  }
  wallUp(g);
  const first = rooms[0],
    last = rooms[rooms.length - 1];
  return { g, rooms, starts: { party: { x: centre(first)[0], y: centre(first)[1] }, foes: { x: centre(last)[0], y: centre(last)[1] } } };
}

function genCave(rng: () => number, cols: number, rows: number) {
  let g = grid(cols, rows, "#");
  for (let y = 1; y < rows - 1; y++) for (let x = 1; x < cols - 1; x++) g[y][x] = rng() < 0.43 ? "#" : ".";
  for (let it = 0; it < 5; it++) {
    const n = grid(cols, rows, "#");
    for (let y = 1; y < rows - 1; y++)
      for (let x = 1; x < cols - 1; x++) {
        let walls = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (g[y + dy][x + dx] === "#") walls++;
        n[y][x] = walls >= 5 ? "#" : ".";
      }
    g = n;
  }
  const keep = largestRegion(g, (c) => c === ".");
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (g[y][x] === "." && !keep.has(y * cols + x)) g[y][x] = "#";
  // Pools and rubble.
  for (let k = 0; k < 2; k++) {
    const cx = 2 + Math.floor(rng() * (cols - 4)),
      cy = 2 + Math.floor(rng() * (rows - 4));
    const r = 1.2 + rng() * 1.8;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (g[y][x] === "." && Math.hypot(x - cx, y - cy) <= r) g[y][x] = k === 0 ? "~" : ",";
  }
  // Rock far from any floor becomes void so it renders as solid darkness.
  const out = g.map((row) => [...row]);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      if (g[y][x] !== "#") continue;
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2 && !near; dx++) if (inB(g, x + dx, y + dy) && g[y + dy][x + dx] !== "#") near = true;
      if (!near) out[y][x] = " ";
    }
  const floors = [...keep].map((k) => ({ x: k % cols, y: Math.floor(k / cols) }));
  floors.sort((a, b) => a.x - b.x);
  const party = floors[Math.floor(floors.length * 0.08)] ?? { x: 2, y: 2 };
  const foes = floors[Math.floor(floors.length * 0.92)] ?? { x: cols - 3, y: rows - 3 };
  return { g: out, rooms: [], starts: { party, foes } };
}

function genForest(rng: () => number, cols: number, rows: number, road: boolean) {
  const g = grid(cols, rows, ".");
  let roadRows: number[] = [];
  if (road) {
    const base = rows / 2 + (rng() - 0.5) * 2;
    const amp = 2 + rng() * 2,
      freq = 0.12 + rng() * 0.12,
      ph = rng() * 6;
    roadRows = Array.from({ length: cols }, (_, x) => Math.round(base + Math.sin(x * freq + ph) * amp));
    for (let x = 0; x < cols; x++) for (let dy = -1; dy <= 1; dy++) if (inB(g, x, roadRows[x] + dy)) g[roadRows[x] + dy][x] = "=";
  } else {
    // A clearing in the middle and a little stream.
    if (rng() < 0.7) {
      const sx = Math.floor(cols * (0.3 + rng() * 0.4));
      let x = sx;
      for (let y = 0; y < rows; y++) {
        x += Math.round((rng() - 0.5) * 1.6);
        x = Math.max(1, Math.min(cols - 2, x));
        g[y][x] = "~";
        if (rng() < 0.5 && inB(g, x + 1, y)) g[y][x + 1] = "~";
      }
    }
  }
  const nearRoad = (x: number, y: number) => road && Math.abs(y - roadRows[x]) <= 2;
  const cx = cols / 2,
    cy = rows / 2;
  for (let i = 0; i < (cols * rows) / 9; i++) {
    const x = Math.floor(rng() * cols),
      y = Math.floor(rng() * rows);
    const centreDist = Math.hypot((x - cx) / cols, (y - cy) / rows);
    if (nearRoad(x, y) || g[y][x] !== ".") continue;
    if (!road && centreDist < 0.18) continue;
    if (rng() < (road ? 0.75 : 0.35 + centreDist)) g[y][x] = "T";
  }
  for (let k = 0; k < Math.round((cols * rows) / 140); k++) {
    const px = Math.floor(rng() * cols),
      py = Math.floor(rng() * rows);
    const r = 1 + rng() * 2;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (g[y][x] === "." && !nearRoad(x, y) && Math.hypot(x - px, y - py) <= r) g[y][x] = ",";
  }
  const party = road ? { x: 2, y: roadRows[2] } : { x: Math.round(cx) - 3, y: Math.round(cy) };
  const foes = road ? { x: cols - 4, y: roadRows[cols - 4] } : { x: Math.round(cx) + 4, y: Math.round(cy) - 1 };
  return { g, rooms: [], starts: { party, foes } };
}

function genTavern(rng: () => number, cols: number, rows: number) {
  const g = grid(cols, rows, " ");
  const W = Math.min(cols - 2, 22 + Math.floor(rng() * 4)),
    H = Math.min(rows - 2, 14 + Math.floor(rng() * 3));
  const x0 = Math.floor((cols - W) / 2),
    y0 = Math.floor((rows - H) / 2);
  carveRect(g, x0, y0, W, H);
  // Kitchen / back room on the right, separated by an inner wall with a door.
  const kx = x0 + W - 6;
  for (let y = y0; y < y0 + H; y++) g[y][kx] = "#";
  g[y0 + Math.floor(H / 2)][kx] = "+";
  // Furniture (bar, tables, hearth, kitchen) comes from the set dressing pass.
  wallUp(g);
  const doorX = x0 + Math.floor((kx - x0) / 2);
  g[y0 + H][doorX] = "+";
  g[y0 + H][doorX + 1] = "+";
  // A little street outside the door.
  for (let y = y0 + H + 1; y < rows; y++) for (let x = doorX - 2; x <= doorX + 3; x++) if (inB(g, x, y)) g[y][x] = "=";
  return { g, rooms: [{ id: "hall", x: x0, y: y0, w: kx - x0, h: H }, { id: "back", x: kx + 1, y: y0, w: W - (kx - x0) - 1, h: H }], starts: { party: { x: doorX, y: y0 + H - 2 }, foes: { x: x0 + 3, y: y0 + 2 } } };
}

function genCity(rng: () => number, cols: number, rows: number) {
  const g = grid(cols, rows, "=");
  // Building blocks (walls with an interior), streets between.
  for (let by = 1; by < rows - 4; by += 7)
    for (let bx = 1; bx < cols - 5; bx += 9) {
      if (rng() < 0.2) continue;
      const w = 5 + Math.floor(rng() * 3),
        h = 4 + Math.floor(rng() * 2);
      if (bx + w >= cols - 1 || by + h >= rows - 1) continue;
      for (let y = by; y < by + h; y++) for (let x = bx; x < bx + w; x++) g[y][x] = y === by || y === by + h - 1 || x === bx || x === bx + w - 1 ? "#" : ".";
      g[by + h - 1][bx + Math.floor(w / 2)] = "+";
    }
  return { g, rooms: [], starts: { party: { x: 2, y: rows - 2 }, foes: { x: cols - 3, y: 2 } } };
}

/** Procedural encounter map. Deterministic for a given seed. */
/**
 * A small hidden vault behind a secret door off one room (treasure in it). Only carved into
 * untouched void, so it never breaks into another room or corridor.
 */
function addSecretVault(g: string[][], rooms: { id: string; x: number; y: number; w: number; h: number; kind?: RoomKind }[], decor: MapDecor[], rng: () => number): SecretDoor | null {
  const order = rooms.map((r) => ({ r, k: rng() })).sort((a, b) => a.k - b.k).map((o) => o.r);
  const sides = ["e", "w", "n", "s"] as const;
  for (const room of order) {
    for (const side of sides.map((sd) => ({ sd, k: rng() })).sort((a, b) => a.k - b.k).map((o) => o.sd)) {
      const w = 3 + Math.floor(rng() * 2),
        h = 3;
      let door: { x: number; y: number }, inside: { x: number; y: number }, x0: number, y0: number, vw: number, vh: number;
      if (side === "e" || side === "w") {
        const y = room.y + Math.floor(room.h / 2);
        door = { x: side === "e" ? room.x + room.w : room.x - 1, y };
        inside = { x: side === "e" ? door.x - 1 : door.x + 1, y };
        vw = w;
        vh = h;
        x0 = side === "e" ? door.x + 1 : door.x - w;
        y0 = y - 1;
      } else {
        const x = room.x + Math.floor(room.w / 2);
        door = { x, y: side === "s" ? room.y + room.h : room.y - 1 };
        inside = { x, y: side === "s" ? door.y - 1 : door.y + 1 };
        vw = h;
        vh = w;
        x0 = x - 1;
        y0 = side === "s" ? door.y + 1 : door.y - w;
      }
      if (!inB(g, x0 - 1, y0 - 1) || !inB(g, x0 + vw, y0 + vh)) continue;
      if (x0 - 1 <= 0 || y0 - 1 <= 0 || x0 + vw >= g[0].length - 1 || y0 + vh >= g.length - 1) continue;
      if (g[door.y]?.[door.x] !== "#" || g[inside.y]?.[inside.x] !== ".") continue;
      let ok = true;
      for (let y = y0 - 1; y <= y0 + vh && ok; y++)
        for (let x = x0 - 1; x <= x0 + vw && ok; x++) {
          const inner = x >= x0 && x < x0 + vw && y >= y0 && y < y0 + vh;
          const c = g[y][x];
          if (inner ? c !== " " : c !== " " && c !== "#") ok = false;
        }
      if (!ok) continue;
      for (let y = y0 - 1; y <= y0 + vh; y++)
        for (let x = x0 - 1; x <= x0 + vw; x++) g[y][x] = x >= x0 && x < x0 + vw && y >= y0 && y < y0 + vh ? "." : g[y][x] === " " ? "#" : g[y][x];
      g[door.y][door.x] = "+";
      for (let i = decor.length - 1; i >= 0; i--) if (Math.floor(decor[i].x) === door.x && Math.floor(decor[i].y) === door.y) decor.splice(i, 1);
      decor.push({ k: "chest", x: x0 + vw / 2, y: y0 + vh / 2, r: side === "e" || side === "w" ? 90 : 0, z: 1 });
      decor.push({ k: "cobweb", x: x0 + 0.6, y: y0 + 0.6, z: 0 });
      if (rng() < 0.6) decor.push({ k: "bones", x: x0 + vw - 0.7, y: y0 + vh - 0.7, r: Math.floor(rng() * 4) * 90, z: 1 });
      rooms.push({ id: "secret-vault", x: x0, y: y0, w: vw, h: vh, kind: "storage" });
      return { x: door.x, y: door.y, dc: 15 };
    }
  }
  return null;
}

export function generateBattleMap(opts: GenOptions): GenResult {
  const seed = (opts.seed ?? Math.floor(Math.random() * 2 ** 31)) >>> 0;
  const rng = mulberry32(seed);
  const cols = Math.max(12, Math.min(80, opts.cols ?? (opts.biome === "tavern" ? 28 : 32)));
  const rows = Math.max(10, Math.min(60, opts.rows ?? (opts.biome === "tavern" ? 20 : 22)));
  let r: { g: string[][]; rooms: any[]; starts: GenResult["starts"] };
  switch (opts.biome) {
    case "cave":
      r = genCave(rng, cols, rows);
      break;
    case "forest":
      r = genForest(rng, cols, rows, false);
      break;
    case "road":
      r = genForest(rng, cols, rows, true);
      break;
    case "tavern":
      r = genTavern(rng, cols, rows);
      break;
    case "city":
      r = genCity(rng, cols, rows);
      break;
    case "plain":
      r = { g: grid(cols, rows, "."), rooms: [], starts: { party: { x: 3, y: Math.floor(rows / 2) }, foes: { x: cols - 4, y: Math.floor(rows / 2) } } };
      break;
    default:
      r = genDungeon(rng, cols, rows);
  }
  const name = opts.name ?? `${opts.biome[0].toUpperCase()}${opts.biome.slice(1)} #${seed % 10000}`;
  const { decor, style } = dressMap(r.g, opts.biome, r.rooms, r.starts, rng, parseScene(opts.scene));
  // Vision comes from the ambient light, props and what tokens carry (see vision.ts); no default party light.
  const lighting = opts.lighting ?? lightingFromAmbient(style.ambient, opts.biome);
  const secrets: SecretDoor[] = [];
  if (opts.biome === "dungeon" && opts.secrets !== false) {
    // A separate stream so adding the vault never reshuffles the rest of the map for a seed.
    const v = addSecretVault(r.g, r.rooms, decor, mulberry32(seed ^ 0x5ec2e7));
    if (v) secrets.push(v);
  }
  return { biome: opts.biome, cols, rows, tiles: r.g.map((row) => row.join("")), rooms: r.rooms, seed, name, lightFt: 0, starts: r.starts, decor, style, lighting, secrets };
}

/** Scene mood → a sensible battle map biome. */
export function biomeForMood(mood?: string | null): MapBiome {
  switch (mood) {
    case "tavern":
      return "tavern";
    case "forest":
    case "rest":
      return "forest";
    case "cave":
      return "cave";
    case "city":
      return "city";
    case "storm":
      return "road";
    default:
      return "dungeon";
  }
}

/** Text map (for the AI DM): rows of terrain with token initials. */
export function asciiMap(m: BattleMap, max = 40): string {
  const rows = m.tiles.slice(0, max).map((r) => r.slice(0, max * 2).split(""));
  for (const t of m.tokens) if (rows[t.y]?.[t.x] != null) rows[t.y][t.x] = t.kind === "pc" ? "@" : t.kind === "monster" ? "M" : "N";
  return rows.map((r) => r.join("")).join("\n");
}
