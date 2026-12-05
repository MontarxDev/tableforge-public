import { paintBase } from "./paint";
import { drawWorldOver, drawWorldUnder } from "./world-layer";
import { carriedLightLayer, darkvisionLayer, dimLayer, glowRowsLayer } from "./vision-layer";
import { layoutLabels, type LabelItem } from "./labels";
import { CELL_FT, conditionMark, footprint, hpStatus, isMagicalDarkness, templateCells, terrainAt, type AreaTemplate, type BattleMap, type MapBiome, type MapToken, type TerrainChar } from "@tableforge/shared";

/**
 * Canvas2D battle-map renderer. A static base layer (painterly tiles generated with
 * grok-imagine-image-2.0, see scripts/battlemap/generate-tiles.mjs) is rendered once per terrain
 * change; grid, templates, tokens, fog and tool previews are drawn per frame on top.
 */

const TILE_ROOT = "/battlemap/tiles";
const imgCache = new Map<string, HTMLImageElement>();
const waiting = new Map<string, Set<() => void>>();

/** Returns the image if it is ready; otherwise starts loading it and calls onLoad when it is. */
export function img(url: string | null | undefined, onLoad?: () => void): HTMLImageElement | null {
  if (!url) return null;
  let im = imgCache.get(url);
  if (!im) {
    im = new Image();
    im.decoding = "async";
    if (/^https?:/.test(url)) im.crossOrigin = "anonymous";
    imgCache.set(url, im);
    const done = () => {
      waiting.get(url)?.forEach((f) => f());
      waiting.delete(url);
    };
    im.onload = done;
    im.onerror = done;
    im.src = url;
  }
  if (im.complete && im.naturalWidth > 0) return im;
  if (onLoad && !(im.complete && im.naturalWidth === 0)) {
    if (!waiting.has(url)) waiting.set(url, new Set());
    waiting.get(url)!.add(onLoad);
  }
  return null;
}

type TileSet = { floor: string; wall: string; diff: string; road: string; water: string; canopy: string; obstacle: "rock" | "wood" | "crate"; floorColor: string; wallColor: string };
const T = (n: string) => `${TILE_ROOT}/${n}.webp`;
export const BIOME_TILES: Record<MapBiome, TileSet> = {
  dungeon: { floor: T("stone-floor"), wall: T("stone-wall"), diff: T("rubble"), road: T("cobbles"), water: T("water"), canopy: T("canopy"), obstacle: "crate", floorColor: "#6d6355", wallColor: "#3c342b" },
  cave: { floor: T("cave-floor"), wall: T("cave-wall"), diff: T("rubble"), road: T("dirt-road"), water: T("water"), canopy: T("canopy"), obstacle: "rock", floorColor: "#5d5244", wallColor: "#2e2720" },
  forest: { floor: T("grass"), wall: T("cave-wall"), diff: T("undergrowth"), road: T("dirt-road"), water: T("water"), canopy: T("canopy"), obstacle: "rock", floorColor: "#4f6a33", wallColor: "#3a352c" },
  road: { floor: T("grass"), wall: T("cave-wall"), diff: T("undergrowth"), road: T("dirt-road"), water: T("water"), canopy: T("canopy"), obstacle: "rock", floorColor: "#5a7038", wallColor: "#3a352c" },
  tavern: { floor: T("wood-planks"), wall: T("timber-wall"), diff: T("rubble"), road: T("cobbles"), water: T("water"), canopy: T("canopy"), obstacle: "wood", floorColor: "#7a5634", wallColor: "#3b2a1a" },
  city: { floor: T("cobbles"), wall: T("stone-wall"), diff: T("rubble"), road: T("dirt-road"), water: T("water"), canopy: T("canopy"), obstacle: "crate", floorColor: "#77705f", wallColor: "#433c33" },
  plain: { floor: T("grass"), wall: T("cave-wall"), diff: T("undergrowth"), road: T("dirt-road"), water: T("water"), canopy: T("canopy"), obstacle: "rock", floorColor: "#5d7339", wallColor: "#3a352c" },
};

export const baseCellPx = (m: Pick<BattleMap, "cols" | "rows">) => Math.max(20, Math.min(64, Math.floor(4096 / Math.max(m.cols, m.rows))));

export type Base = { canvas: HTMLCanvasElement; cell: number; complete: boolean; key: string };

export function baseKey(m: BattleMap) {
  return `${m.id}|${m.cols}x${m.rows}|${m.biome}|${m.tiles.join("")}|${m.decor?.length ?? 0}:${m.decor ? JSON.stringify(m.decor).length : 0}|${m.style ? JSON.stringify(m.style) : ""}|${m.image ? `${m.image.url}|${m.image.cellPx}|${m.image.offsetX}|${m.image.offsetY}|${m.image.opacity}` : ""}|${m.showTerrain ? 1 : 0}|${m.lighting ?? ""}`;
}

function pattern(g: CanvasRenderingContext2D, url: string, cell: number, onLoad: () => void): CanvasPattern | null {
  const im = img(url, onLoad);
  if (!im) return null;
  const p = g.createPattern(im, "repeat");
  if (!p) return null;
  const s = (cell * 2) / im.naturalWidth; // one tile covers 2×2 squares
  p.setTransform(new DOMMatrix([s, 0, 0, s, 0, 0]));
  return p;
}

