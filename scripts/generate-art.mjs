#!/usr/bin/env node
/**
 * Tableforge art generator — xAI Grok Imagine → optimized WebP.
 *
 * Usage:
 *   node scripts/generate-art.mjs                 # all missing
 *   node scripts/generate-art.mjs --only portraits
 *   node scripts/generate-art.mjs --only monsters
 *   node scripts/generate-art.mjs --only textures
 *   node scripts/generate-art.mjs --only variants   (5.2.1 named variants with distinct art)
 *   node scripts/generate-art.mjs --only scenes     (offline scene backdrops, 16:9)
 *   node scripts/generate-art.mjs --only moments    (cinematic moment card art, 16:9)
 *   node scripts/generate-art.mjs --only npcs       (generic NPC bust portraits, offline fallback)
 *   node scripts/generate-art.mjs --only items      (inventory/shop/loot item illustrations, 512² — jobs from scripts/art/item-jobs.ts)
 *   node scripts/generate-art.mjs --ids portrait:elf:wizard,monster:goblin
 *   node scripts/generate-art.mjs --force          # regenerate even if exists
 *   node scripts/generate-art.mjs --concurrency 3
 *   node scripts/generate-art.mjs --dry-run
 *
 * Auth: TF_IMAGE_API_KEY and TF_IMAGE_BASE_URL (never logged).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ART_ROOT = path.join(ROOT, "data", "art");
const PROMPTS = path.join(ART_ROOT, "prompts.json");
// TF_ART_STATE lets a second run (e.g. scenes while monsters finish) keep its own bookkeeping file.
const STATE = process.env.TF_ART_STATE ? path.resolve(process.env.TF_ART_STATE) : path.join(ART_ROOT, "generation-state.json");
const API = `${(process.env.TF_IMAGE_BASE_URL || "").replace(/\/+$/, "")}/images/generations`;

function parseArgs(argv) {
  const out = { only: null, ids: null, force: false, concurrency: 3, dryRun: false, limit: 0 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--force") out.force = true;
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--only") out.only = argv[++i];
    else if (a === "--ids") out.ids = new Set(argv[++i].split(",").map((s) => s.trim()).filter(Boolean));
    else if (a === "--concurrency") out.concurrency = Math.max(1, Number(argv[++i]) || 3);
    else if (a === "--limit") out.limit = Math.max(0, Number(argv[++i]) || 0);
    else if (a === "--help" || a === "-h") {
      console.log("See script header for usage.");
      process.exit(0);
    }
  }
  return out;
}

function apiKey() {
  const k = (process.env.TF_IMAGE_API_KEY || "").trim();
  const base = (process.env.TF_IMAGE_BASE_URL || "").trim();
  if (!k || !base) {
    console.error("Missing TF_IMAGE_API_KEY or TF_IMAGE_BASE_URL");
    process.exit(1);
  }
  return k;
}

function loadState() {
  if (!fs.existsSync(STATE)) return { completed: {}, failed: {}, startedAt: new Date().toISOString() };
  try {
    return JSON.parse(fs.readFileSync(STATE, "utf8"));
  } catch {
    return { completed: {}, failed: {}, startedAt: new Date().toISOString() };
  }
}

function saveState(state) {
  state.updatedAt = new Date().toISOString();
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function generateOne(job, cfg, key) {
  const body = {
    model: cfg.model,
    prompt: job.prompt,
    n: 1,
    aspect_ratio: job.aspect_ratio || "1:1",
    resolution: job.resolution || cfg.resolution || "1k",
    quality: cfg.quality || "medium",
    response_format: "b64_json",
  };
  let lastErr;
  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch(API, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (res.status === 429 || res.status >= 500) {
      const wait = Math.min(60_000, 1500 * 2 ** attempt);
      console.warn(`[retry ${attempt}] ${job.id} HTTP ${res.status}, wait ${wait}ms`);
      await sleep(wait);
      continue;
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      lastErr = json?.error?.message || json?.error || `HTTP ${res.status}`;
      // Don't retry auth / bad request forever
      if (res.status === 401 || res.status === 403 || res.status === 400) break;
      await sleep(2000 * attempt);
      continue;
    }
    const b64 = json?.data?.[0]?.b64_json;
    if (!b64) {
      lastErr = "No image data in response";
      break;
    }
    return Buffer.from(b64, "base64");
  }
  throw new Error(String(lastErr || "generation failed"));
}

async function toWebp(buf, job) {
  const outPath = path.join(ART_ROOT, job.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  let pipeline = sharp(buf).rotate();
  if (job.kind === "portrait" || job.kind === "npc") {
    pipeline = pipeline.resize(1024, 1365, { fit: "cover", position: "attention" });
  } else if (job.kind === "monster") {
    pipeline = pipeline.resize(1024, 1024, { fit: "cover", position: "attention" });
  } else if (job.kind === "scene") {
    pipeline = pipeline.resize(2048, 1152, { fit: "cover", position: "centre" });
  } else if (job.kind === "moment") {
    pipeline = pipeline.resize(1536, 864, { fit: "cover", position: "attention" });
  } else if (job.kind === "item") {
    pipeline = pipeline.resize(512, 512, { fit: "cover", position: "centre" });
  } else if (job.kind === "texture") {
    // Keep large for tiling; still compress
    pipeline = pipeline.resize(2048, 2048, { fit: "inside", withoutEnlargement: true });
  } else {
    pipeline = pipeline.resize(1920, 1080, { fit: "cover", position: "centre" });
  }
  const quality = job.kind === "texture" ? 78 : 82;
  await pipeline.webp({ quality, effort: 4 }).toFile(outPath);
  const st = fs.statSync(outPath);
  return { outPath, bytes: st.size };
}

async function poolMap(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (true) {
      const i = idx++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

async function main() {
  const args = parseArgs(process.argv);
  const key = args.dryRun ? "" : apiKey();
  const cfg = JSON.parse(fs.readFileSync(PROMPTS, "utf8"));
  let jobs = cfg.jobs;
  if (args.only === "portraits") jobs = jobs.filter((j) => j.kind === "portrait");
  else if (args.only === "monsters") jobs = jobs.filter((j) => j.kind === "monster");
  else if (args.only === "variants") jobs = jobs.filter((j) => j.kind === "monster" && j.variantOf);
  else if (args.only === "scenes") jobs = jobs.filter((j) => j.kind === "scene");
  else if (args.only === "moments") jobs = jobs.filter((j) => j.kind === "moment");
  else if (args.only === "npcs") jobs = jobs.filter((j) => j.kind === "npc");
  else if (args.only === "items") jobs = jobs.filter((j) => j.kind === "item");
  else if (args.only === "textures" || args.only === "themes")
    jobs = jobs.filter((j) => j.kind === "texture" || j.kind === "theme");
  if (args.ids) jobs = jobs.filter((j) => args.ids.has(j.id));

  const state = loadState();
  const pending = [];
  for (const job of jobs) {
    const dest = path.join(ART_ROOT, job.out);
    if (!args.force && fs.existsSync(dest) && fs.statSync(dest).size > 1000) {
      state.completed[job.id] = { out: job.out, skipped: true, at: new Date().toISOString() };
      continue;
    }
    pending.push(job);
  }
  if (args.limit > 0) pending.splice(args.limit);

  console.log(
    `Model=${cfg.model} res=${cfg.resolution} quality=${cfg.quality} | pending=${pending.length} skipped=${jobs.length - pending.length} concurrency=${args.concurrency}`,
  );
  if (args.dryRun) {
    console.log(pending.slice(0, 10).map((j) => j.id).join("\n"));
    if (pending.length > 10) console.log(`… +${pending.length - 10} more`);
    return;
  }

  let ok = 0;
  let fail = 0;
  const t0 = Date.now();

  await poolMap(pending, args.concurrency, async (job) => {
    const t = Date.now();
    try {
      const raw = await generateOne(job, cfg, key);
      const { bytes } = await toWebp(raw, job);
      state.completed[job.id] = { out: job.out, bytes, ms: Date.now() - t, at: new Date().toISOString() };
      delete state.failed[job.id];
      ok++;
      console.log(`OK  ${job.id} → ${job.out} (${bytes} B, ${Date.now() - t}ms)`);
    } catch (e) {
      fail++;
      state.failed[job.id] = { error: String(e.message || e), at: new Date().toISOString() };
      console.error(`FAIL ${job.id}: ${e.message || e}`);
    }
    if ((ok + fail) % 5 === 0) saveState(state);
  });

  saveState(state);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`Done. ok=${ok} fail=${fail} in ${secs}s`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
