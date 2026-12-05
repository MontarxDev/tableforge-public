/**
 * Light and vision on battle maps (SRD "Vision and Light"; same numbers in 5.1 and 5.2.1).
 *
 * - Every square has a light level: 2 bright, 1 dim, 0 darkness. The map's ambient lighting sets
 *   the base (daylight bright, dusk dim, night / underground dark, a lamp-lit interior dim) and
 *   light sources (props like hearths and braziers, and tokens carrying a torch or the Light
 *   cantrip) raise it within their bright / dim radii, blocked by walls and closed doors.
 * - A viewer sees a square when it has line of sight and the square is lit, or it is within the
 *   viewer's darkvision (dim counts as bright, darkness as dim and only in shades of gray), or
 *   within blindsight / truesight.
 * - Sight grid values: 0 unseen, 1 dim, 2 bright, 3 darkness seen with darkvision (gray, dim).
 */
import { CELL_FT, blocksSight, footprint, hasLineOfSight, hasLineOfSight3d, templateCells, terrainAt, type AreaTemplate, type BattleMap, type MapBiome, type MapToken } from "./battlemap";
import { DECOR_LIGHT, type MapAmbient } from "./battlemap-dress";

export type MapLighting = "daylight" | "dusk" | "night" | "underground" | "indoor";
export const MAP_LIGHTINGS: MapLighting[] = ["daylight", "dusk", "night", "underground", "indoor"];
export const LIGHTING_LABEL: Record<MapLighting, string> = {
  daylight: "Daylight (bright)",
  dusk: "Dusk / dawn (dim)",
  night: "Night (darkness)",
  underground: "Underground (darkness)",
  indoor: "Lamp-lit interior (dim)",
};
export type LightLevel = 0 | 1 | 2;
export const LIGHTING_BASE: Record<MapLighting, LightLevel> = { daylight: 2, dusk: 1, night: 0, underground: 0, indoor: 1 };

export type Senses = { darkvision?: number; blindsight?: number; truesight?: number; tremorsense?: number };
export type LightSource = { key?: string; label?: string; bright: number; dim: number };

/**
 * Offline fallback for carried light. The host prefers numbers read from the campaign's SRD
 * catalog text (see lightFromText); these match that text.
 */
export const LIGHT_PRESETS: Record<string, LightSource & { kind: "item" | "spell"; slug: string }> = {
  candle: { key: "candle", label: "Candle", bright: 5, dim: 5, kind: "item", slug: "candle" },
  torch: { key: "torch", label: "Torch", bright: 20, dim: 20, kind: "item", slug: "torch" },
  lamp: { key: "lamp", label: "Lamp", bright: 15, dim: 30, kind: "item", slug: "lamp" },
  "lantern-hooded": { key: "lantern-hooded", label: "Hooded lantern", bright: 30, dim: 30, kind: "item", slug: "lantern-hooded" },
  "lantern-bullseye": { key: "lantern-bullseye", label: "Bullseye lantern", bright: 60, dim: 60, kind: "item", slug: "lantern-bullseye" },
  light: { key: "light", label: "Light (cantrip)", bright: 20, dim: 20, kind: "spell", slug: "light" },
  "produce-flame": { key: "produce-flame", label: "Produce Flame", bright: 20, dim: 20, kind: "spell", slug: "produce-flame" },
  "continual-flame": { key: "continual-flame", label: "Continual Flame", bright: 20, dim: 20, kind: "spell", slug: "continual-flame" },
  "dancing-lights": { key: "dancing-lights", label: "Dancing Lights", bright: 0, dim: 10, kind: "spell", slug: "dancing-lights" },
  daylight: { key: "daylight", label: "Daylight (spell)", bright: 60, dim: 60, kind: "spell", slug: "daylight" },
};

/** "bright light in a 20-foot radius and dim light for an additional 20 feet" → {20, 20}. */
export function lightFromText(text?: string | null): { bright: number; dim: number } | null {
  const t = String(text ?? "").replace(/\s+/g, " ").replace(/(\d+)foot/g, "$1-foot");
  let m = t.match(/bright light in an? (\d+)-foot(?:[- ]radius)?(?: radius| cone| sphere)?[^.]*?dim light for an additional (\d+) feet/i);
  if (m) return { bright: Number(m[1]), dim: Number(m[2]) };
  m = t.match(/(\d+)-foot-radius sphere[^.]*?\.?[^.]*?bright light[^.]*?dim light for an additional (\d+) feet/i);
  if (m) return { bright: Number(m[1]), dim: Number(m[2]) };
  m = t.match(/sheds dim light in an? (\d+)-foot radius/i);
  if (m) return { bright: 0, dim: Number(m[1]) };
  if (/brightness to a torch|as bright as a torch/i.test(t)) return { bright: 20, dim: 20 };
  return null;
}

