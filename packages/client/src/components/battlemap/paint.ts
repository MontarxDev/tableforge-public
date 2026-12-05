import { drawPine, drawStalagmite } from "./procedural-props";
import { DECOR_LIGHT, DECOR_SIZE, DECOR_SOLID, defaultStyle, parseScene, terrainAt, visibleCells, type BattleMap, type MapDecor, type MapStyle, type TerrainChar } from "@tableforge/shared";

/**
 * Painted battle-map base layer: VTT-style composition of hand-painted textures and props
 * (packages/client/public/battlemap/{tex,props}) over the logical grid.
 *
 *  1. ground textures with noise-blended variants and grime
 *  2. terrain layers (road, water, undergrowth) through noise-perturbed soft masks
 *  3. solid rock / walls with thickness: ambient occlusion and drop shadow on the floor, bevelled rim
 *  4. doors, then props (decor) with soft drop shadows, canopies last
 *  5. lighting: ambient darkness with line-of-sight-masked light pools and warm glow
 *
 * Everything is deterministic per map id, rendered once per terrain/decor change and cached.
 * Works fully offline; if an image is missing it falls back to procedural shapes.
 */

const TEX = (k: string) => `/battlemap/tex/${k}.webp`;
const PROP = (k: string) => `/battlemap/props/${k}.webp`;
/** Drawn width in squares (art includes chairs, canopy spread etc.). Mirrors scripts/battlemap/assets.mjs. */
const ART_W: Record<string, number> = {
  "table-round": 2, "table-long": 3, "table-small": 1, chair: 0.7, stool: 0.55, bench: 2, barrel: 0.9, "barrels-cluster": 1.8, crate: 0.9,
  "crates-stack": 1.8, sacks: 1.2, hearth: 2.4, "rug-rect": 3, "rug-round": 2, "carpet-runner": 5, "shelf-bottles": 2, cauldron: 1.1, bed: 1.2,
  cot: 1, chest: 0.9, desk: 1.6, bookshelf: 2.2, candelabra: 0.7, brazier: 1, torch: 0.6, altar: 2, statue: 1.4, sarcophagus: 1.2, throne: 1.6,
  pillar: 1.05, "rubble-pile": 1.6, bones: 1.2, "weapon-rack": 1.8, "blood-stain": 1.2, cobweb: 1.2, "prison-bars": 2, "tree-oak": 2.6,
  "tree-pine": 2.2, "tree-birch": 2.2, "tree-dead": 2.2, "bush-a": 1.1, "bush-b": 1.2, "boulder-a": 1.3, "boulder-b": 1.4, "rocks-small": 0.9,
  "log-fallen": 2.6, stump: 0.9, campfire: 1.2, tent: 2, wagon: 3, well: 1.6, "market-stall": 2.4, fence: 2, "hay-bale": 1, flowers: 1,
  "grass-tufts": 0.9, reeds: 1, stalagmite: 1, "mushrooms-glow": 1, crystals: 1, "door-wood": 1,
};
/** Art reuse: keys whose own painting isn't used. */
const ALIAS: Record<string, string> = { cot: "bed" };
/** Procedurally drawn (no painting). */
/** Drawn in code (see procedural-props.ts and below), no image asset. */
const PROCEDURAL = new Set(["bar-counter", "torch", "tree-pine", "stalagmite"]);

type FloorSet = { a: string; b?: string; bAlpha?: number; grime?: string; tile: number; tint: string };
const FLOORS: Record<string, FloorSet> = {
  flagstone: { a: "floor-flagstone-a", b: "floor-flagstone-b", tile: 3.2, tint: "#6b6256" },
  tiles: { a: "floor-tiles", b: "floor-flagstone-a", tile: 3, tint: "#6f675a" },
  wood: { a: "floor-wood-a", b: "floor-wood-b", tile: 3.4, tint: "#7a5634" },
  cave: { a: "floor-cave-a", b: "floor-cave-b", bAlpha: 0.4, tile: 4, tint: "#5d5244" },
  grass: { a: "ground-grass-a", b: "ground-grass-b", grime: "ground-dirt", tile: 4.5, tint: "#56703a" },
  forest: { a: "ground-forest", b: "ground-grass-a", grime: "ground-dirt", tile: 4, tint: "#46512c" },
  dirt: { a: "ground-dirt", b: "ground-grass-b", tile: 4, tint: "#7a6446" },
  mud: { a: "ground-mud", b: "ground-dirt", tile: 4, tint: "#4d3b28" },
  sand: { a: "ground-sand", b: "ground-dirt", tile: 5, tint: "#c9a565" },
  snow: { a: "ground-snow", b: "ground-snow", tile: 5, tint: "#d9dee6" },
  cobbles: { a: "ground-cobbles", b: "ground-dirt", tile: 4.2, tint: "#77705f" },
};

// ───────────────────────────── image loading ─────────────────────────────

