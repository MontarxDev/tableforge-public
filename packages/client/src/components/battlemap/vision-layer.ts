import { CELL_FT, hasLineOfSight, tokenLight, type BattleMap, type MapToken } from "@tableforge/shared";

/**
 * Per-viewer light and vision on top of the painted base (players' / table views):
 *  - squares seen only through darkvision are drawn in shades of gray (SRD: darkness seen as dim,
 *    no colour) — a desaturated copy of the base masked to those squares;
 *  - dim light (and gray darkvision) gets a cool dark tint; bright light none;
 *  - carried lights (torches, lanterns, the Light cantrip) cast a warm, wall-masked glow.
 * Masks are one pixel per square scaled up with smoothing, so edges stay soft. Everything is cached
 * by the sight rows, so it only rebuilds when someone moves or a light changes.
 */

const mk = (w: number, h: number) => {
  const c = document.createElement("canvas");
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return c;
};

const grayCache = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
/** A desaturated, slightly darkened copy of the base (no ctx.filter: works in Safari too). */
function grayOf(base: HTMLCanvasElement) {
  let c = grayCache.get(base);
  if (c) return c;
  c = mk(base.width, base.height);
  const g = c.getContext("2d")!;
  g.drawImage(base, 0, 0);
  g.globalCompositeOperation = "saturation";
  g.fillStyle = "#808080";
  g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = "multiply";
  g.fillStyle = "rgb(150,156,170)";
  g.fillRect(0, 0, c.width, c.height);
  grayCache.set(base, c);
  return c;
}

/** 1 px per square (+1 border) mask from the sight rows. */
function cellMask(m: BattleMap, alpha: (v: string) => number, rgb: [number, number, number]) {
  const c = mk(m.cols + 2, m.rows + 2);
  const g = c.getContext("2d")!;
  const data = g.createImageData(c.width, c.height);
  const sight = m.fog.sight!;
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const yy = Math.min(m.rows - 1, Math.max(0, y - 1)),
        xx = Math.min(m.cols - 1, Math.max(0, x - 1));
      const i = (y * c.width + x) * 4;
      data.data[i] = rgb[0];
      data.data[i + 1] = rgb[1];
      data.data[i + 2] = rgb[2];
      data.data[i + 3] = Math.round(255 * alpha(sight[yy]?.[xx] ?? "0"));
    }
  g.putImageData(data, 0, 0);
  return c;
}

let grayKey = "";
let grayLayer: HTMLCanvasElement | null = null;
/** The gray (darkvision-only) squares of the base, ready to draw over it. */
export function darkvisionLayer(m: BattleMap, base: HTMLCanvasElement, cell: number): HTMLCanvasElement | null {
  const sight = m.fog.sight;
  if (!sight || !sight.some((r) => r.includes("3"))) return null;
  const key = `${m.id}|${base.width}x${base.height}|${sight.join("")}`;
  if (key === grayKey && grayLayer) return grayLayer;
  const c = mk(base.width, base.height);
  const g = c.getContext("2d")!;
  g.drawImage(grayOf(base), 0, 0);
  g.globalCompositeOperation = "destination-in";
  g.imageSmoothingEnabled = true;
  g.drawImage(cellMask(m, (v) => (v === "3" ? 1 : 0), [255, 255, 255]), -cell, -cell, (m.cols + 2) * cell, (m.rows + 2) * cell);
  grayKey = key;
  grayLayer = c;
  return c;
}

let tintKey = "";
let tint: HTMLCanvasElement | null = null;
/** Dim light / darkvision tint (drawn over terrain and tokens). */
export function dimLayer(m: BattleMap): HTMLCanvasElement | null {
  const sight = m.fog.sight;
  if (!sight || !sight.some((r) => /[13]/.test(r))) return null;
  const key = `${m.id}|${sight.join("")}`;
  if (key === tintKey && tint) return tint;
  tint = cellMask(m, (v) => (v === "1" ? 0.3 : v === "3" ? 0.34 : 0), [6, 8, 18]);
  tintKey = key;
  return tint;
}