/** Darkvision range from a species trait ("Darkvision (60 ft.)", "within 60 feet of you as if it were bright light"). */
export function darkvisionFromText(text?: string | null): number | null {
  const t = String(text ?? "").replace(/\s+/g, " ");
  const m =
    t.match(/darkvision[^.]{0,40}?(\d+)\s*(?:ft|feet|-foot)/i) ??
    t.match(/dim light within (\d+) feet of you as if it were bright light/i) ??
    t.match(/superior vision[^.]*\.[^.]*?within (\d+) feet/i);
  return m ? Number(m[1]) : null;
}

const ftNum = (v: unknown) => {
  const m = String(v ?? "").match(/(\d+)/);
  return m ? Number(m[1]) : 0;
};

/** Monster senses from catalog data ({darkvision: "60 ft."} or "darkvision 60 ft., passive Perception 9"). */
export function sensesFromMonster(data: any): Senses {
  const out: Senses = {};
  const raw = data?.senses;
  const keys: (keyof Senses)[] = ["darkvision", "blindsight", "truesight", "tremorsense"];
  if (raw && typeof raw === "object") {
    for (const k of keys) if (raw[k]) out[k] = ftNum(raw[k]);
  } else if (typeof raw === "string") {
    for (const k of keys) {
      const m = raw.match(new RegExp(`${k}\\s*(\\d+)`, "i"));
      if (m) out[k] = Number(m[1]);
    }
  }
  return out;
}

export function lightingFromAmbient(ambient: MapAmbient | undefined, biome: MapBiome): MapLighting {
  if (biome === "tavern") return "indoor";
  switch (ambient) {
    case "day":
      return "daylight";
    case "dusk":
      return "dusk";
    case "night":
      return biome === "dungeon" || biome === "cave" ? "underground" : "night";
    case "dark":
      return "underground";
    case "indoor":
      return "indoor";
  }
  return biome === "dungeon" || biome === "cave" ? "underground" : "daylight";
}

/** The map's ambient lighting: DM override, else what the generator chose from the scene. */
export function mapLighting(m: Pick<BattleMap, "biome" | "style" | "image"> & { lighting?: MapLighting | null }): MapLighting {
  if (m.lighting && MAP_LIGHTINGS.includes(m.lighting)) return m.lighting;
  if (m.image) return "daylight";
  return lightingFromAmbient(m.style?.ambient, m.biome);
}

/** Light a token carries. Legacy maps: lightFt on the token, else the map default for PCs. */
export function tokenLight(m: Pick<BattleMap, "lightFt">, t: MapToken): LightSource | null {
  if (t.light !== undefined) return t.light && t.light.bright + t.light.dim > 0 ? t.light : null;
  if (t.lightFt) return { bright: t.lightFt, dim: t.lightFt };
  if (t.kind === "pc" && m.lightFt > 0) return { bright: m.lightFt, dim: m.lightFt };
  return null;
}

type Src = { x: number; y: number; bright: number; dim: number };

function lightSources(m: BattleMap, opts: { tokensOnly?: boolean } = {}): Src[] {
  const out: Src[] = [];
  for (const d of opts.tokensOnly ? [] : (m.decor ?? [])) {
    const L = DECOR_LIGHT[d.k];
    if (!L || L.bright + L.dim <= 0) continue;
    out.push({ x: Math.floor(d.x), y: Math.floor(d.y), bright: L.bright, dim: L.dim });
  }
  // Burning squares (the reactive world's fire) shed light like a campfire: 10 ft bright, 10 ft dim.
  if (!opts.tokensOnly) {
    let n = 0;
    for (const k of Object.keys(m.world?.fire ?? {})) {
      if (n++ >= 60) break;
      const [x, y] = k.split(",").map(Number);
      out.push({ x, y, bright: 10, dim: 10 });
    }
  }
  for (const t of m.tokens) {
    if (t.hidden) continue;
    const L = tokenLight(m, t);
    if (!L) continue;
    const c = Math.floor(((t.size || 1) - 1) / 2);
    out.push({ x: t.x + c, y: t.y + c, bright: L.bright, dim: L.dim });
  }
  // A source sitting in a wall cell (a sconce) shines from the nearest open neighbour.
  return out.map((s) => {
    if (!blocksSight(terrainAt(m, s.x, s.y))) return s;
    for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]])
      if (!blocksSight(terrainAt(m, s.x + dx, s.y + dy))) return { ...s, x: s.x + dx, y: s.y + dy };
    return s;
  });
}

