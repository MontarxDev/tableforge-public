import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { BattleMap } from "@tableforge/shared";
import { readUploadFile, resolveSafeUploadPath, ensureUploadDir, extensionForMime } from "./uploads.js";
import { readArtFile } from "./art.js";
import { randomUUID } from "node:crypto";

/**
 * Image battle maps under fog of war. Players never get the raw picture: they get a server-side
 * composite where every unexplored grid square is cut out (transparent), at a signed URL that
 * changes whenever the fog does. The DM gets the raw image at a signed URL. Uploaded battlemaps
 * live in <uploads>/private/, which the public /api/uploads/:file route cannot reach.
 *
 *   GET /api/map-img/:sig?src=<image url>&m=<map id>&v=raw|fog-<hash>
 */

export type MapImageDeps = {
  secret: string;
  uploadRoot: string;
  artRoot: string;
  readScene?: (campaignId: string, file: string) => { path: string; mime: string } | null;
};

const PRIVATE_PREFIX = "/api/uploads/private/";

export function privateUploadDir(uploadRoot: string) {
  return ensureUploadDir(path.join(uploadRoot, "private"));
}

/** Save a DM-uploaded battlemap where no public route serves it. */
export function savePrivateMapImage(uploadRoot: string, bytes: Buffer, mime: string, maxBytes = 12 * 1024 * 1024) {
  const ext = extensionForMime(mime);
  if (!ext) throw new Error("Unsupported image type (use JPEG, PNG, WebP, or GIF)");
  if (!bytes.length) throw new Error("Empty file");
  if (bytes.length > maxBytes) throw new Error(`Image too large (max ${Math.round(maxBytes / (1024 * 1024))} MB)`);
  const filename = `map-${randomUUID()}${ext}`;
  fs.writeFileSync(path.join(privateUploadDir(uploadRoot), filename), bytes);
  return { filename, url: `${PRIVATE_PREFIX}${filename}` };
}

const key = (secret: string) => createHmac("sha256", secret).update("tableforge:map-img").digest();

export function signMapImage(secret: string, src: string, mapId: string, variant: string) {
  return createHmac("sha256", key(secret)).update(`${src}\n${mapId}\n${variant}`).digest("base64url").slice(0, 32);
}

export function verifyMapImage(secret: string, src: string, mapId: string, variant: string, sig: string) {
  const want = Buffer.from(signMapImage(secret, src, mapId, variant));
  const got = Buffer.from(String(sig));
  return want.length === got.length && timingSafeEqual(want, got);
}

export function mapImageUrl(secret: string, src: string, mapId: string, variant: string) {
  const q = new URLSearchParams({ src, m: mapId, v: variant });
  return `/api/map-img/${signMapImage(secret, src, mapId, variant)}?${q.toString()}`;
}

export const fogHash = (m: Pick<BattleMap, "fog" | "image" | "cols" | "rows">) =>
  createHash("sha1")
    .update(`${m.cols}x${m.rows}|${m.image?.cellPx},${m.image?.offsetX},${m.image?.offsetY}|${m.fog.revealed.join("")}`)
    .digest("hex")
    .slice(0, 16);

/** Local file behind an image URL we serve ourselves (uploads, private uploads, scene art, packaged art). */
export function resolveImageSource(deps: MapImageDeps, src: string): { path: string; mime: string } | null {
  try {
    const u = new URL(src, "http://local");
    if (/^https?:/.test(src)) return null;
    const p = decodeURIComponent(u.pathname);
    if (p.startsWith(PRIVATE_PREFIX)) {
      const full = resolveSafeUploadPath(privateUploadDir(deps.uploadRoot), p.slice(PRIVATE_PREFIX.length));
      if (!full || !fs.existsSync(full)) return null;
      return readUploadFile(path.dirname(full), path.basename(full));
    }
    let m = p.match(/^\/api\/uploads\/([^/]+)$/);
    if (m) return readUploadFile(deps.uploadRoot, m[1]);
    m = p.match(/^\/api\/scenes\/([^/]+)\/([^/]+)$/);
    if (m) return deps.readScene?.(m[1], m[2]) ?? null;
    m = p.match(/^\/api\/art\/(.+)$/);
    if (m) return readArtFile(deps.artRoot, m[1]);
  } catch {
    /* unresolvable */
  }
  return null;
}