/** Render the static terrain layer. `complete` is false while tile images are still loading. */
export function renderBase(m: BattleMap, onAssetLoad: () => void): Base {
  // Generated / painted maps get the full painted renderer; image maps keep the overlay renderer below.
  if (!m.image) {
    const p = paintBase(m, onAssetLoad);
    return { canvas: p.canvas, cell: p.cell, complete: p.complete, key: baseKey(m) };
  }
  const cell = baseCellPx(m);
  const c = document.createElement("canvas");
  c.width = m.cols * cell;
  c.height = m.rows * cell;
  const g = c.getContext("2d")!;
  const ts = BIOME_TILES[m.biome] ?? BIOME_TILES.dungeon;
  let complete = true;
  const pat = (url: string, fallback: string) => {
    const p = pattern(g, url, cell, onAssetLoad);
    if (!p) complete = false;
    return p ?? fallback;
  };
  const P = {
    floor: pat(ts.floor, ts.floorColor),
    wall: pat(ts.wall, ts.wallColor),
    diff: pat(ts.diff, "#5b4b36"),
    road: pat(ts.road, "#7a6446"),
    water: pat(ts.water, "#2f5566"),
    canopy: pat(ts.canopy, "#2f4a22"),
  };
  const at = (x: number, y: number): TerrainChar => terrainAt(m, x, y);
  const imageMode = Boolean(m.image);
  const showTerrain = !imageMode || m.showTerrain;

  if (imageMode && m.image) {
    const im = img(m.image.url, onAssetLoad);
    g.fillStyle = "#15100b";
    g.fillRect(0, 0, c.width, c.height);
    if (im) {
      const s = cell / m.image.cellPx;
      g.globalAlpha = m.image.opacity ?? 1;
      g.drawImage(im, -m.image.offsetX * s, -m.image.offsetY * s, im.naturalWidth * s, im.naturalHeight * s);
      g.globalAlpha = 1;
    } else complete = false;
  }

  if (showTerrain) {
    const alpha = imageMode ? 0.55 : 1;
    g.globalAlpha = alpha;
    // Pass 1: ground.
    for (let y = 0; y < m.rows; y++)
      for (let x = 0; x < m.cols; x++) {
        const t = at(x, y);
        if (t === " ") {
          if (!imageMode) {
            g.fillStyle = "#120d09";
            g.fillRect(x * cell, y * cell, cell, cell);
          }
          continue;
        }
        if (imageMode && t !== "#" && t !== "~") continue;
        g.fillStyle = t === "#" ? P.wall : t === "~" ? P.water : t === "=" ? P.road : P.floor;
        g.fillRect(x * cell, y * cell, cell, cell);
        if (t === ",") {
          g.save();
          g.globalAlpha = alpha * 0.9;
          g.fillStyle = P.diff;
          g.fillRect(x * cell, y * cell, cell, cell);
          g.restore();
        }
      }
    // Pass 2: wall shading (inner edge + drop shadow onto the floor below / right).
    for (let y = 0; y < m.rows; y++)
      for (let x = 0; x < m.cols; x++) {
        const t = at(x, y);
        if (t !== "#") continue;
        const X = x * cell,
          Y = y * cell;
        const open = (dx: number, dy: number) => {
          const n = at(x + dx, y + dy);
          return n !== "#" && n !== " ";
        };
        g.fillStyle = "rgba(0,0,0,0.35)";
        if (open(0, 1)) {
          g.fillRect(X, Y + cell * 0.86, cell, cell * 0.14);
          const gr = g.createLinearGradient(0, Y + cell, 0, Y + cell * 1.45);
          gr.addColorStop(0, "rgba(0,0,0,0.5)");
          gr.addColorStop(1, "rgba(0,0,0,0)");
          g.fillStyle = gr;
          g.fillRect(X, Y + cell, cell, cell * 0.45);
        }
        if (open(1, 0)) {
          const gr = g.createLinearGradient(X + cell, 0, X + cell * 1.35, 0);
          gr.addColorStop(0, "rgba(0,0,0,0.38)");
          gr.addColorStop(1, "rgba(0,0,0,0)");
          g.fillStyle = gr;
          g.fillRect(X + cell, Y, cell * 0.35, cell);
        }
        g.fillStyle = "rgba(255,240,210,0.10)";
        if (open(0, -1)) g.fillRect(X, Y, cell, cell * 0.08);
        g.fillStyle = "rgba(0,0,0,0.25)";
        if (open(-1, 0)) g.fillRect(X, Y, cell * 0.07, cell);
      }
    g.globalAlpha = 1;
  }

  // Pass 3: features (doors, obstacles, trees) — drawn even on image maps when terrain is shown.
  for (let y = 0; y < m.rows; y++)
    for (let x = 0; x < m.cols; x++) {
      const t = at(x, y);
      const X = x * cell,
        Y = y * cell;
      if ((t === "+" || t === "/") && showTerrain) {
        const horiz = at(x - 1, y) === "#" || at(x + 1, y) === "#";
        g.save();
        g.translate(X + cell / 2, Y + cell / 2);
        if (!horiz) g.rotate(Math.PI / 2);
        if (t === "+") {
          g.fillStyle = "rgba(0,0,0,0.4)";
          g.fillRect(-cell * 0.5, -cell * 0.14 + 3, cell, cell * 0.3);
          const gr = g.createLinearGradient(0, -cell * 0.15, 0, cell * 0.15);
          gr.addColorStop(0, "#9a6a3a");
          gr.addColorStop(1, "#5e3c1d");
          g.fillStyle = gr;
          g.fillRect(-cell * 0.5, -cell * 0.15, cell, cell * 0.3);
          g.strokeStyle = "#2c1a0b";
          g.lineWidth = Math.max(1, cell / 32);
          g.strokeRect(-cell * 0.5, -cell * 0.15, cell, cell * 0.3);
          for (const k of [-0.25, 0, 0.25]) {
            g.beginPath();
            g.moveTo(cell * k, -cell * 0.15);
            g.lineTo(cell * k, cell * 0.15);
            g.stroke();
          }
          g.fillStyle = "#c9a35a";
          g.beginPath();
          g.arc(cell * 0.33, 0, cell * 0.04, 0, Math.PI * 2);
          g.fill();
        } else {
          // Open door: swung against the frame.
          g.fillStyle = "#3a2410";
          g.fillRect(-cell * 0.5, -cell * 0.08, cell * 0.1, cell * 0.16);
          g.rotate(-Math.PI / 2.4);
          g.fillStyle = "#8a5d31";
          g.fillRect(-cell * 0.5, -cell * 0.06, cell * 0.85, cell * 0.12);
        }
        g.restore();
      }
      if (t === "o" && showTerrain) {
        const pad = cell * 0.14;
        g.fillStyle = "rgba(0,0,0,0.4)";
        roundRect(g, X + pad + cell * 0.05, Y + pad + cell * 0.08, cell - pad * 2, cell - pad * 2, cell * 0.16);
        g.fill();
        const gr = g.createLinearGradient(X, Y, X + cell, Y + cell);
        if (ts.obstacle === "rock") (gr.addColorStop(0, "#8b847a"), gr.addColorStop(1, "#4a443c"));
        else if (ts.obstacle === "wood") (gr.addColorStop(0, "#a0703f"), gr.addColorStop(1, "#5a3a1c"));
        else (gr.addColorStop(0, "#9b7748"), gr.addColorStop(1, "#5d4123"));
        g.fillStyle = gr;
        if (ts.obstacle === "wood") {
          g.beginPath();
          g.arc(X + cell / 2, Y + cell / 2, cell * 0.36, 0, Math.PI * 2);
        } else roundRect(g, X + pad, Y + pad, cell - pad * 2, cell - pad * 2, ts.obstacle === "rock" ? cell * 0.3 : cell * 0.06);
        g.fill();
        g.strokeStyle = "rgba(20,12,4,0.7)";
        g.lineWidth = Math.max(1, cell / 28);
        g.stroke();
        if (ts.obstacle === "crate") {
          g.beginPath();
          g.moveTo(X + pad, Y + pad);
          g.lineTo(X + cell - pad, Y + cell - pad);
          g.moveTo(X + cell - pad, Y + pad);
          g.lineTo(X + pad, Y + cell - pad);
          g.stroke();
        }
      }
    }
  // Trees last so canopies overlap their neighbours.
  for (let y = 0; y < m.rows; y++)
    for (let x = 0; x < m.cols; x++) {
      if (at(x, y) !== "T" || !showTerrain) continue;
      const cx = x * cell + cell / 2,
        cy = y * cell + cell / 2;
      const r = cell * (0.56 + (((x * 7 + y * 13) % 5) / 5) * 0.12);
      g.fillStyle = "rgba(0,0,0,0.35)";
      g.beginPath();
      g.arc(cx + cell * 0.12, cy + cell * 0.16, r, 0, Math.PI * 2);
      g.fill();
      g.save();
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.clip();
      g.fillStyle = P.canopy;
      g.fillRect(cx - r, cy - r, r * 2, r * 2);
      const gr = g.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
      gr.addColorStop(0, "rgba(255,255,200,0.12)");
      gr.addColorStop(1, "rgba(0,20,0,0.35)");
      g.fillStyle = gr;
      g.fillRect(cx - r, cy - r, r * 2, r * 2);
      g.restore();
    }
  return { canvas: c, cell, complete, key: baseKey(m) };
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// ───────────────────────────── fog ─────────────────────────────

const fogCache = new Map<string, HTMLCanvasElement>();
/**
 * Fog layer, one pixel per square (scaled up with smoothing for soft edges). Unexplored squares
 * are opaque for players (translucent for the DM). With line-of-sight fog, explored squares the
 * party can't see right now are dimmed: remembered terrain, no creatures.
 */
export function fogCanvas(m: BattleMap, isDm: boolean): HTMLCanvasElement | null {
  if (!m.fog.enabled) return null;
  const vis = m.fog.mode === "los" ? m.fog.visible : undefined;
  const key = `${m.id}|${isDm}|${m.cols}x${m.rows}|${m.fog.revealed.join("")}|${vis ? vis.join("") : "-"}`;
  const hit = fogCache.get(key);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = m.cols + 2;
  c.height = m.rows + 2;
  const g = c.getContext("2d")!;
  const data = g.createImageData(c.width, c.height);
  const a = isDm ? 150 : 255;
  const dim = isDm ? 70 : 150;
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const rev = m.fog.revealed[y - 1]?.[x - 1] === "1";
      const seen = !vis || vis[y - 1]?.[x - 1] === "1";
      const i = (y * c.width + x) * 4;
      data.data[i] = isDm ? 10 : 12;
      data.data[i + 1] = isDm ? 12 : 9;
      data.data[i + 2] = isDm ? 28 : 6;
      data.data[i + 3] = !rev ? a : seen ? 0 : dim;
    }
  g.putImageData(data, 0, 0);
  if (fogCache.size > 12) fogCache.delete(fogCache.keys().next().value as string);
  fogCache.set(key, c);
  return c;
}