/** Light level per square (row-major). */
/** Magical darkness (SRD Darkness spell and similar effects placed as area templates). */
export const isMagicalDarkness = (t: Pick<AreaTemplate, "effect" | "spellSlug">) => t.effect === "darkness" || t.spellSlug === "darkness";

/** Squares inside magical darkness (1), or null when there is none. */
export function darknessMask(m: Pick<BattleMap, "cols" | "rows" | "templates" | "tokens">): Uint8Array | null {
  const ts = (m.templates ?? []).filter(isMagicalDarkness);
  if (!ts.length) return null;
  const g = new Uint8Array(m.cols * m.rows);
  for (const t of ts) for (const c of templateCells(m, t)) if (c.x >= 0 && c.y >= 0 && c.x < m.cols && c.y < m.rows) g[c.y * m.cols + c.x] = 1;
  return g;
}

/** Spells whose area is heavily obscured (SRD): opaque fog or cloud. */
export const OBSCURING_SPELLS = new Set(["fog-cloud", "stinking-cloud", "cloudkill", "sleet-storm", "incendiary-cloud"]);
export const isObscuring = (t: Pick<AreaTemplate, "effect" | "spellSlug">) => t.effect === "fog" || OBSCURING_SPELLS.has(t.spellSlug ?? "");

/**
 * Heavily obscured squares (1), or null when there are none: thick smoke (world hazard "smoke",
 * e.g. from a fire) and fog clouds. SRD: a creature in a heavily obscured area can't be seen (anyone
 * trying to see it is effectively Blinded), and nobody sees through it. Blindsight still works.
 */
export function obscuredMask(m: Pick<BattleMap, "cols" | "rows" | "templates" | "tokens"> & { world?: BattleMap["world"] }): Uint8Array | null {
  const ts = (m.templates ?? []).filter(isObscuring);
  const smoke = (m.world?.hazards ?? []).filter((h) => h.kind === "smoke");
  if (!ts.length && !smoke.length) return null;
  const g = new Uint8Array(m.cols * m.rows);
  const set = (x: number, y: number) => x >= 0 && y >= 0 && x < m.cols && y < m.rows && (g[y * m.cols + x] = 1);
  for (const t of ts) for (const c of templateCells(m, t)) set(c.x, c.y);
  for (const h of smoke) for (const c of h.cells) set(c.x, c.y);
  return g;
}

/** Is a token hidden inside heavy obscurement from these viewers (no blindsight reaches it)? */
export function hiddenInObscurement(m: BattleMap, viewers: MapToken[], t: MapToken, mask = obscuredMask(m)): boolean {
  if (!mask) return false;
  const cells = footprint(t).filter((c) => c.x >= 0 && c.y >= 0 && c.x < m.cols && c.y < m.rows);
  if (!cells.length || !cells.every((c) => mask[c.y * m.cols + c.x])) return false;
  return !viewers.some((v) => (tokenSenses(v).blindsight ?? 0) > 0 && footprint(v).some((f) => cells.some((c) => Math.hypot(c.x - f.x, c.y - f.y) * CELL_FT <= (tokenSenses(v).blindsight ?? 0))));
}

/** Clear sight between two points: terrain (with height) and no heavy obscurement in between or at either end. */
export function clearSight3d(m: BattleMap, a: { x: number; y: number; z?: number }, b: { x: number; y: number; z?: number }, mask = obscuredMask(m)): boolean {
  if (!hasLineOfSight3d(m, a, b)) return false;
  if (!mask) return true;
  if (mask[a.y * m.cols + a.x] || mask[b.y * m.cols + b.x]) return false;
  return !crossesDarkness(m, mask, a.x, a.y, b.x, b.y);
}