/**
 * Rewrite a map view's image URL for its viewer. DM: raw (signed). Players: raw when fog is off,
 * otherwise the fog-masked composite; null when we cannot mask it (fail closed).
 */
export function imageForViewer(deps: MapImageDeps, m: BattleMap, view: BattleMap, isDm: boolean): BattleMap {
  if (!m.image?.url) return view;
  const src = m.image.url;
  const local = resolveImageSource(deps, src);
  if (isDm) return local ? { ...view, image: { ...view.image!, url: mapImageUrl(deps.secret, src, m.id, "raw") } } : view;
  if (!m.fog.enabled) return { ...view, image: { ...view.image!, url: local ? mapImageUrl(deps.secret, src, m.id, "raw") : src } };
  if (!local) return { ...view, image: null };
  return { ...view, image: { ...view.image!, url: mapImageUrl(deps.secret, src, m.id, `fog-${fogHash(m)}`) } };
}

// ───────────────────────────── masked render ─────────────────────────────

let sharpMod: any | null | undefined;
async function loadSharp() {
  if (sharpMod !== undefined) return sharpMod;
  try {
    sharpMod = (await import("sharp")).default;
  } catch {
    sharpMod = null;
    console.warn("[battlemap] sharp unavailable: fogged image maps are hidden from players");
  }
  return sharpMod;
}

/** SVG of the explored squares (white) on transparent, in image pixels; run-length merged per row. */
export function revealedMaskSvg(m: Pick<BattleMap, "fog" | "image" | "cols" | "rows">, width: number, height: number) {
  const img = m.image!;
  const s = img.cellPx;
  const rects: string[] = [];
  for (let y = 0; y < m.rows; y++) {
    const row = m.fog.revealed[y] ?? "";
    let x = 0;
    while (x < m.cols) {
      if (row[x] !== "1") {
        x++;
        continue;
      }
      const x0 = x;
      while (x < m.cols && row[x] === "1") x++;
      rects.push(`<rect x="${(img.offsetX + x0 * s).toFixed(2)}" y="${(img.offsetY + y * s).toFixed(2)}" width="${((x - x0) * s + 0.5).toFixed(2)}" height="${(s + 0.5).toFixed(2)}"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g fill="#fff">${rects.join("")}</g></svg>`;
}

const cache = new Map<string, Buffer>();
function remember(k: string, b: Buffer) {
  cache.set(k, b);
  while (cache.size > 24) cache.delete(cache.keys().next().value as string);
}

/** Raw bytes, or the fog-masked composite (webp, transparent where unexplored). */
export async function renderMapImage(
  deps: MapImageDeps,
  m: BattleMap | null,
  src: string,
  variant: string,
): Promise<{ body: Buffer; mime: string } | null> {
  const file = resolveImageSource(deps, src);
  if (!file) return null;
  if (variant === "raw") return { body: fs.readFileSync(file.path), mime: file.mime };
  const hit = cache.get(`${src}|${variant}`);
  if (hit) return { body: hit, mime: "image/webp" };
  // Only the map's current fog state can be rendered (older states are served from the cache).
  if (!m || !m.image || m.image.url !== src || variant !== `fog-${fogHash(m)}`) return null;
  const sharp = await loadSharp();
  if (!sharp) return null;
  const meta = await sharp(file.path).metadata();
  const w = meta.width ?? 0,
    h = meta.height ?? 0;
  if (!w || !h) return null;
  const mask = Buffer.from(revealedMaskSvg(m, w, h));
  const { data, info } = await sharp(file.path, { animated: false })
    .ensureAlpha()
    .composite([{ input: mask, blend: "dest-in" }])
    .raw()
    .toBuffer({ resolveWithObject: true });
  // Zero the colour under cut-out squares so no encoder can carry hidden pixels along.
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] < 8) data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0;
  const body: Buffer = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .webp({ quality: 82, alphaQuality: 70 })
    .toBuffer();
  remember(`${src}|${variant}`, body);
  return { body, mime: "image/webp" };
}