// ───────────────────────────── per-frame scene ─────────────────────────────

export type View = { s: number; ox: number; oy: number };
export type Overlay = {
  isDm: boolean;
  meUserId: string | null;
  selectedId: string | null;
  dragToken?: { id: string; x: number; y: number } | null;
  path?: { cells: { x: number; y: number }[]; costFt: number; ok: boolean } | null;
  ruler?: { a: { x: number; y: number }; b: { x: number; y: number } } | null;
  preview?: AreaTemplate | null;
  rect?: { x0: number; y0: number; x1: number; y1: number; mode: "reveal" | "hide" | "room" } | null;
  paint?: { cells: { x: number; y: number }[]; terrain: string } | null;
  hover?: { x: number; y: number } | null;
  /** Combatant highlighted from the turn bar (linked hover). */
  hotCombatantId?: string | null;
  now: number;
  onAsset: () => void;
  cues?: { kind: string; x?: number; y?: number; name?: string; color?: string; preset?: string; at?: number; on?: boolean }[];
};

export const STATUS_COLOR = { healthy: "#58b368", bloodied: "#e3a33b", down: "#c8412f" } as const;
const KIND_COLOR: Record<string, string> = { pc: "#3a6ea5", monster: "#8e2f25", npc: "#6b5a2c", object: "#555" };