/** Does the straight line between two squares cross a masked square (magical darkness, fog; endpoints excluded)? */
function crossesDarkness(m: BattleMap, mask: Uint8Array, ax: number, ay: number, bx: number, by: number) {
  const x0 = ax + 0.5,
    y0 = ay + 0.5,
    x1 = bx + 0.5,
    y1 = by + 0.5;
  const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 3);
  for (let i = 1; i < steps; i++) {
    const x = Math.floor(x0 + ((x1 - x0) * i) / steps);
    const y = Math.floor(y0 + ((y1 - y0) * i) / steps);
    if ((x === ax && y === ay) || (x === bx && y === by)) continue;
    if (mask[y * m.cols + x]) return true;
  }
  return false;
}

export function lightGrid(m: BattleMap): Uint8Array {
  const g = rawLightGrid(m);
  // Nonmagical light can't illuminate magical darkness (and light from low-level spells is dispelled).
  const dark = darknessMask(m);
  if (dark) for (let i = 0; i < g.length; i++) if (dark[i]) g[i] = 0;
  return g;
}

function rawLightGrid(m: BattleMap): Uint8Array {
  const base = LIGHTING_BASE[mapLighting(m)];
  const g = new Uint8Array(m.cols * m.rows).fill(base);
  if (base === 2) return g;
  for (const s of lightSources(m)) {
    const R = (s.bright + s.dim) / CELL_FT;
    for (let y = Math.max(0, Math.floor(s.y - R)); y <= Math.min(m.rows - 1, Math.ceil(s.y + R)); y++)
      for (let x = Math.max(0, Math.floor(s.x - R)); x <= Math.min(m.cols - 1, Math.ceil(s.x + R)); x++) {
        const d = Math.hypot(x - s.x, y - s.y) * CELL_FT;
        if (d > s.bright + s.dim + 0.01) continue;
        const lvl: LightLevel = d <= s.bright + 0.01 ? 2 : 1;
        const i = y * m.cols + x;
        if (g[i] >= lvl) continue;
        if ((x !== s.x || y !== s.y) && !hasLineOfSight(m, s.x, s.y, x, y)) continue;
        g[i] = lvl;
      }
  }
  return g;
}

/**
 * Warmth of carried light per square (0–9; tokens' torches, lanterns, spells — not props, whose
 * light is painted into the map). Players get this masked to what they see right now, so a lit
 * area can show without revealing where an unseen holder stands.
 */
export function glowGrid(m: BattleMap): Uint8Array {
  const g = new Uint8Array(m.cols * m.rows);
  for (const s of lightSources(m, { tokensOnly: true })) {
    const R = (s.bright + s.dim) / CELL_FT;
    for (let y = Math.max(0, Math.floor(s.y - R)); y <= Math.min(m.rows - 1, Math.ceil(s.y + R)); y++)
      for (let x = Math.max(0, Math.floor(s.x - R)); x <= Math.min(m.cols - 1, Math.ceil(s.x + R)); x++) {
        const d = Math.hypot(x - s.x, y - s.y) * CELL_FT;
        if (d > s.bright + s.dim + 0.01) continue;
        const v = d <= s.bright ? Math.round(9 - (3 * d) / Math.max(1, s.bright)) : Math.round(6 * (1 - (d - s.bright) / Math.max(1, s.dim)));
        const i = y * m.cols + x;
        if (v <= g[i]) continue;
        if ((x !== s.x || y !== s.y) && !hasLineOfSight(m, s.x, s.y, x, y)) continue;
        g[i] = v;
      }
  }
  const dark = darknessMask(m);
  if (dark) for (let i = 0; i < g.length; i++) if (dark[i]) g[i] = 0;
  return g;
}

export const lightAt = (m: BattleMap, x: number, y: number, grid = lightGrid(m)): LightLevel => (grid[y * m.cols + x] ?? 0) as LightLevel;

/** Better sight wins: unseen < gray darkvision < dim < bright. */
const RANK = [0, 2, 3, 1];

/** How far sight is searched (ft): rooms beyond this are not "seen" in one look even in daylight. */
const SIGHT_CAP_FT = 400;

export function tokenSenses(t: MapToken): Senses {
  return t.senses ?? {};
}

