#!/usr/bin/env node
/**
 * Battle-map tile textures — xAI Grok Imagine (grok-imagine-image-2.0) → seamless 512px WebP.
 *
 *   node scripts/battlemap/generate-tiles.mjs            # missing tiles only
 *   node scripts/battlemap/generate-tiles.mjs --force stone-floor,grass
 *   node scripts/battlemap/generate-tiles.mjs --reseam   # rebuild seamless tiles from the kept raw images
 *
 * Each raw 1k image is kept in scripts/battlemap/raw/ (gitignored) and made tileable with a two-pass
 * offset-and-feather blend (x then y), so the renderer can repeat it as a canvas pattern.
 * Auth: TF_IMAGE_API_KEY and TF_IMAGE_BASE_URL (never logged). Output is listed in docs/battle-maps.md.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const RAW = path.join(__dirname, "raw");
const OUT = path.join(ROOT, "packages/client/public/battlemap/tiles");
const SIZE = 512;

const STYLE =
  "Seamless tileable square texture, strictly top-down orthographic view, for a hand-painted fantasy tabletop RPG battle map. " +
  "Painterly gouache illustration style, rich but muted earthy palette, soft even lighting with no cast shadows, no vignette, " +
  "no grid lines, no text, no border, no frame, no characters, no furniture. Fills the whole square edge to edge.";

export const TILES = {
  "stone-floor": "Worn dungeon flagstone floor: irregular grey-brown stone slabs with thin dark mortar, scattered grit and faint moss in the cracks.",
  "stone-wall": "The top surface of a thick rough-hewn dungeon wall seen from above: dark charcoal and slate rubble masonry, chunky irregular blocks, deep shadowed gaps.",
  "cave-floor": "Natural cave floor: uneven dusty brown-grey rock with pebbles, small puddles of shadow and mineral streaks.",
  "cave-wall": "Solid cave rock seen from directly above: very dark jagged basalt and stalagmite tops, nearly black with cold blue-grey highlights.",
  grass: "Forest clearing ground: lush short green grass with clover, tiny wildflowers and patches of earth, gentle variation.",
  undergrowth: "Dense forest undergrowth: tangled ferns, brambles, fallen leaves and roots covering the ground, darker greens and browns.",
  canopy: "Dense leafy tree canopy seen from directly above: clustered round masses of deep green foliage with lighter sunlit leaf clusters.",
  "wood-planks": "Tavern floor: long warm honey-brown oak floorboards running horizontally, visible grain, knots and nail heads, slightly worn.",
  "timber-wall": "Top of a thick tavern wall seen from above: dark weathered timber beams and wattle with daub plaster, deep brown.",
  "dirt-road": "Packed dirt road surface: ochre and tan earth with wagon ruts, small stones and hoof prints.",
  water: "Shallow murky water seen from above: dark teal-green with gentle ripples and faint stones beneath the surface.",
  rubble: "Scattered rubble and broken masonry chunks over dusty stone floor, grey and brown, difficult to walk through.",
  cobbles: "Old town cobblestone street: rounded grey and tan cobbles in rough rows with dark gaps.",
};

const args = process.argv.slice(2);
const force = new Set((args[args.indexOf("--force") + 1] && args.includes("--force") ? args[args.indexOf("--force") + 1] : "").split(",").filter(Boolean));
const reseam = args.includes("--reseam");

function key() {
  const k = (process.env.TF_IMAGE_API_KEY || "").trim();
  if (!k) throw new Error("Missing TF_IMAGE_API_KEY");
  return k;
}

async function generate(prompt) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const base = (process.env.TF_IMAGE_BASE_URL || "").replace(/\/+$/, "");
    if (!base) throw new Error("Missing TF_IMAGE_BASE_URL");
    const res = await fetch(`${base}/images/generations`, {
      method: "POST",
      headers: { authorization: `Bearer ${key()}`, "content-type": "application/json" },
      body: JSON.stringify({ model: "grok-imagine-image-2.0", prompt, n: 1, aspect_ratio: "1:1", resolution: "1k", response_format: "b64_json" }),
    });
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
      continue;
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(String(json?.error?.message ?? json?.error ?? `HTTP ${res.status}`));
    const b64 = json?.data?.[0]?.b64_json;
    if (!b64) throw new Error("no image data");
    return Buffer.from(b64, "base64");
  }
  throw new Error("image API kept failing");
}

/** Two-pass offset/feather blend → seamless in x and y. */
export async function makeSeamless(buf, size = SIZE, quality = 82) {
  const { data, info } = await sharp(buf).resize(size, size, { fit: "cover" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const n = info.width;
  const c = info.channels;
  let img = Float32Array.from(data);
  const pass = (src, axis) => {
    const out = new Float32Array(src.length);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const t = axis === "x" ? x : y;
        const w = Math.sin((Math.PI * t) / n) ** 2; // 1 in the middle, 0 at the borders
        const sx = axis === "x" ? (x + n / 2) % n : x;
        const sy = axis === "y" ? (y + n / 2) % n : y;
        for (let k = 0; k < c; k++) {
          const a = src[(y * n + x) * c + k];
          const b = src[(sy * n + sx) * c + k];
          out[(y * n + x) * c + k] = w * a + (1 - w) * b;
        }
      }
    return out;
  };
  img = pass(pass(img, "x"), "y");
  return sharp(Buffer.from(Uint8ClampedArray.from(img)), { raw: { width: n, height: n, channels: c } }).webp({ quality }).toBuffer();
}

async function main() {
  fs.mkdirSync(RAW, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });
  const ids = Object.keys(TILES);
  const queue = ids.filter((id) => reseam || force.has(id) || !fs.existsSync(path.join(OUT, `${id}.webp`)));
  let i = 0;
  await Promise.all(
    [0, 1, 2].map(async () => {
      while (i < queue.length) {
        const id = queue[i++];
        const rawPath = path.join(RAW, `${id}.png`);
        try {
          if (!reseam || !fs.existsSync(rawPath)) {
            const img = await generate(`${STYLE} Subject: ${TILES[id]}`);
            fs.writeFileSync(rawPath, await sharp(img).png().toBuffer());
          }
          const tile = await makeSeamless(fs.readFileSync(rawPath));
          fs.writeFileSync(path.join(OUT, `${id}.webp`), tile);
          console.log(`ok ${id} ${(tile.length / 1024).toFixed(0)} KB`);
        } catch (e) {
          console.log(`FAIL ${id}: ${e.message}`);
        }
      }
    }),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