export function drawScene(g: CanvasRenderingContext2D, W: number, H: number, m: BattleMap, base: Base | null, v: View, o: Overlay) {
  const s = v.s;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = "#0e0a07";
  g.fillRect(0, 0, W, H);
  g.save();
  g.translate(v.ox, v.oy);
  if (base) {
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.drawImage(base.canvas, 0, 0, m.cols * s, m.rows * s);
  }
  // Light & vision (players / table screen): gray where only darkvision reaches, warm carried light.
  const sightOn = !o.isDm && m.fog.enabled && m.fog.mode === "los" && Boolean(m.fog.sight);
  if (base && sightOn) {
    const gray = darkvisionLayer(m, base.canvas, base.cell);
    if (gray) g.drawImage(gray, 0, 0, m.cols * s, m.rows * s);
  }
  // Players with line-of-sight fog get the server's masked glow rows (never token-centred: an
  // unseen holder's position must not leak); the DM and fog-free views draw from the tokens.
  const glow = sightOn ? glowRowsLayer(m) : !o.isDm && m.fog.enabled ? null : carriedLightLayer(m);
  if (glow) {
    g.save();
    g.globalCompositeOperation = "soft-light";
    g.imageSmoothingEnabled = true;
    g.drawImage(glow, 0, 0, m.cols * s, m.rows * s);
    g.globalCompositeOperation = "lighter";
    g.globalAlpha = 0.16;
    g.drawImage(glow, 0, 0, m.cols * s, m.rows * s);
    g.restore();
  }
  // Templates (cells + outline).
  const affected = new Set<string>();
  const tpls = [...m.templates, ...(o.preview ? [o.preview] : [])];
  for (const t of tpls) {
    const col = t.color ?? (t === o.preview ? "#ffb347" : "#ff7a2f");
    const cells = templateCells(m, t).filter((c) => m.tiles[c.y]?.[c.x] !== " ");
    const cellSet = new Set(cells.map((c) => `${c.x},${c.y}`));
    for (const tok of m.tokens) if (footprint(tok).some((p) => cellSet.has(`${p.x},${p.y}`))) affected.add(tok.id);
    if (isMagicalDarkness(t)) {
      // SRD magical darkness: an inky void, not a coloured spell area. Light inside it is already
      // zeroed by the vision engine; this is what the table sees of the sphere itself.
      g.save();
      g.fillStyle = "rgba(4,3,8,0.86)";
      for (const c of cells) g.fillRect(c.x * s, c.y * s, s, s);
      g.globalCompositeOperation = "source-over";
      g.fillStyle = "rgba(60,40,96,0.16)";
      for (const c of cells) if ((c.x * 7 + c.y * 13) % 5 === 0) g.fillRect(c.x * s + s * 0.2, c.y * s + s * 0.2, s * 0.6, s * 0.6);
      g.restore();
      drawTemplateOutline(g, t, s, "#4a3a6e", m);
      continue;
    }
    g.fillStyle = hexA(col, t === o.preview ? 0.32 : 0.24);
    for (const c of cells) g.fillRect(c.x * s, c.y * s, s, s);
    drawTemplateOutline(g, t, s, col, m);
  }
  // Grid.
  if (s >= 9) {
    g.save();
    if (!m.image) {
      // Subtle grid, only where creatures can stand (never across walls or solid rock).
      g.beginPath();
      for (let y = 0; y < m.rows; y++) {
        const row = m.tiles[y] ?? "";
        for (let x = 0; x < m.cols; x++) if (row[x] !== "#" && row[x] !== " ") g.rect(x * s, y * s, s, s);
      }
      g.clip();
    }
    g.strokeStyle = m.image && !m.showTerrain ? "rgba(255,255,255,0.22)" : `rgba(12,8,4,${s >= 28 ? 0.15 : 0.11})`;
    g.lineWidth = 1;
    g.beginPath();
    for (let x = 0; x <= m.cols; x++) {
      g.moveTo(Math.round(x * s) + 0.5, 0);
      g.lineTo(Math.round(x * s) + 0.5, m.rows * s);
    }
    for (let y = 0; y <= m.rows; y++) {
      g.moveTo(0, Math.round(y * s) + 0.5);
      g.lineTo(m.cols * s, Math.round(y * s) + 0.5);
    }
    g.stroke();
    g.restore();
  }
  // Paint preview.
  if (o.paint) {
    g.fillStyle = "rgba(255,220,120,0.35)";
    for (const c of o.paint.cells) g.fillRect(c.x * s, c.y * s, s, s);
  }
  // Reactive world: rooftops, hazards, prop states, fire.
  drawWorldUnder(g, m, s, o.now, o.isDm);
  // Movement path.
  if (o.path && o.path.cells.length) {
    g.strokeStyle = o.path.ok ? "rgba(120,220,255,0.9)" : "rgba(255,90,70,0.9)";
    g.lineWidth = Math.max(2, s * 0.08);
    g.setLineDash([s * 0.18, s * 0.12]);
    g.beginPath();
    o.path.cells.forEach((c, i) => (i ? g.lineTo((c.x + 0.5) * s, (c.y + 0.5) * s) : g.moveTo((c.x + 0.5) * s, (c.y + 0.5) * s)));
    g.stroke();
    g.setLineDash([]);
  }
  drawInk(g, m, s);
  drawPins(g, m, s);
  drawCues(g, s, o);
  // Tokens.
  const active = m.activeTokenId;
  const sorted = [...m.tokens].sort((a, b) => (a.id === o.selectedId ? 1 : 0) - (b.id === o.selectedId ? 1 : 0));
  const plates: LabelItem[] = [];
  for (const t of sorted) {
    const pos = o.dragToken?.id === t.id ? { x: o.dragToken.x, y: o.dragToken.y } : t;
    const mine = Boolean(o.meUserId && t.ownerUserId === o.meUserId);
    const plate = drawToken(g, t, pos.x, pos.y, s, { isDm: o.isDm, active: t.id === active, selected: t.id === o.selectedId, affected: affected.has(t.id), now: o.now, onAsset: o.onAsset, mine, ghost: o.dragToken?.id === t.id });
    if (o.hotCombatantId && t.combatantId === o.hotCombatantId) {
      const r = ((t.size || 1) * s) / 2;
      g.save();
      g.strokeStyle = "#ffffff";
      g.lineWidth = Math.max(2, s * 0.08);
      g.setLineDash([s * 0.18, s * 0.12]);
      g.beginPath();
      g.arc(pos.x * s + r, pos.y * s + r, r + s * 0.12, 0, Math.PI * 2);
      g.stroke();
      g.restore();
    }
    if (plate) plates.push({ ...plate, priority: mine ? 4 : t.id === active ? 3 : t.kind === "pc" ? 2 : t.kind === "monster" ? 1 : 0, full: t.id === o.selectedId });
  }
  // Elevation tabs, fresh stimuli, and (DM) what each enemy is up to.
  const at = new Map(o.dragToken ? [[o.dragToken.id, { x: o.dragToken.x, y: o.dragToken.y }]] : []);
  drawWorldOver(g, m, s, o.now, o.isDm, at);
  if (sightOn) {
    const dim = dimLayer(m);
    if (dim) {
      g.imageSmoothingEnabled = true;
      g.drawImage(dim, -s, -s, (m.cols + 2) * s, (m.rows + 2) * s);
    }
  }
  // Name plates after the dim layer (always legible), laid out so they never overlap.
  if (plates.length) {
    const fs = Math.max(10, Math.min(15, s * 0.22));
    g.save();
    g.font = `600 ${fs}px system-ui, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "top";
    const discs = sorted.map((t) => {
      const pos = o.dragToken?.id === t.id ? { x: o.dragToken.x, y: o.dragToken.y } : t;
      const n = t.size || 1;
      return { id: t.id, x: (pos.x + n * 0.07) * s, y: (pos.y + n * 0.07) * s, w: n * s * 0.86, h: n * s * 0.86 };
    });
    for (const p of layoutLabels(plates, { measure: (t) => g.measureText(t).width, h: fs + 4, discs })) {
      g.fillStyle = p.full ? "rgba(32,22,10,0.92)" : "rgba(15,10,6,0.78)";
      g.fillRect(p.x, p.y, p.w, p.h);
      if (p.full) {
        g.strokeStyle = "rgba(255,255,255,0.55)";
        g.lineWidth = 1;
        g.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
      }
      g.fillStyle = "#f6e9cf";
      g.fillText(p.text, p.x + p.w / 2, p.y + 2);
    }
    g.restore();
  }
  // DM: senses of the selected creature (darkvision violet, blindsight cyan, truesight gold) and its light.
  if (o.isDm && o.selectedId) {
    const t = m.tokens.find((k) => k.id === o.selectedId);
    if (t) {
      const cx = (t.x + (t.size || 1) / 2) * s,
        cy = (t.y + (t.size || 1) / 2) * s;
      const ring = (ft: number | undefined, col: string, dash: number[]) => {
        if (!ft) return;
        g.beginPath();
        g.arc(cx, cy, (ft / CELL_FT) * s, 0, Math.PI * 2);
        g.strokeStyle = col;
        g.lineWidth = Math.max(1.5, s * 0.04);
        g.setLineDash(dash);
        g.stroke();
        g.setLineDash([]);
      };
      ring(t.senses?.darkvision, "rgba(170,120,255,0.8)", [s * 0.2, s * 0.12]);
      ring(t.senses?.blindsight, "rgba(90,220,255,0.85)", [s * 0.1, s * 0.1]);
      ring(t.senses?.truesight, "rgba(255,210,90,0.9)", []);
    }
  }
  // DM: secret doors (violet = not yet found, green = found).
  if (o.isDm && m.secrets?.length && s >= 8) {
    for (const sd of m.secrets) {
      const x = sd.x * s,
        y = sd.y * s;
      g.save();
      g.setLineDash([s * 0.12, s * 0.08]);
      g.lineWidth = Math.max(1.5, s * 0.05);
      g.strokeStyle = sd.found ? "rgba(120,220,140,0.95)" : "rgba(200,140,255,0.95)";
      g.strokeRect(x + s * 0.08, y + s * 0.08, s * 0.84, s * 0.84);
      g.setLineDash([]);
      g.fillStyle = g.strokeStyle;
      g.font = `700 ${Math.max(9, s * 0.42)}px Georgia, serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText("S", x + s / 2, y + s / 2 + 1);
      g.restore();
    }
  }
  // Fog (soft edges: one pixel per square, scaled up with smoothing).
  const fog = fogCanvas(m, o.isDm);
  if (fog) {
    g.imageSmoothingEnabled = true;
    g.drawImage(fog, -s, -s, (m.cols + 2) * s, (m.rows + 2) * s);
  }
  // DM reveal / hide rectangle.
  if (o.rect) {
    const x = Math.min(o.rect.x0, o.rect.x1),
      y = Math.min(o.rect.y0, o.rect.y1);
    const w = Math.abs(o.rect.x1 - o.rect.x0) + 1,
      h = Math.abs(o.rect.y1 - o.rect.y0) + 1;
    g.fillStyle = o.rect.mode === "reveal" ? "rgba(255,230,160,0.25)" : "rgba(10,10,30,0.45)";
    g.fillRect(x * s, y * s, w * s, h * s);
    g.strokeStyle = o.rect.mode === "reveal" ? "#ffd27a" : "#8aa0ff";
    g.lineWidth = 2;
    g.strokeRect(x * s, y * s, w * s, h * s);
  }
  // Ruler.
  if (o.ruler) {
    const { a, b } = o.ruler;
    const ft = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) * CELL_FT;
    const ax = (a.x + 0.5) * s,
      ay = (a.y + 0.5) * s,
      bx = (b.x + 0.5) * s,
      by = (b.y + 0.5) * s;
    g.strokeStyle = "#ffe08a";
    g.lineWidth = Math.max(2, s * 0.07);
    g.beginPath();
    g.moveTo(ax, ay);
    g.lineTo(bx, by);
    g.stroke();
    for (const [x, y] of [
      [ax, ay],
      [bx, by],
    ]) {
      g.beginPath();
      g.arc(x, y, Math.max(3, s * 0.1), 0, Math.PI * 2);
      g.fillStyle = "#ffe08a";
      g.fill();
    }
    label(g, `${ft} ft`, bx, by - s * 0.55, Math.max(12, s * 0.32));
  }
  if (o.path && o.path.cells.length > 1) {
    const last = o.path.cells[o.path.cells.length - 1];
    label(g, `${o.path.costFt} ft${o.path.ok ? "" : " ✕"}`, (last.x + 0.5) * s, (last.y - 0.25) * s, Math.max(12, s * 0.3));
  }
  if (o.preview) {
    const t = o.preview;
    label(g, `${t.label ? `${t.label} · ` : ""}${t.sizeFt} ft ${t.shape}`, t.ox * s, t.oy * s - s * 0.6, Math.max(12, s * 0.3));
  }
  g.restore();
}