/** What these viewers see right now (0 unseen, 1 dim, 2 bright, 3 gray darkvision). */
export function sightGrid(m: BattleMap, viewers: MapToken[], light = lightGrid(m)): Uint8Array {
  const out = new Uint8Array(m.cols * m.rows);
  const capCells = SIGHT_CAP_FT / CELL_FT;
  const dark = darknessMask(m);
  const fog = obscuredMask(m);
  for (const v of viewers) {
    const s = tokenSenses(v);
    const dv = s.darkvision ?? 0;
    const bs = Math.max(s.blindsight ?? 0, s.truesight ?? 0);
    const blind = s.blindsight ?? 0;
    // Up on a roof or in a tree you see over one-storey walls and hedges outdoors.
    const z = v.elevationFt ?? 0;
    const los = z > 0 ? (ax: number, ay: number, bx: number, by: number) => hasLineOfSight3d(m, { x: ax, y: ay, z }, { x: bx, y: by }) : (ax: number, ay: number, bx: number, by: number) => hasLineOfSight(m, ax, ay, bx, by);
    for (const f of footprint(v)) {
      if (f.x < 0 || f.y < 0 || f.x >= m.cols || f.y >= m.rows) continue;
      // Standing inside smoke or fog you see your own square and nothing past it (blindsight aside).
      const inFog = Boolean(fog?.[f.y * m.cols + f.x]);
      for (let y = Math.max(0, f.y - capCells); y <= Math.min(m.rows - 1, f.y + capCells); y++)
        for (let x = Math.max(0, f.x - capCells); x <= Math.min(m.cols - 1, f.x + capCells); x++) {
          const i = y * m.cols + x;
          const L = light[i];
          const d = Math.hypot(x - f.x, y - f.y) * CELL_FT;
          let lvl = L;
          const sensed = d <= bs; // blindsight / truesight: magical darkness doesn't stop them
          if (sensed) lvl = 2;
          else if (dark?.[i]) lvl = 0; // darkvision can't see through magical darkness
          else if (d <= dv) lvl = L === 0 ? 3 : 2;
          if (!lvl || RANK[lvl] <= RANK[out[i]]) continue;
          if ((x !== f.x || y !== f.y) && !los(f.x, f.y, x, y)) continue;
          // Ordinary sight (and darkvision) can't look through a patch of magical darkness either.
          if (!sensed && dark && crossesDarkness(m, dark, f.x, f.y, x, y)) continue;
          // Heavily obscured: you see the face of a smoke bank or fog cloud, not into or through it.
          if (fog && d > blind && (x !== f.x || y !== f.y) && (inFog || crossesDarkness(m, fog, f.x, f.y, x, y))) continue;
          out[i] = lvl;
        }
    }
  }
  return out;
}

/**
 * Does any of these viewers see this token right now? Like sightGrid, but in 3D: a creature up on a
 * roof, in a tree or on a ledge is seen from the ground when the sight line clears what stands
 * between (one-storey walls outdoors; nothing clears an indoor wall), and from height you look down
 * over them. Light and senses work as in sightGrid (darkvision, blindsight, magical darkness).
 */
export function seesToken(m: BattleMap, viewers: MapToken[], t: MapToken, light = lightGrid(m), dark = darknessMask(m), fog = obscuredMask(m)): boolean {
  const tz = t.elevationFt ?? 0;
  for (const v of viewers) {
    if (v.id === t.id) return true;
    const s = tokenSenses(v);
    const dv = s.darkvision ?? 0;
    const bs = Math.max(s.blindsight ?? 0, s.truesight ?? 0);
    const vz = v.elevationFt ?? 0;
    for (const f of footprint(v))
      for (const c of footprint(t)) {
        if (c.x < 0 || c.y < 0 || c.x >= m.cols || c.y >= m.rows) continue;
        const i = c.y * m.cols + c.x;
        const d = Math.max(Math.hypot(c.x - f.x, c.y - f.y) * CELL_FT, Math.abs(tz - vz));
        if (d > SIGHT_CAP_FT) continue;
        const sensed = d <= bs;
        const lit = sensed ? 2 : dark?.[i] ? 0 : d <= dv ? 2 : light[i];
        if (!lit) continue;
        if (!hasLineOfSight3d(m, { x: f.x, y: f.y, z: vz }, { x: c.x, y: c.y, z: tz })) continue;
        if (!sensed && dark && crossesDarkness(m, dark, f.x, f.y, c.x, c.y)) continue;
        if (fog && d > (s.blindsight ?? 0) && (fog[i] || fog[f.y * m.cols + f.x] || crossesDarkness(m, fog, f.x, f.y, c.x, c.y))) continue;
        return true;
      }
  }
  return false;
}

export function gridRows(m: Pick<BattleMap, "cols" | "rows">, g: Uint8Array, map: (v: number) => string = String): string[] {
  const rows: string[] = [];
  for (let y = 0; y < m.rows; y++) {
    let r = "";
    for (let x = 0; x < m.cols; x++) r += map(g[y * m.cols + x]);
    rows.push(r);
  }
  return rows;
}

