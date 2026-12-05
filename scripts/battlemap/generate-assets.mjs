#!/usr/bin/env node
/**
 * Battle-map asset library generator — xAI grok-imagine-image-2.0.
 *
 *   node scripts/battlemap/generate-assets.mjs                 # missing assets only
 *   node scripts/battlemap/generate-assets.mjs --force tex:floor-wood-a,prop:barrel
 *   node scripts/battlemap/generate-assets.mjs --rebuild       # re-process kept raw images (no API calls)
 *
 * Textures → seamless 1024px WebP in packages/client/public/battlemap/tex/.
 * Props → painted on white, background removed locally with rembg (isnet-general-use; set
 * TF_REMBG_PYTHON to a python with `rembg` installed), trimmed, WebP with alpha in .../props/.
 * Writes packages/client/public/battlemap/assets.json (sizes, footprints, lights) for the renderer.
 * Raw images are kept in scripts/battlemap/raw/ (gitignored). Auth: TF_IMAGE_API_KEY and TF_IMAGE_BASE_URL (never logged).
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { makeSeamless } from "./generate-tiles.mjs";
import { TEXTURES, PROPS, TEXTURE_STYLE, PROP_STYLE, ALL_KEYS } from "./assets.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const RAW = path.join(__dirname, "raw", "assets");
const PUB = path.join(ROOT, "packages/client/public/battlemap");
const PY = process.env.TF_REMBG_PYTHON || "python3";
const VERTICAL = new Set(["bed", "cot", "sarcophagus", "tent"]);

const args = process.argv.slice(2);
const forceArg = args.includes("--force") ? args[args.indexOf("--force") + 1] ?? "" : "";
const force = new Set(forceArg.split(",").filter(Boolean));
const rebuild = args.includes("--rebuild");
const only = args.includes("--only") ? new Set((args[args.indexOf("--only") + 1] ?? "").split(",")) : null;

function apiKey() {
  const k = (process.env.TF_IMAGE_API_KEY || "").trim();
  if (!k) throw new Error("Missing TF_IMAGE_API_KEY");
  return k;
}

async function generate(prompt) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const base = (process.env.TF_IMAGE_BASE_URL || "").replace(/\/+$/, "");
    if (!base) throw new Error("Missing TF_IMAGE_BASE_URL");
    const res = await fetch(`${base}/images/generations`, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey()}`, "content-type": "application/json" },
      body: JSON.stringify({ model: "grok-imagine-image-2.0", prompt, n: 1, aspect_ratio: "1:1", resolution: "1k", response_format: "b64_json" }),
    });
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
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

/** Crop to the alpha bounding box (with a small margin). */
async function trimAlpha(buf) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let x0 = info.width, y0 = info.height, x1 = 0, y1 = 0;
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++)
      if (data[(y * info.width + x) * 4 + 3] > 12) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 <= x0 || y1 <= y0) throw new Error("empty cutout");
  const m = 6;
  const left = Math.max(0, x0 - m), top = Math.max(0, y0 - m);
  const width = Math.min(info.width - left, x1 - x0 + 1 + 2 * m), height = Math.min(info.height - top, y1 - y0 + 1 + 2 * m);
  return sharp(buf).extract({ left, top, width, height }).png().toBuffer();
}