const cache = new Map<string, HTMLImageElement>();
const failed = new Set<string>();
function load(url: string): HTMLImageElement {
  let im = cache.get(url);
  if (!im) {
    im = new Image();
    im.decoding = "async";
    im.onerror = () => failed.add(url);
    im.src = url;
    cache.set(url, im);
  }
  return im;
}
const ready = (url: string) => {
  const im = cache.get(url);
  return im && im.complete && im.naturalWidth > 0 ? im : null;
};
const settled = (url: string) => failed.has(url) || Boolean(ready(url));
const pendingCbs = new Map<string, Set<() => void>>();
/** True when every url has loaded (or failed). Otherwise calls `cb` once, after the last settles. */
function whenAll(urls: string[], cb: () => void, tag: string): boolean {
  const left = urls.filter((u) => (load(u), !settled(u)));
  if (!left.length) return true;
  let set = pendingCbs.get(tag);
  if (!set) {
    set = new Set();
    pendingCbs.set(tag, set);
    let n = left.length;
    const done = () => {
      if (--n > 0) return;
      const s = pendingCbs.get(tag);
      pendingCbs.delete(tag);
      s?.forEach((f) => f());
    };
    for (const u of left) {
      const im = load(u);
      if (settled(u)) done();
      else {
        im.addEventListener("load", done, { once: true });
        im.addEventListener("error", done, { once: true });
      }
    }
  }
  set.add(cb);
  return false;
}

// ───────────────────────────── noise ─────────────────────────────