/** Whose eyes a player's map view uses: their own PCs, or the whole party when vision is shared. */
export function viewersFor(m: BattleMap, userId?: string | null, shared?: boolean): MapToken[] {
  const pcs = m.tokens.filter((t) => t.kind === "pc");
  if (!userId || shared) return pcs;
  const mine = pcs.filter((t) => t.ownerUserId === userId);
  return mine.length ? mine : pcs;
}

const LEVEL_WORD = ["darkness", "dim light", "bright light"];
const fmtSenses = (s: Senses) =>
  (Object.entries(s) as [string, number][])
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${k} ${v} ft`)
    .join(", ");

/**
 * Light / vision context for the AI DM and rules hints: the ambient light, what each PC stands in
 * and carries, and which foes are in darkness or can see in it. SRD: dim light = lightly obscured
 * (disadvantage on Wisdom (Perception) checks that rely on sight); darkness = heavily obscured
 * (a creature trying to see something there is effectively Blinded).
 */
export function lightingNotes(m: BattleMap): string[] {
  const light = lightGrid(m);
  const lighting = mapLighting(m);
  const lines = [`Lighting: ${LIGHTING_LABEL[lighting]}.`];
  const party = m.tokens.filter((t) => t.kind === "pc");
  const partySight = sightGrid(m, party, light);
  const dark = darknessMask(m);
  if (dark) {
    const names = (m.templates ?? []).filter(isMagicalDarkness).map((t) => t.label ?? "Darkness");
    lines.push(`Magical darkness on the map (${[...new Set(names)].join(", ")}): darkvision can't see through it and nonmagical light can't illuminate it; only blindsight / truesight perceive inside.`);
  }
  const fog = obscuredMask(m);
  if (fog) {
    const names = [...new Set([...(m.templates ?? []).filter(isObscuring).map((t) => t.label ?? t.spellSlug ?? "Fog"), ...((m.world?.hazards ?? []).some((h) => h.kind === "smoke") ? ["thick smoke"] : [])])];
    lines.push(`Heavily obscured on the map (${names.join(", ")}): nobody sees into or through it; a creature inside can't be seen and can't see out (effectively Blinded: attack rolls against an unseen target have Disadvantage, an unseen attacker has Advantage); only blindsight works.`);
  }
  for (const t of m.tokens) {
    if (t.kind === "object") continue;
    const lvl = lightAt(m, t.x, t.y, light);
    const L = tokenLight(m, t);
    const s = fmtSenses(tokenSenses(t));
    const bits = [dark?.[t.y * m.cols + t.x] ? "in magical darkness (heavily obscured; can't see out through it, darkvision useless)" : fog?.[t.y * m.cols + t.x] ? "inside smoke/fog (heavily obscured; unseen, can't see out)" : `in ${LEVEL_WORD[lvl]}`];
    if (L) bits.push(`carries ${L.label ?? "light"} (${L.bright}/${L.dim} ft)`);
    if (s) bits.push(s);
    if (t.kind !== "pc") {
      const seen = partySight[t.y * m.cols + t.x];
      if (t.hidden) continue;
      bits.push(seen === 0 ? "party cannot see it" : seen === 3 ? "party sees it only with darkvision (gray, dim)" : seen === 1 ? "party sees it in dim light" : "party sees it clearly");
    }
    lines.push(`${t.name}: ${bits.join("; ")}.`);
  }
  if (lighting !== "daylight" || dark)
    lines.push(
      "Rules: dim light = lightly obscured (disadvantage on Wisdom (Perception) checks relying on sight); darkness = heavily obscured (a creature trying to see into it is effectively Blinded: attacks against it have advantage, its attacks have disadvantage, unless it has darkvision within range or a light source).",
    );
  return lines;
}

/** Rules hint for one square: what a creature standing there has to deal with. */
export function lightHint(level: LightLevel, magicalDarkness = false): string | null {
  if (magicalDarkness) return "Magical darkness: heavily obscured. Darkvision can't see through it and nonmagical light can't illuminate it — effectively Blinded unless you have blindsight or truesight.";
  if (level === 1) return "Dim light: lightly obscured. Disadvantage on Wisdom (Perception) checks that rely on sight.";
  if (level === 0) return "Darkness: heavily obscured. A creature without darkvision trying to see into it is effectively Blinded.";
  return null;
}