function hexA(hex: string, a: number) {
  const h = hex.replace("#", "");
  const n = h.length === 3 ? h.split("").map((c) => parseInt(c + c, 16)) : [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return `rgba(${n[0]},${n[1]},${n[2]},${a})`;
}

function drawTemplateOutline(g: CanvasRenderingContext2D, t: AreaTemplate, s: number, col: string, m?: BattleMap) {
  const L = (t.sizeFt / CELL_FT) * s;
  if (t.shape === "emanation") {
    // A rounded square hugging the creature's space (it moves with the creature).
    const tok = t.tokenId ? m?.tokens.find((k) => k.id === t.tokenId) : null;
    const x0 = tok ? tok.x : Math.floor(t.ox),
      y0 = tok ? tok.y : Math.floor(t.oy),
      n = tok?.size || 1;
    g.save();
    g.strokeStyle = col;
    g.lineWidth = Math.max(1.5, s * 0.06);
    g.shadowColor = col;
    g.shadowBlur = 8;
    g.setLineDash([s * 0.3, s * 0.15]);
    g.beginPath();
    const r = Math.min(L * 0.25, s * 0.6);
    const X = x0 * s - L,
      Y = y0 * s - L,
      W = n * s + 2 * L;
    if (typeof g.roundRect === "function") g.roundRect(X, Y, W, W, r);
    else g.rect(X, Y, W, W);
    g.stroke();
    g.restore();
    return;
  }
  const a = ((t.dir ?? 0) * Math.PI) / 180;
  const x = t.ox * s,
    y = t.oy * s;
  g.save();
  g.strokeStyle = col;
  g.lineWidth = Math.max(1.5, s * 0.06);
  g.shadowColor = col;
  g.shadowBlur = 8;
  g.beginPath();
  if (t.shape === "sphere" || t.shape === "cylinder") g.arc(x, y, L, 0, Math.PI * 2);
  else {
    g.translate(x, y);
    g.rotate(a);
    if (t.shape === "cone") {
      const half = Math.atan(0.5);
      g.moveTo(0, 0);
      g.lineTo(Math.cos(half) * L, Math.sin(half) * L);
      g.arc(0, 0, L, half, -half, true);
      g.closePath();
    } else if (t.shape === "line") {
      const w = ((t.widthFt ?? 5) / CELL_FT) * s;
      g.rect(0, -w / 2, L, w);
    } else g.rect(0, -L / 2, L, L);
  }
  g.stroke();
  g.restore();
  g.beginPath();
  g.arc(x, y, Math.max(3, s * 0.09), 0, Math.PI * 2);
  g.fillStyle = col;
  g.fill();
}

function label(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number) {
  g.save();
  g.font = `700 ${size}px system-ui, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const w = g.measureText(text).width + size * 0.8;
  g.fillStyle = "rgba(20,14,8,0.85)";
  roundRect(g, x - w / 2, y - size * 0.75, w, size * 1.5, size * 0.4);
  g.fill();
  g.fillStyle = "#ffe9b8";
  g.fillText(text, x, y + 1);
  g.restore();
}

function drawInk(g: CanvasRenderingContext2D, m: BattleMap, s: number) {
  for (const mark of m.marks ?? []) {
    const pts = mark.points;
    if (!pts.length) continue;
    g.save();
    g.strokeStyle = mark.color || "#e7c27a";
    g.fillStyle = mark.color || "#e7c27a";
    g.lineWidth = Math.max(2, s * 0.07);
    g.lineJoin = "round";
    g.lineCap = "round";
    if (mark.kind === "free" || mark.kind === "line") {
      g.beginPath();
      pts.forEach((p, i) => (i ? g.lineTo((p.x + 0.5) * s, (p.y + 0.5) * s) : g.moveTo((p.x + 0.5) * s, (p.y + 0.5) * s)));
      g.stroke();
    } else if (mark.kind === "rect" && pts.length >= 2) {
      const a = pts[0]!, b = pts[pts.length - 1]!;
      g.strokeRect(Math.min(a.x, b.x) * s, Math.min(a.y, b.y) * s, (Math.abs(a.x - b.x) + 1) * s, (Math.abs(a.y - b.y) + 1) * s);
    } else if (mark.kind === "circle" && pts.length >= 2) {
      const a = pts[0]!, b = pts[pts.length - 1]!;
      const rx = (Math.abs(a.x - b.x) + 1) * s * 0.5;
      const ry = (Math.abs(a.y - b.y) + 1) * s * 0.5;
      g.beginPath();
      g.ellipse((Math.min(a.x, b.x) + (Math.abs(a.x - b.x) + 1) / 2) * s, (Math.min(a.y, b.y) + (Math.abs(a.y - b.y) + 1) / 2) * s, rx, ry, 0, 0, Math.PI * 2);
      g.stroke();
    } else if (mark.kind === "text") {
      g.font = `700 ${Math.max(16, s * 0.42)}px Georgia, serif`;
      g.fillText(mark.text || "", (pts[0]!.x + 0.15) * s, (pts[0]!.y + 0.7) * s);
    }
    g.restore();
  }
}

function drawPins(g: CanvasRenderingContext2D, m: BattleMap, s: number) {
  for (const pin of m.pins ?? []) {
    const x = (pin.x + 0.5) * s;
    const y = (pin.y + 0.2) * s;
    g.save();
    g.fillStyle = pin.audience === "table" ? "#2f6f4e" : "#c45c26";
    g.beginPath();
    g.arc(x, y, Math.max(6, s * 0.16), 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#f4e4c1";
    g.font = `700 ${Math.max(13, s * 0.28)}px system-ui, sans-serif`;
    g.textAlign = "left";
    g.fillText(pin.title, x + s * 0.22, y + 4);
    g.restore();
  }
}

function drawCues(g: CanvasRenderingContext2D, s: number, o: Overlay) {
  const now = o.now || performance.now();
  for (const cue of o.cues ?? []) {
    if (cue.x == null || cue.y == null) continue;
    const x = (cue.x + 0.5) * s;
    const y = (cue.y + 0.5) * s;
    const age = Math.max(0, now - (cue.at ?? now));
    g.save();
    if (cue.kind === "ping" || cue.kind === "focus") {
      const r = s * (0.35 + (age / 900) * 1.4);
      g.strokeStyle = cue.kind === "focus" ? "#ffd166" : cue.color || "#e7c27a";
      g.lineWidth = cue.kind === "focus" ? 4 : 3;
      g.globalAlpha = Math.max(0, 1 - age / 2400);
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.stroke();
      if (cue.name) {
        g.globalAlpha = 1;
        g.fillStyle = "#f4e4c1";
        g.font = `700 ${Math.max(14, s * 0.28)}px system-ui, sans-serif`;
        g.textAlign = "center";
        g.fillText(cue.name, x, y - r - 4);
      }
    } else if (cue.kind === "pointer" && cue.on !== false) {
      g.fillStyle = cue.color || "#6ec1ff";
      g.beginPath();
      g.arc(x, y, Math.max(7, s * 0.14), 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#f4e4c1";
      g.font = `700 ${Math.max(13, s * 0.26)}px system-ui, sans-serif`;
      g.textAlign = "left";
      g.fillText(cue.name || "", x + s * 0.2, y);
    } else if (cue.kind === "fx") {
      const t = Math.min(1, age / 1600);
      g.globalAlpha = 1 - t * 0.85;
      if (cue.preset === "fire") g.fillStyle = `rgba(255,${80 + t * 80},20,0.85)`;
      else if (cue.preset === "smoke") g.fillStyle = "rgba(180,180,180,0.55)";
      else if (cue.preset === "lightning") g.strokeStyle = "#d6ecff";
      else if (cue.preset === "radiant") g.strokeStyle = "#ffe7a3";
      else g.fillStyle = "rgba(255,220,120,0.8)";
      if (cue.preset === "lightning") {
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(x, y - s * 1.4);
        g.lineTo(x + s * 0.25, y - s * 0.4);
        g.lineTo(x - s * 0.1, y - s * 0.3);
        g.lineTo(x + s * 0.15, y + s * 0.6);
        g.stroke();
      } else if (cue.preset === "radiant") {
        g.lineWidth = 2;
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x + Math.cos(a) * s * (0.4 + t), y + Math.sin(a) * s * (0.4 + t));
          g.stroke();
        }
      } else {
        g.beginPath();
        g.arc(x, y, s * (cue.preset === "burst" ? 0.2 + t * 1.3 : 0.45 + t * 0.4), 0, Math.PI * 2);
        g.fill();
      }
    }
    g.restore();
  }
}

function drawToken(
  g: CanvasRenderingContext2D,
  t: MapToken,
  x: number,
  y: number,
  s: number,
  o: { isDm: boolean; active: boolean; selected: boolean; affected: boolean; now: number; onAsset: () => void; mine: boolean; ghost: boolean },
): Omit<LabelItem, "priority" | "full"> | null {
  const size = t.size || 1;
  const cx = (x + size / 2) * s,
    cy = (y + size / 2) * s;
  const r = size * s * 0.43;
  const status = t.status ?? hpStatus(t.hp, t.maxHp);
  const dead = status === "down" && t.kind !== "pc";
  g.save();
  if (t.hidden) g.globalAlpha = 0.5;
  if (o.ghost) g.globalAlpha = 0.85;
  // Active-turn pulse.
  if (o.active) {
    const k = (Math.sin(o.now / 260) + 1) / 2;
    g.beginPath();
    g.arc(cx, cy, r + s * (0.1 + 0.08 * k), 0, Math.PI * 2);
    g.fillStyle = `rgba(255,215,110,${0.25 + 0.25 * k})`;
    g.fill();
  }
  if (o.affected) {
    g.beginPath();
    g.arc(cx, cy, r + s * 0.15, 0, Math.PI * 2);
    g.strokeStyle = "rgba(255,122,47,0.9)";
    g.lineWidth = Math.max(1.5, s * 0.035);
    g.setLineDash([s * 0.1, s * 0.07]);
    g.stroke();
    g.setLineDash([]);
  }
  // Shadow + portrait.
  g.beginPath();
  g.arc(cx + s * 0.03, cy + s * 0.06, r, 0, Math.PI * 2);
  g.fillStyle = "rgba(0,0,0,0.45)";
  g.fill();
  g.save();
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.clip();
  g.fillStyle = KIND_COLOR[t.kind] ?? "#555";
  g.fillRect(cx - r, cy - r, r * 2, r * 2);
  const im = img(t.artUrl, o.onAsset);
  if (im) {
    const iw = im.naturalWidth,
      ih = im.naturalHeight;
    if (t.kind === "pc" || t.kind === "npc") {
      // Headshot: a square around the face (bust portraits put it about a third of the way down).
      const side = Math.min(iw, ih) * 0.68;
      const fx = iw * 0.5,
        fy = ih * (ih > iw ? 0.3 : 0.36);
      const sx = Math.max(0, Math.min(iw - side, fx - side / 2)),
        sy = Math.max(0, Math.min(ih - side, fy - side / 2));
      g.drawImage(im, sx, sy, side, side, cx - r, cy - r, r * 2, r * 2);
    } else {
      // Creature art: cover the disc, biased toward the top (heads).
      const ar = iw / ih;
      const w = ar >= 1 ? r * 2 * ar : r * 2;
      const h = ar >= 1 ? r * 2 : (r * 2) / ar;
      g.drawImage(im, cx - w / 2, cy - r - (h - r * 2) * 0.18, w, h);
    }
  } else {
    g.fillStyle = "#f4e7cf";
    g.font = `700 ${Math.max(8, r * 0.9)}px Georgia, serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(t.name.charAt(0).toUpperCase(), cx, cy + 1);
  }
  if (dead || status === "down") {
    g.fillStyle = dead ? "rgba(30,20,20,0.55)" : "rgba(120,20,10,0.35)";
    g.fillRect(cx - r, cy - r, r * 2, r * 2);
  }
  g.restore();
  // Frame + status ring.
  g.lineWidth = Math.max(2, s * 0.07);
  g.strokeStyle = t.kind === "pc" ? "#d8b46a" : t.kind === "monster" ? "#5a1a14" : "#8a7a4a";
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.stroke();
  g.lineWidth = Math.max(2, s * 0.06);
  g.strokeStyle = STATUS_COLOR[status];
  const hasExact = t.hp != null && t.maxHp && (o.isDm || t.kind === "pc");
  g.beginPath();
  if (hasExact) {
    const frac = Math.max(0, Math.min(1, (t.hp as number) / (t.maxHp as number)));
    g.arc(cx, cy, r + s * 0.05, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, frac));
  } else g.arc(cx, cy, r + s * 0.05, 0, Math.PI * 2);
  g.stroke();
  if (t.disposition) {
    const ring = t.disposition === "hostile" ? "#ff2d2d" : t.disposition === "friendly" ? "#3dff7a" : "#ffe14a";
    g.lineWidth = Math.max(3, s * 0.08);
    g.strokeStyle = ring;
    g.beginPath();
    g.arc(cx, cy, r + s * 0.14, 0, Math.PI * 2);
    g.stroke();
  }
  if (dead) {
    g.strokeStyle = "rgba(220,60,40,0.9)";
    g.lineWidth = Math.max(2, s * 0.07);
    g.beginPath();
    g.moveTo(cx - r * 0.55, cy - r * 0.55);
    g.lineTo(cx + r * 0.55, cy + r * 0.55);
    g.moveTo(cx + r * 0.55, cy - r * 0.55);
    g.lineTo(cx - r * 0.55, cy + r * 0.55);
    g.stroke();
  }
  if (o.selected || o.mine) {
    g.setLineDash(o.selected ? [] : [s * 0.08, s * 0.08]);
    g.strokeStyle = o.selected ? "#ffffff" : "rgba(255,255,255,0.6)";
    g.lineWidth = Math.max(1.5, s * 0.035);
    g.beginPath();
    g.arc(cx, cy, r + s * 0.12, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
  }
  // Named status markers (SRD conditions, concentration). Secret ones are already stripped by the host.
  (t.conditions ?? []).slice(0, 3).forEach((slug, i) => {
    const mark = conditionMark(slug);
    const text = s >= 32 ? mark.label : mark.short;
    g.font = `700 ${Math.max(11, s * 0.22)}px system-ui, sans-serif`;
    const w = g.measureText(text).width + s * 0.18;
    const bh = Math.max(14, s * 0.28);
    const bx = cx - w / 2;
    const by = cy - r - bh - 2 - i * (bh + 2);
    g.fillStyle = "rgba(26,20,16,0.92)";
    g.fillRect(bx, by, w, bh);
    g.strokeStyle = "#e7c27a";
    g.lineWidth = 1.5;
    g.strokeRect(bx, by, w, bh);
    g.fillStyle = "#f4e4c1";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, cx, by + bh / 2);
  });
  g.restore();
  // Name plate when zoomed in enough (always for the selected token); the caller lays them out.
  if (s < 34 && !o.selected) return null;
  const nm = t.label || t.name;
  const label = o.isDm && hasExact && t.kind !== "pc" ? `${nm} ${t.hp}/${t.maxHp}` : nm;
  return { id: t.id, text: label, cx, below: cy + r + s * 0.08, above: cy - r - s * 0.1, tokenW: size * s };
}