let glowKey = "";
let glow: HTMLCanvasElement | null = null;
/** Warm glow from lights tokens carry, stopped by walls (4 px per square, smoothed). */
export function carriedLightLayer(m: BattleMap): HTMLCanvasElement | null {
  const lit = m.tokens.filter((t) => tokenLight(m, t));
  if (!lit.length) return null;
  const key = `${m.id}|${m.tiles.join("")}|${lit.map((t) => `${t.x},${t.y},${JSON.stringify(tokenLight(m, t))}`).join(";")}`;
  if (key === glowKey && glow) return glow;
  const S = 4;
  const c = mk(m.cols * S, m.rows * S);
  const g = c.getContext("2d")!;
  const data = g.createImageData(c.width, c.height);
  for (const t of lit as MapToken[]) {
    const L = tokenLight(m, t)!;
    const R = (L.bright + L.dim) / CELL_FT;
    const sx = t.x + (t.size || 1) / 2,
      sy = t.y + (t.size || 1) / 2;
    const ox = Math.floor(sx - 0.5),
      oy = Math.floor(sy - 0.5);
    for (let y = Math.max(0, Math.floor(sy - R)); y < Math.min(m.rows, Math.ceil(sy + R)); y++)
      for (let x = Math.max(0, Math.floor(sx - R)); x < Math.min(m.cols, Math.ceil(sx + R)); x++) {
        if ((x !== ox || y !== oy) && !hasLineOfSight(m, ox, oy, x, y)) continue;
        for (let py = 0; py < S; py++)
          for (let px = 0; px < S; px++) {
            const d = Math.hypot(x + (px + 0.5) / S - sx, y + (py + 0.5) / S - sy) * CELL_FT;
            if (d > L.bright + L.dim) continue;
            // Full warmth inside bright light, fading through the dim ring.
            const k = d <= L.bright ? 1 - 0.35 * (d / Math.max(1, L.bright)) : 0.65 * (1 - (d - L.bright) / Math.max(1, L.dim));
            const i = ((y * S + py) * c.width + x * S + px) * 4;
            const a = Math.min(255, data.data[i + 3] + Math.round(255 * k * 0.5));
            data.data[i] = 255;
            data.data[i + 1] = 168;
            data.data[i + 2] = 80;
            data.data[i + 3] = a;
          }
      }
  }
  g.putImageData(data, 0, 0);
  glowKey = key;
  glow = c;
  return c;
}

let rowsKey = "";
let rowsGlow: HTMLCanvasElement | null = null;
/**
 * Players' carried-light glow from the server's per-viewer `fog.glow` rows (warmth 0–9 per square,
 * already masked to what this viewer sees): no token positions involved, so an unseen torch-bearer
 * lights the squares you can see without giving away where they stand. Bilinear-upscaled at 4 px
 * per square for a soft falloff.
 */
export function glowRowsLayer(m: BattleMap): HTMLCanvasElement | null {
  const rows = m.fog.glow;
  if (!rows?.length) return null;
  const key = `${m.id}|${m.cols}x${m.rows}|${rows.join("")}`;
  if (key === rowsKey && rowsGlow) return rowsGlow;
  const S = 4;
  const c = mk(m.cols * S, m.rows * S);
  const g = c.getContext("2d")!;
  const data = g.createImageData(c.width, c.height);
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= m.cols || y >= m.rows ? 0 : Number(rows[y]?.[x] ?? 0) || 0);
  for (let y = 0; y < m.rows; y++)
    for (let x = 0; x < m.cols; x++) {
      const v0 = at(x, y);
      if (!v0) continue;
      for (let py = 0; py < S; py++)
        for (let px = 0; px < S; px++) {
          // Blend toward lit neighbours only (an unseen neighbour doesn't pull the edge to black).
          const fx = (px + 0.5) / S - 0.5,
            fy = (py + 0.5) / S - 0.5;
          const nx = x + Math.sign(fx),
            ny = y + Math.sign(fy);
          const vx = at(nx, y) || v0,
            vy = at(x, ny) || v0,
            vxy = at(nx, ny) || v0;
          const ax = Math.abs(fx),
            ay = Math.abs(fy);
          const v = v0 * (1 - ax) * (1 - ay) + vx * ax * (1 - ay) + vy * (1 - ax) * ay + vxy * ax * ay;
          const i = ((y * S + py) * c.width + x * S + px) * 4;
          data.data[i] = 255;
          data.data[i + 1] = 168;
          data.data[i + 2] = 80;
          data.data[i + 3] = Math.round(255 * Math.min(1, v / 9) * 0.5);
        }
    }
  g.putImageData(data, 0, 0);
  rowsKey = key;
  rowsGlow = c;
  return c;
}