function hash32(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function makeNoise(seed: number) {
  const h = (x: number, y: number) => {
    let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 982451653);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const sm = (t: number) => t * t * (3 - 2 * t);
  const v = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = sm(x - xi), yf = sm(y - yi);
    const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
  };
  return (x: number, y: number, oct = 3) => {
    let s = 0, amp = 0.5, f = 1, norm = 0;
    for (let i = 0; i < oct; i++) {
      s += v(x * f, y * f) * amp;
      norm += amp;
      amp *= 0.5;
      f *= 2;
    }
    return s / norm;
  };
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ───────────────────────────── helpers ─────────────────────────────

const canvas = (w: number, h: number) => {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
};

function pat(g: CanvasRenderingContext2D, key: string, sizePx: number, ox = 0, oy = 0, rot = 0): CanvasPattern | string {
  const im = ready(TEX(key));
  if (!im) return FLOORS[key]?.tint ?? "#555";
  const p = g.createPattern(im, "repeat");
  if (!p) return "#555";
  const s = sizePx / im.naturalWidth;
  let mtx = new DOMMatrix().translate(ox, oy);
  if (rot) mtx = mtx.rotate(rot);
  p.setTransform(mtx.scale(s, s));
  return p;
}

/**
 * Soft mask of the squares where `on(t)` is true, `ppc` pixels per square, with edges perturbed
 * by noise (`rough` 0 = straight). Returns a small canvas to be scaled up with smoothing.
 */
function mask(m: BattleMap, on: (t: TerrainChar, x: number, y: number) => boolean, ppc: number, rough: number, noise: ReturnType<typeof makeNoise>, soft = 0.1, freq = 0.9, blur = 0) {
  const W = m.cols * ppc, H = m.rows * ppc;
  const c = canvas(W, H);
  const g = c.getContext("2d");
  if (!g) return c;
  const cell = new Float32Array((m.cols + 2) * (m.rows + 2));
  for (let y = -1; y <= m.rows; y++)
    for (let x = -1; x <= m.cols; x++) {
      const cx = Math.max(0, Math.min(m.cols - 1, x)), cy = Math.max(0, Math.min(m.rows - 1, y));
      cell[(y + 1) * (m.cols + 2) + (x + 1)] = on(terrainAt(m, cx, cy), cx, cy) ? 1 : 0;
    }
  const at = (x: number, y: number) => cell[(Math.max(-1, Math.min(m.rows, y)) + 1) * (m.cols + 2) + (Math.max(-1, Math.min(m.cols, x)) + 1)];
  const bil = (fx: number, fy: number) => {
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    return at(x0, y0) * (1 - tx) * (1 - ty) + at(x0 + 1, y0) * tx * (1 - ty) + at(x0, y0 + 1) * (1 - tx) * ty + at(x0 + 1, y0 + 1) * tx * ty;
  };
  // Squares whose 5×5 neighbourhood is uniform can't be near an edge: skip the per-pixel work there.
  const uni = new Uint8Array(m.cols * m.rows);
  for (let y = 0; y < m.rows; y++)
    for (let x = 0; x < m.cols; x++) {
      const v0 = at(x, y);
      let same = 1;
      for (let dy = -2; dy <= 2 && same; dy++) for (let dx = -2; dx <= 2 && same; dx++) if (at(x + dx, y + dy) !== v0) same = 0;
      uni[y * m.cols + x] = same;
    }
  const img = g.createImageData(W, H);
  const d = img.data;
  for (let py = 0; py < H; py++) {
    const cyi = Math.min(m.rows - 1, Math.floor(py / ppc));
    const fy = (py + 0.5) / ppc - 0.5;
    const y0 = Math.floor(fy), ty = fy - y0;
    for (let px = 0; px < W; px++) {
      const cxi = Math.min(m.cols - 1, Math.floor(px / ppc));
      if (uni[cyi * m.cols + cxi]) {
        d[(py * W + px) * 4 + 3] = at(cxi, cyi) * 255;
        continue;
      }
      const fx = (px + 0.5) / ppc - 0.5;
      const x0 = Math.floor(fx), tx = fx - x0;
      const a = at(x0, y0), b = at(x0 + 1, y0), cc = at(x0, y0 + 1), dd = at(x0 + 1, y0 + 1);
      if (!blur && a === b && b === cc && cc === dd) {
        d[(py * W + px) * 4 + 3] = a * 255;
        continue;
      }
      let v = blur
        ? (bil(fx, fy) + bil(fx - blur, fy - blur) + bil(fx + blur, fy - blur) + bil(fx - blur, fy + blur) + bil(fx + blur, fy + blur)) / 5
        : a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + cc * (1 - tx) * ty + dd * tx * ty;
      if (rough) v += (noise(fx * freq, fy * freq, 3) - 0.5) * rough;
      d[(py * W + px) * 4 + 3] = smooth(0.5 - soft, 0.5 + soft, v) * 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** Crisp mask (one rect per square) for built walls. */
function rectMask(m: BattleMap, on: (t: TerrainChar, x: number, y: number) => boolean, ppc: number) {
  const c = canvas(m.cols * ppc, m.rows * ppc);
  const g = c.getContext("2d");
  if (!g) return c;
  g.fillStyle = "#fff";
  for (let y = 0; y < m.rows; y++) for (let x = 0; x < m.cols; x++) if (on(terrainAt(m, x, y), x, y)) g.fillRect(x * ppc, y * ppc, ppc, ppc);
  return c;
}

/** Low-frequency noise blotches as alpha (for texture variants / grime). */
function blotches(cols: number, rows: number, ppc: number, noise: ReturnType<typeof makeNoise>, scale: number, lo: number, hi: number, maxA = 1) {
  const W = Math.ceil(cols * ppc), H = Math.ceil(rows * ppc);
  const c = canvas(W, H);
  const g = c.getContext("2d");
  if (!g) return c;
  const img = g.createImageData(W, H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) img.data[(y * W + x) * 4 + 3] = smooth(lo, hi, noise((x / ppc) * scale, (y / ppc) * scale, 4)) * 255 * maxA;
  g.putImageData(img, 0, 0);
  return c;
}

/** Paint `fill` over the whole canvas but only where `alpha` (any canvas, scaled to fit) is opaque. */
function layer(g: CanvasRenderingContext2D, W: number, H: number, fill: CanvasPattern | string, alpha: HTMLCanvasElement, opacity = 1, op: GlobalCompositeOperation = "source-over") {
  const t = canvas(W, H);
  const tg = t.getContext("2d")!;
  tg.fillStyle = fill;
  tg.fillRect(0, 0, W, H);
  tg.globalCompositeOperation = "destination-in";
  tg.imageSmoothingEnabled = true;
  tg.imageSmoothingQuality = "high";
  tg.drawImage(alpha, 0, 0, W, H);
  g.save();
  g.globalAlpha = opacity;
  g.globalCompositeOperation = op;
  g.drawImage(t, 0, 0);
  g.restore();
}

const isWallish = (t: TerrainChar) => t === "#" || t === " ";
const isOutdoor = (m: BattleMap) => m.biome === "forest" || m.biome === "road" || m.biome === "plain";

const LIGHTING_AMBIENT = { daylight: "day", dusk: "dusk", night: "night", underground: "dark", indoor: "indoor" } as const;
export function styleOf(m: BattleMap): MapStyle {
  const st = m.style ?? defaultStyle(m.biome, parseScene(""));
  // A DM lighting override repaints the mood (a dungeon lit as daylight, a forest at night).
  return m.lighting ? { ...st, ambient: LIGHTING_AMBIENT[m.lighting] ?? st.ambient } : st;
}

/** Pixels per square for the cached base (sharp on desktop, lighter on phones, capped in megapixels). */
export function paintCellPx(m: Pick<BattleMap, "cols" | "rows">) {
  const small = typeof window !== "undefined" && Math.min(window.innerWidth, window.innerHeight) < 700;
  const target = small ? 72 : 96;
  const cap = Math.floor(Math.sqrt((small ? 9e6 : 16e6) / (m.cols * m.rows)));
  return Math.max(24, Math.min(target, cap));
}

export function assetUrls(m: BattleMap): string[] {
  const st = styleOf(m);
  const f = FLOORS[st.floor] ?? FLOORS.flagstone;
  const urls = new Set<string>([TEX(f.a)]);
  if (f.b) urls.add(TEX(f.b));
  if (f.grime) urls.add(TEX(f.grime));
  const tiles = m.tiles.join("");
  if (tiles.includes("~")) (urls.add(TEX("water-shallow")), urls.add(TEX("water-deep")));
  if (tiles.includes("=")) urls.add(TEX(m.biome === "road" || m.biome === "forest" || m.biome === "plain" ? "ground-dirt" : "ground-cobbles"));
  if (tiles.includes(",")) urls.add(TEX(isOutdoor(m) ? "ground-forest" : FLOORS.cave.a));
  if (/[# ]/.test(tiles)) {
    urls.add(TEX("rock-mass"));
    if (st.wall === "stone") urls.add(TEX("wall-stone"));
    if (st.wall === "timber") urls.add(TEX("floor-wood-b"));
  }
  if (m.biome === "tavern" || m.biome === "city") (urls.add(TEX("ground-dirt")), urls.add(TEX("ground-grass-b")), urls.add(TEX("floor-wood-a")));
  if (/[+/]/.test(tiles)) urls.add(PROP("door-wood"));
  for (const d of m.decor ?? []) if (!PROCEDURAL.has(d.k)) urls.add(PROP(ALIAS[d.k] ?? d.k));
  if (tiles.includes("T")) urls.add(PROP("tree-oak"));
  if (tiles.includes("o")) for (const k of autoProps(m)) urls.add(PROP(k));
  if (m.decor?.some((d) => d.k === "bar-counter")) urls.add(TEX("floor-wood-b"));
  return [...urls];
}

const autoProps = (m: BattleMap) => (m.biome === "cave" || isOutdoor(m) ? ["boulder-a", "boulder-b"] : m.biome === "tavern" ? ["barrel", "crate"] : ["crate", "barrel", "crates-stack"]);

export type Painted = { canvas: HTMLCanvasElement; cell: number; complete: boolean };

/** Paint the base layer. Returns complete=false (with a quick flat render) while art is loading; `onReady` fires once when it has. */
export function paintBase(m: BattleMap, onReady: () => void): Painted {
  const t0 = typeof performance !== "undefined" ? performance.now() : 0;
  const urls = assetUrls(m);
  const all = whenAll(urls, onReady, `${m.id}|${urls.length}`);
  const cell = all ? paintCellPx(m) : 24;
  const W = m.cols * cell, H = m.rows * cell;
  const c = canvas(W, H);
  const g = c.getContext("2d");
  if (!g) return { canvas: c, cell, complete: true };
  const st = styleOf(m);
  const noise = makeNoise(hash32(m.id || "map"));
  const rng = (() => {
    let s = hash32(`${m.id}:r`);
    return () => ((s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296);
  })();
  const at = (x: number, y: number) => terrainAt(m, x, y);
  const outdoor = isOutdoor(m);
  const bg = m.background;
  const f = (bg?.kind === "texture" && bg.texture && FLOORS[bg.texture]) || FLOORS[st.floor] || FLOORS.flagstone;
  const exterior = m.biome === "tavern" || m.biome === "city";

  // ── 1. ground ──
  if (bg?.kind === "solid" && bg.color) {
    g.fillStyle = bg.color;
    g.fillRect(0, 0, W, H);
  } else {
    g.fillStyle = pat(g, f.a, f.tile * cell, rng() * cell * 4, rng() * cell * 4);
    g.fillRect(0, 0, W, H);
  }
  if (!all) return { canvas: quickFeatures(g, m, cell), cell, complete: false };
  if (f.b) layer(g, W, H, pat(g, f.b, f.tile * cell * 1.1, rng() * 999, rng() * 999), blotches(m.cols, m.rows, 4, noise, 0.16, 0.5, 0.68), f.bAlpha ?? (f.b === f.a ? 0.5 : 0.85));
  if (f.grime) layer(g, W, H, pat(g, f.grime, f.tile * cell, rng() * 999, rng() * 999), blotches(m.cols, m.rows, 4, makeNoise(hash32(`${m.id}g`)), 0.22, 0.64, 0.82), 0.5);
  // Tonal variation: big soft light/dark patches so repetition never reads.
  layer(g, W, H, "#000", blotches(m.cols, m.rows, 2, makeNoise(hash32(`${m.id}t`)), 0.08, 0.4, 0.95, 0.13), 1, "multiply");
  layer(g, W, H, "#fff4dc", blotches(m.cols, m.rows, 2, makeNoise(hash32(`${m.id}h`)), 0.1, 0.55, 0.95, 0.12), 1, "soft-light");

  // City: building interiors get plank floors; the open ground stays cobbled.
  if (m.biome === "city" && st.floor === "cobbles") layer(g, W, H, pat(g, "floor-wood-a", 3.4 * cell, 17, 3), rectMask(m, (t) => t === "." || t === "o", 8));
  // Exterior around buildings (tavern street side / city lots).
  if (exterior) {
    const outside = mask(m, (t) => t === " ", 12, 0.25, noise, 0.12);
    layer(g, W, H, pat(g, "ground-dirt", 4 * cell), outside);
    layer(g, W, H, pat(g, "ground-grass-b", 4.5 * cell, 333, 77), (() => {
      const k = blotches(m.cols, m.rows, 4, makeNoise(hash32(`${m.id}x`)), 0.2, 0.45, 0.65);
      const kg = k.getContext("2d")!;
      kg.globalCompositeOperation = "destination-in";
      kg.drawImage(outside, 0, 0, k.width, k.height);
      return k;
    })());
  }
  // ── 2. terrain layers ──
  if (m.tiles.some((r) => r.includes("=")) && !(m.biome === "city" && st.floor === "cobbles")) {
    const roadKey = outdoor ? "ground-dirt" : "ground-cobbles";
    layer(g, W, H, pat(g, roadKey, (outdoor ? 4 : 3) * cell, 50, 20), mask(m, (t) => t === "=", 12, outdoor ? 0.5 : 0.18, noise, outdoor ? 0.16 : 0.08, 1.3, outdoor ? 0.6 : 0));
    if (outdoor) layer(g, W, H, "#2a1d10", mask(m, (t) => t === "=", 6, 0.7, makeNoise(hash32(`${m.id}rr`)), 0.3, 2), 0.18, "multiply");
  }
  if (m.tiles.some((r) => r.includes(","))) {
    const k = outdoor ? "ground-forest" : FLOORS.cave.a;
    layer(g, W, H, pat(g, k, 4 * cell, 11, 7), mask(m, (t) => t === ",", 12, 0.6, noise, 0.15, 1.4, 0.5), outdoor ? 0.9 : 0.75);
  }
  if (m.tiles.some((r) => r.includes("~"))) {
    const wm = mask(m, (t) => t === "~", 16, outdoor || m.biome === "cave" ? 0.45 : 0.2, noise, 0.1, 1.1, 0.6);
    // Wet bank (darkened ground), then shallow, then deep core.
    layer(g, W, H, "#1d1a12", mask(m, (t) => t === "~", 8, 0.6, noise, 0.32, 1.1), 0.45, "multiply");
    layer(g, W, H, pat(g, "water-shallow", 4 * cell), wm);
    const deep = mask(m, (t, x, y) => t === "~" && [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => terrainAt(m, x + dx, y + dy) === "~"), 12, 0.5, noise, 0.25, 1.1, 0.6);
    layer(g, W, H, pat(g, "water-deep", 4 * cell, 90, 40), deep, 0.75);
    // Depth tint, then a soft bright rim where water meets the bank.
    layer(g, W, H, "#1f4f5e", wm, 0.35, "multiply");
    const rim = canvas(W, H);
    const rg2 = rim.getContext("2d")!;
    rg2.imageSmoothingEnabled = true;
    rg2.drawImage(wm, 0, 0, W, H);
    rg2.globalCompositeOperation = "destination-out";
    rg2.drawImage(mask(m, (t) => t === "~", 16, outdoor || m.biome === "cave" ? 0.45 : 0.2, noise, 0.1, 1.1, 0.95), 0, 0, W, H);
    layer(g, W, H, "#e8f2ee", rim, 0.18, "screen");
  }
  if (m.tiles.some((r) => r.includes("^"))) {
    layer(g, W, H, "#1a140e", mask(m, (t) => t === "^", 8, 0.4, noise, 0.1), 0.35, "multiply");
    g.save();
    g.strokeStyle = "rgba(232, 214, 170, 0.42)";
    g.lineWidth = Math.max(1, cell * 0.06);
    g.lineCap = "round";
    for (let y = 0; y < m.rows; y++)
      for (let x = 0; x < m.cols; x++) {
        if (at(x, y) !== "^") continue;
        const X = x * cell, Y = y * cell;
        for (let i = 1; i <= 3; i++) {
          const yy = Y + (cell * i) / 4;
          g.beginPath();
          g.moveTo(X + cell * 0.18, yy);
          g.lineTo(X + cell * 0.82, yy);
          g.stroke();
        }
      }
    g.restore();
  }

  // ── 3. walls / rock ──
  const hasWalls = m.tiles.some((r) => /[# ]/.test(r));
  if (hasWalls) {
    const organic = st.wall === "rock";
    const solid = exterior ? (t: TerrainChar) => t === "#" : isWallish;
    const wallMask = organic ? mask(m, (t) => solid(t), 16, 0.55, noise, 0.07, 0.9, 0.45) : rectMask(m, (t) => solid(t), 8);
    // Ambient occlusion: a wide soft dark halo from the walls onto the floor, and a cast shadow down-right.
    const ao = mask(m, (t) => solid(t), 3, 0, noise, 0.5);
    layer(g, W, H, "#000", ao, 0.55);
    g.save();
    g.globalAlpha = 0.5;
    g.filter = "none";
    const sh = canvas(W, H);
    const sg = sh.getContext("2d")!;
    sg.fillStyle = "#000";
    sg.fillRect(0, 0, W, H);
    sg.globalCompositeOperation = "destination-in";
    sg.imageSmoothingEnabled = true;
    sg.drawImage(mask(m, (t) => solid(t), 4, organic ? 0.5 : 0, noise, 0.35), cell * 0.18, cell * 0.24, W, H);
    g.drawImage(sh, 0, 0);
    g.restore();
    // The wall mass.
    if (st.wall === "timber") {
      const run = (x: number, y: number) => (solid(at(x - 1, y)) || solid(at(x + 1, y)) ? 0 : 90);
      const horiz = rectMask(m, (t, x, y) => solid(t) && run(x, y) === 0, 8);
      const vert = rectMask(m, (t, x, y) => solid(t) && run(x, y) === 90, 8);
      layer(g, W, H, pat(g, "floor-wood-b", 2.2 * cell), horiz);
      layer(g, W, H, pat(g, "floor-wood-b", 2.2 * cell, 0, 0, 90), vert);
      layer(g, W, H, "#1a0f07", wallMask, 0.45, "multiply");
      // Posts where walls meet.
      for (let y = 0; y < m.rows; y++)
        for (let x = 0; x < m.cols; x++) {
          if (!solid(at(x, y))) continue;
          const h = solid(at(x - 1, y)) || solid(at(x + 1, y)), v = solid(at(x, y - 1)) || solid(at(x, y + 1));
          const end = (h ? 1 : 0) + (v ? 1 : 0) === 1 && [solid(at(x - 1, y)), solid(at(x + 1, y)), solid(at(x, y - 1)), solid(at(x, y + 1))].filter(Boolean).length === 1;
          if (!(h && v) && !end && (x * 7 + y * 3) % 5) continue;
          const X = x * cell, Y = y * cell;
          g.save();
          g.shadowColor = "rgba(0,0,0,0.55)";
          g.shadowBlur = cell * 0.12;
          g.fillStyle = "#1f1209";
          rr(g, X + cell * 0.06, Y + cell * 0.06, cell * 0.88, cell * 0.88, cell * 0.08);
          g.fill();
          g.restore();
          const gr = g.createLinearGradient(X, Y, X + cell, Y + cell);
          gr.addColorStop(0, "rgba(255,210,150,0.1)");
          gr.addColorStop(1, "rgba(0,0,0,0.35)");
          g.fillStyle = gr;
          rr(g, X + cell * 0.1, Y + cell * 0.1, cell * 0.8, cell * 0.8, cell * 0.06);
          g.fill();
        }
    } else {
      layer(g, W, H, pat(g, st.wall === "stone" ? "wall-stone" : "rock-mass", (st.wall === "stone" ? 2.6 : 4) * cell, 13, 29), wallMask);
      if (st.wall === "stone") layer(g, W, H, "#15120e", wallMask, 0.6, "multiply");
    }
    // Deep rock / void far from any floor fades to near black.
    if (!exterior) {
      const deep = mask(m, (t, x, y) => {
        if (!isWallish(t)) return false;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!isWallish(at(x + dx, y + dy))) return false;
        return true;
      }, 8, organic ? 0.5 : 0, noise, organic ? 0.3 : 0.05, 0.9, organic ? 0.5 : 0);
      layer(g, W, H, pat(g, "rock-mass", 4 * cell, 7, 7), deep, 0.9);
      layer(g, W, H, "#07060a", deep, 0.55);
    }
    // Rim: bright bevel on the lit (top-left) side of the wall edge, dark line at the floor.
    const rim = canvas(W, H);
    const rg = rim.getContext("2d")!;
    rg.imageSmoothingEnabled = true;
    rg.drawImage(wallMask, 0, 0, W, H);
    rg.globalCompositeOperation = "destination-out";
    rg.drawImage(wallMask, -cell * 0.07, -cell * 0.07, W, H);
    layer(g, W, H, "#000", rim, 0.85);
    const lit = canvas(W, H);
    const lg = lit.getContext("2d")!;
    lg.imageSmoothingEnabled = true;
    lg.drawImage(wallMask, 0, 0, W, H);
    lg.globalCompositeOperation = "destination-out";
    lg.drawImage(wallMask, cell * 0.06, cell * 0.06, W, H);
    layer(g, W, H, st.wall === "timber" ? "rgba(255,214,160,1)" : "rgba(235,225,205,1)", lit, 0.28);
  }

  // ── 4. doors ──
  const doorImg = ready(PROP("door-wood"));
  for (let y = 0; y < m.rows; y++)
    for (let x = 0; x < m.cols; x++) {
      const t = at(x, y);
      if (t !== "+" && t !== "/") continue;
      const horiz = solid4(at(x - 1, y)) || solid4(at(x + 1, y));
      const X = (x + 0.5) * cell, Y = (y + 0.5) * cell;
      g.save();
      g.translate(X, Y);
      if (!horiz) g.rotate(Math.PI / 2);
      // Stone jambs.
      g.fillStyle = st.wall === "timber" ? "#2a190c" : "#4b453d";
      g.shadowColor = "rgba(0,0,0,0.6)";
      g.shadowBlur = cell * 0.1;
      g.fillRect(-cell * 0.56, -cell * 0.2, cell * 0.12, cell * 0.4);
      g.fillRect(cell * 0.44, -cell * 0.2, cell * 0.12, cell * 0.4);
      if (t === "/") {
        g.translate(-cell * 0.44, cell * 0.12);
        g.rotate(Math.PI / 2.3);
        g.translate(cell * 0.44, 0);
      }
      if (doorImg) g.drawImage(doorImg, -cell * 0.46, -cell * 0.14, cell * 0.92, cell * 0.28);
      else {
        g.fillStyle = "#7b5330";
        g.fillRect(-cell * 0.46, -cell * 0.13, cell * 0.92, cell * 0.26);
      }
      g.restore();
    }

  // ── 5. props ──
  const decor = [...(m.decor ?? []), ...autoDecor(m)];
  const drawOne = (d: MapDecor) => {
    // Terrain repainted by the DM wins: no table on a square that's floor again, no canopy without a tree.
    const under = at(Math.floor(d.x), Math.floor(d.y));
    if ((DECOR_SOLID.has(d.k) && under !== "o") || (d.k.startsWith("tree-") && under !== "T")) return;
    if (under === "#" || under === " ") return;
    const key = ALIAS[d.k] ?? d.k;
    if (d.k === "bar-counter") return barCounter(g, d, cell);
    if (d.k === "torch") return sconce(g, d, cell);
    if (d.k === "tree-pine") return drawPine(g, d, cell, ART_W[d.k] ?? 2.2, st.ambient === "night");
    if (d.k === "stalagmite") return drawStalagmite(g, d, cell);
    const im = ready(PROP(key));
    const baseW = ART_W[d.k] ?? DECOR_SIZE[d.k]?.[0] ?? 1;
    const w = (d.w ?? baseW) * cell;
    if (!im) return fallbackProp(g, d, cell);
    const h = d.h ? d.h * cell : (w * im.naturalHeight) / im.naturalWidth;
    g.save();
    g.translate(d.x * cell, d.y * cell);
    if (d.r) g.rotate((d.r * Math.PI) / 180);
    const flat = (d.z ?? 1) === 0;
    const tall = d.k.startsWith("tree-") || d.k === "statue" || d.k === "pillar" || d.k === "tent" || d.k === "market-stall" || d.k === "wagon";
    if (!flat) {
      // Shadow offset stays down-right in world space, whatever the rotation.
      const a = -((d.r ?? 0) * Math.PI) / 180;
      const k = (tall ? 0.16 : 0.07) * cell;
      g.shadowColor = `rgba(0,0,0,${tall ? 0.55 : 0.6})`;
      g.shadowBlur = (tall ? 0.22 : 0.08) * cell;
      g.shadowOffsetX = (Math.cos(a) * 1 - Math.sin(a) * 1.4) * k;
      g.shadowOffsetY = (Math.sin(a) * 1 + Math.cos(a) * 1.4) * k;
    } else g.globalAlpha = d.k === "blood-stain" ? 0.8 : d.k === "cobweb" ? 0.7 : 0.95;
    g.drawImage(im, -w / 2, -h / 2, w, h);
    g.restore();
  };
  for (const d of decor) if ((d.z ?? 1) < 2) drawOne(d);
  // Canopies: drawn after ground props, slightly translucent at the rim is handled by the art.
  for (const d of decor) if ((d.z ?? 1) === 2) drawOne(d);

  // ── 6. lighting ──
  light(g, m, st, decor, cell, W, H);
  if (typeof window !== "undefined") (window as any).__tfPaintMs = Math.round(performance.now() - t0);
  return { canvas: c, cell, complete: true };
}

const solid4 = (t: TerrainChar) => t === "#" || t === " ";

/** Props for squares painted by hand (or older maps) that have no decor of their own. */
function autoDecor(m: BattleMap): MapDecor[] {
  const covered = new Set<string>();
  const trees = new Set<string>();
  const solids: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const d of m.decor ?? []) {
    if (d.k.startsWith("tree-")) trees.add(`${Math.floor(d.x)},${Math.floor(d.y)}`);
    if (!DECOR_SOLID.has(d.k) && d.k !== "bar-counter") continue;
    const [fw, fh] = DECOR_SIZE[d.k] ?? [1, 1];
    let len = d.w ?? fw, dep = d.h ?? (d.w ? fh * (d.w / fw) : fh);
    if ((d.r ?? 0) % 180) [len, dep] = [dep, len];
    solids.push({ x0: d.x - len / 2 - 0.25, x1: d.x + len / 2 + 0.25, y0: d.y - dep / 2 - 0.25, y1: d.y + dep / 2 + 0.25 });
  }
  for (let y = 0; y < m.rows; y++)
    for (let x = 0; x < m.cols; x++)
      if (terrainAt(m, x, y) === "o" && solids.some((r) => x + 0.5 >= r.x0 && x + 0.5 <= r.x1 && y + 0.5 >= r.y0 && y + 0.5 <= r.y1)) covered.add(`${x},${y}`);
  const out: MapDecor[] = [];
  const keys = autoProps(m);
  for (let y = 0; y < m.rows; y++)
    for (let x = 0; x < m.cols; x++) {
      const t = terrainAt(m, x, y);
      const h = hash32(`${m.id}${x},${y}`);
      if (t === "o" && !covered.has(`${x},${y}`)) out.push({ k: keys[h % keys.length], x: x + 0.5, y: y + 0.5, r: (h >> 8) % 360, w: keys[h % keys.length].includes("stack") ? 1 : undefined, z: 1 });
      if (t === "T" && !trees.has(`${x},${y}`)) out.push({ k: "tree-oak", x: x + 0.5, y: y + 0.5, r: (h >> 8) % 360, w: 2 + ((h >> 4) % 6) / 10, z: 2 });
    }
  return out;
}

function barCounter(g: CanvasRenderingContext2D, d: MapDecor, cell: number) {
  const w = (d.w ?? 4) * cell, h = (d.h ?? 1) * cell * 0.82;
  g.save();
  g.translate(d.x * cell, d.y * cell);
  if (d.r) g.rotate((d.r * Math.PI) / 180);
  g.shadowColor = "rgba(0,0,0,0.6)";
  g.shadowBlur = cell * 0.14;
  g.shadowOffsetY = cell * 0.06;
  g.fillStyle = "#3a2414";
  rr(g, -w / 2, -h / 2, w, h, cell * 0.12);
  g.fill();
  g.shadowColor = "transparent";
  g.fillStyle = pat(g, "floor-wood-b", 2 * cell);
  rr(g, -w / 2 + cell * 0.06, -h / 2 + cell * 0.06, w - cell * 0.12, h - cell * 0.12, cell * 0.08);
  g.fill();
  const gr = g.createLinearGradient(0, -h / 2, 0, h / 2);
  gr.addColorStop(0, "rgba(255,220,160,0.28)");
  gr.addColorStop(0.5, "rgba(255,220,160,0.05)");
  gr.addColorStop(1, "rgba(0,0,0,0.25)");
  g.fillStyle = gr;
  g.fill();
  g.strokeStyle = "rgba(20,10,4,0.8)";
  g.lineWidth = cell * 0.03;
  g.stroke();
  // A few mugs and a rag.
  for (let i = 0; i < Math.floor(w / cell); i++) {
    const x = -w / 2 + (i + 0.5) * cell + (((i * 37) % 7) - 3) * cell * 0.04;
    if ((i * 5) % 3 === 2) continue;
    g.fillStyle = "#5a5651";
    g.beginPath();
    g.arc(x, -h * 0.12, cell * 0.075, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#3b2208";
    g.beginPath();
    g.arc(x, -h * 0.12, cell * 0.05, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

/** Wall torch: iron bracket on the wall edge with a bright flame (the decor sits flush with the wall). */
function sconce(g: CanvasRenderingContext2D, d: MapDecor, cell: number) {
  g.save();
  g.translate(d.x * cell, d.y * cell);
  g.rotate(((d.r ?? 0) * Math.PI) / 180);
  // Wall is "up" (-y) at rotation 0.
  g.shadowColor = "rgba(0,0,0,0.6)";
  g.shadowBlur = cell * 0.06;
  g.fillStyle = "#1d1b1a";
  g.fillRect(-cell * 0.05, -cell * 0.3, cell * 0.1, cell * 0.24);
  g.beginPath();
  g.arc(0, -cell * 0.04, cell * 0.11, 0, Math.PI * 2);
  g.fill();
  g.shadowColor = "transparent";
  const fl = g.createRadialGradient(0, -cell * 0.05, 0, 0, -cell * 0.05, cell * 0.2);
  fl.addColorStop(0, "rgba(255,250,220,1)");
  fl.addColorStop(0.3, "rgba(255,200,90,0.95)");
  fl.addColorStop(0.7, "rgba(255,110,30,0.5)");
  fl.addColorStop(1, "rgba(255,80,20,0)");
  g.fillStyle = fl;
  g.beginPath();
  g.arc(0, -cell * 0.05, cell * 0.2, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function fallbackProp(g: CanvasRenderingContext2D, d: MapDecor, cell: number) {
  const [fw, fh] = DECOR_SIZE[d.k] ?? [0.8, 0.8];
  g.save();
  g.translate(d.x * cell, d.y * cell);
  if (d.r) g.rotate((d.r * Math.PI) / 180);
  g.shadowColor = "rgba(0,0,0,0.5)";
  g.shadowBlur = cell * 0.1;
  g.fillStyle = d.k.startsWith("tree-") || d.k.startsWith("bush") ? "#2f4a22" : d.k.includes("boulder") || d.k.includes("rock") ? "#6d675e" : "#6e4a2a";
  rr(g, (-fw * cell) / 2, (-fh * cell) / 2, fw * cell, fh * cell, Math.min(fw, fh) * cell * 0.3);
  g.fill();
  g.restore();
}

/** Flat colours for the quick first frame while textures load. */
function quickFeatures(g: CanvasRenderingContext2D, m: BattleMap, cell: number) {
  for (let y = 0; y < m.rows; y++)
    for (let x = 0; x < m.cols; x++) {
      const t = terrainAt(m, x, y);
      const col = t === " " ? "#100c09" : t === "#" ? "#3a332b" : t === "~" ? "#2f5566" : t === "=" ? "#7a6446" : t === "T" ? "#2f4a22" : t === "o" ? "#5d4123" : t === "^" ? "#4a4034" : null;
      if (!col) continue;
      g.fillStyle = col;
      g.fillRect(x * cell, y * cell, cell, cell);
    }
  return g.canvas;
}

const AMBIENT: Record<string, { color: string; a: number; glow: number } | null> = {
  dark: { color: "8,7,14", a: 0.4, glow: 0.3 },
  indoor: { color: "26,14,6", a: 0.3, glow: 0.26 },
  night: { color: "8,16,40", a: 0.58, glow: 0.34 },
  dusk: { color: "70,32,20", a: 0.16, glow: 0.18 },
  day: null,
};

function light(g: CanvasRenderingContext2D, m: BattleMap, st: MapStyle, decor: MapDecor[], cell: number, W: number, H: number) {
  const amb = AMBIENT[st.ambient];
  const lights = decor.filter((d) => DECOR_LIGHT[d.k]).map((d) => ({ d, ...DECOR_LIGHT[d.k] }));
  if (st.ambient === "day") {
    // Gentle warm sun and cooler shade for depth.
    const gr = g.createLinearGradient(0, 0, W, H);
    gr.addColorStop(0, "rgba(255,236,190,0.10)");
    gr.addColorStop(1, "rgba(20,30,60,0.10)");
    g.save();
    g.globalCompositeOperation = "soft-light";
    g.fillStyle = gr;
    g.fillRect(0, 0, W, H);
    g.restore();
  }
  if (!amb && !lights.length) return;
  const dark = canvas(W, H);
  const dg = dark.getContext("2d")!;
  if (amb) {
    dg.fillStyle = `rgba(${amb.color},${amb.a})`;
    dg.fillRect(0, 0, W, H);
  }
  const glow = canvas(W, H);
  const gg = glow.getContext("2d")!;
  for (const L of lights) {
    const r = (L.ft / 5) * cell;
    const cx = L.d.x * cell, cy = L.d.y * cell;
    const tx = Math.floor(L.d.x), ty = Math.floor(L.d.y);
    // Line-of-sight mask so light stops at walls (1 px per square, smoothed).
    const vis = visibleCells(m, Math.max(0, Math.min(m.cols - 1, tx)), Math.max(0, Math.min(m.rows - 1, ty)), L.ft + 5);
    const mk = canvas(m.cols + 2, m.rows + 2);
    const mg = mk.getContext("2d")!;
    mg.fillStyle = "#fff";
    for (const v of vis) mg.fillRect(v.x + 1, v.y + 1, 1, 1);
    // Walls bordering a lit square catch the light too.
    for (const v of vis)
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (terrainAt(m, v.x + dx, v.y + dy) === "#") mg.fillRect(v.x + dx + 1, v.y + dy + 1, 1, 1);
    // Work in the light's bounding box only.
    const bx = Math.floor(cx - r), by = Math.floor(cy - r), bs = Math.ceil(r * 2);
    const pool = canvas(bs, bs);
    const pg = pool.getContext("2d")!;
    const rg = pg.createRadialGradient(cx - bx, cy - by, 0, cx - bx, cy - by, r);
    rg.addColorStop(0, "rgba(255,255,255,1)");
    rg.addColorStop(0.45, "rgba(255,255,255,0.6)");
    rg.addColorStop(1, "rgba(255,255,255,0)");
    pg.fillStyle = rg;
    pg.fillRect(0, 0, bs, bs);
    pg.globalCompositeOperation = "destination-in";
    pg.imageSmoothingEnabled = true;
    pg.drawImage(mk, -cell - bx, -cell - by, (m.cols + 2) * cell, (m.rows + 2) * cell);
    dg.globalCompositeOperation = "destination-out";
    dg.drawImage(pool, bx, by);
    // Tinted glow.
    pg.globalCompositeOperation = "source-in";
    pg.fillStyle = `rgb(${L.tint})`;
    pg.fillRect(0, 0, bs, bs);
    gg.globalAlpha = amb?.glow ?? 0.22;
    gg.drawImage(pool, bx, by);
  }
  g.drawImage(dark, 0, 0);
  g.save();
  g.globalCompositeOperation = "screen";
  g.drawImage(glow, 0, 0);
  g.restore();
}