async function main() {
  fs.mkdirSync(RAW, { recursive: true });
  for (const d of ["tex", "props"]) fs.mkdirSync(path.join(PUB, d), { recursive: true });
  const outOf = (k) => (k.startsWith("tex:") ? path.join(PUB, "tex", `${k.slice(4)}.webp`) : path.join(PUB, "props", `${k.slice(5)}.webp`));
  const rawOf = (k) => path.join(RAW, `${k.replace(":", "-")}.png`);
  const queue = ALL_KEYS.filter((k) => (!only || only.has(k)) && (rebuild || force.has(k) || !fs.existsSync(outOf(k))));
  console.log(`${queue.length} assets to build`);
  // 1) paint (parallel)
  let i = 0;
  const failed = [];
  await Promise.all(
    [0, 1, 2, 3].map(async () => {
      while (i < queue.length) {
        const k = queue[i++];
        if (fs.existsSync(rawOf(k)) && !force.has(k)) continue;
        try {
          const isTex = k.startsWith("tex:");
          const subject = isTex ? TEXTURES[k.slice(4)] : PROPS[k.slice(5)][0];
          const img = await generate(`${isTex ? TEXTURE_STYLE : PROP_STYLE} Subject: ${subject}`);
          fs.writeFileSync(rawOf(k), await sharp(img).png().toBuffer());
          console.log(`painted ${k}`);
        } catch (e) {
          failed.push(k);
          console.log(`FAIL ${k}: ${e.message}`);
        }
      }
    }),
  );
  // 2) cut out props (one python process for all)
  const cutDir = path.join(RAW, "cut");
  fs.mkdirSync(cutDir, { recursive: true });
  const props = queue.filter((k) => k.startsWith("prop:") && fs.existsSync(rawOf(k)));
  const pairs = props.flatMap((k) => [rawOf(k), path.join(cutDir, `${k.slice(5)}.png`)]);
  if (pairs.length) execFileSync(PY, [path.join(__dirname, "cutout.py"), ...pairs], { stdio: "inherit" });
  // 3) finish
  for (const k of queue) {
    if (!fs.existsSync(rawOf(k))) continue;
    if (k.startsWith("tex:")) {
      fs.writeFileSync(outOf(k), await makeSeamless(fs.readFileSync(rawOf(k)), 1024, 78));
    } else {
      const cut = path.join(cutDir, `${k.slice(5)}.png`);
      if (!fs.existsSync(cut)) continue;
      let trimmed = await trimAlpha(fs.readFileSync(cut));
      // Long props are authored horizontal (beds/coffins vertical); fix the model's occasional swap.
      const [prompt] = PROPS[k.slice(5)];
      const want = /horizontal/i.test(prompt) ? "h" : VERTICAL.has(k.slice(5)) ? "v" : null;
      const tm = await sharp(trimmed).metadata();
      if ((want === "h" && tm.height > tm.width * 1.15) || (want === "v" && tm.width > tm.height * 1.15)) trimmed = await sharp(trimmed).rotate(90).png().toBuffer();
      const cells = PROPS[k.slice(5)][1];
      const max = cells >= 3 ? 768 : cells >= 1.5 ? 512 : 320;
      const webp = await sharp(trimmed).resize(max, max, { fit: "inside", withoutEnlargement: true }).webp({ quality: 82, alphaQuality: 90 }).toBuffer();
      fs.writeFileSync(outOf(k), webp);
    }
    console.log(`built ${k} ${(fs.statSync(outOf(k)).size / 1024).toFixed(0)} KB`);
  }
  // 4) manifest
  const manifest = { generatedBy: "grok-imagine-image-2.0 + rembg isnet-general-use", textures: {}, props: {} };
  for (const k of Object.keys(TEXTURES)) if (fs.existsSync(outOf(`tex:${k}`))) manifest.textures[k] = `/battlemap/tex/${k}.webp`;
  for (const [k, [, cells, extra]] of Object.entries(PROPS)) {
    const f = outOf(`prop:${k}`);
    if (!fs.existsSync(f)) continue;
    const meta = await sharp(f).metadata();
    manifest.props[k] = { url: `/battlemap/props/${k}.webp`, w: meta.width, h: meta.height, cells, ...(extra ?? {}) };
  }
  fs.writeFileSync(path.join(PUB, "assets.json"), JSON.stringify(manifest, null, 1));
  console.log(`manifest: ${Object.keys(manifest.textures).length} textures, ${Object.keys(manifest.props).length} props${failed.length ? ` · failed: ${failed.join(",")}` : ""}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
