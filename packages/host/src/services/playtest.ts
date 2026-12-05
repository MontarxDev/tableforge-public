import { AsyncLocalStorage } from "node:async_hooks";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { redact } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { campaigns } from "../db/schema.js";
import { addGlobalListener, campaignForSession, publish } from "./realtime.js";
import { observeEvents } from "./event-log.js";

/**
 * Debug / playtest capture. Off by default; the DM turns it on only after every player agrees
 * (a DEBUG CAPTURE banner shows on every screen). While on, everything that happens at the table
 * goes to ~/tableforge-playtests/<date>-<campaign>/ : events.jsonl (redacted), audio/ (raw mic
 * chunks), transcript.md, notes.md, summary.md. Nothing leaves this PC except the optional LAN
 * rsync to Omarchy (TF_PLAYTEST_SYNC).
 */

export type PlaytestState = { sessionId: string; campaignId: string; consent: Record<string, boolean>; on: boolean; startedAt: string | null; dir: string | null; lastSync?: { at: string; ok: boolean; detail: string } | null };

export const captureContext = new AsyncLocalStorage<{ sessionId?: string; campaignId?: string; userId?: string }>();

const active = new Map<string, { dir: string; campaignId: string; t0: number; counts: Record<string, number> }>();
const ready = new WeakSet<object>();
let playersOf: (db: Db, campaignId: string) => string[] = () => [];
export function setPlaytestPlayers(fn: typeof playersOf) {
  playersOf = fn;
}

export const playtestRoot = () => process.env.TF_PLAYTEST_DIR || path.join(os.homedir(), "tableforge-playtests");
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "campaign";

function ensure(db: Db) {
  if (ready.has(db)) return;
  db.$client.exec(`CREATE TABLE IF NOT EXISTS playtest_state (session_id TEXT PRIMARY KEY, data_json TEXT NOT NULL)`);
  ready.add(db);
}

export function getPlaytest(db: Db, sessionId: string): PlaytestState {
  ensure(db);
  const row = db.$client.prepare("SELECT data_json FROM playtest_state WHERE session_id = ?").get(sessionId) as { data_json: string } | undefined;
  return row ? JSON.parse(row.data_json) : { sessionId, campaignId: campaignForSession(db, sessionId) ?? "", consent: {}, on: false, startedAt: null, dir: null };
}
function save(db: Db, st: PlaytestState) {
  ensure(db);
  db.$client.prepare("INSERT INTO playtest_state (session_id, data_json) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET data_json = excluded.data_json").run(st.sessionId, JSON.stringify(st));
  return st;
}

export const isCapturing = (sessionId: string) => active.has(sessionId);
export const captureDir = (sessionId: string) => active.get(sessionId)?.dir ?? null;

/** Append one redacted event to a session's events.jsonl (no-op when capture is off). */
export function ptLog(sessionId: string | null | undefined, type: string, data: Record<string, unknown> = {}) {
  const a = sessionId ? active.get(sessionId) : null;
  if (!a) return;
  try {
    const line = JSON.stringify(redact({ t: new Date().toISOString(), ms: Date.now() - a.t0, ...data, type }));
    fs.appendFileSync(path.join(a.dir, "events.jsonl"), line.length > 2_000_000 ? JSON.stringify({ t: new Date().toISOString(), type, truncated: true, bytes: line.length }) + "\n" : line + "\n");
    a.counts[type] = (a.counts[type] ?? 0) + 1;
  } catch {
    /* logging never breaks the game */
  }
}
export function ptLogCampaign(campaignId: string | null | undefined, type: string, data: Record<string, unknown> = {}) {
  if (!campaignId) return;
  for (const [sid, a] of active) if (a.campaignId === campaignId) ptLog(sid, type, data);
}
/** Log for the request's session/campaign (AsyncLocalStorage), else every active capture. */
export function ptLogContext(type: string, data: Record<string, unknown> = {}) {
  const ctx = captureContext.getStore();
  if (ctx?.sessionId && active.has(ctx.sessionId)) return ptLog(ctx.sessionId, type, data);
  if (ctx?.campaignId && [...active.values()].some((a) => a.campaignId === ctx.campaignId)) return ptLogCampaign(ctx.campaignId, type, data);
  for (const sid of active.keys()) ptLog(sid, type, { ...data, scope: "unscoped" });
}

export class PlaytestError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 = 400) {
    super(message);
  }
}

export function publicPlaytest(db: Db, st: PlaytestState, userId?: string, isDm = false) {
  const players = st.campaignId ? playersOf(db, st.campaignId) : [];
  return {
    on: st.on,
    startedAt: st.startedAt,
    consentNeeded: players.length,
    consentGiven: players.filter((p) => st.consent[p]).length,
    myConsent: userId ? !!st.consent[userId] : undefined,
    canAddNotes: !!st.dir,
    ...(isDm ? { dir: st.dir, lastSync: st.lastSync ?? null, sync: syncTarget() ? "configured" : "off", players: players.map((u) => ({ userId: u, consent: !!st.consent[u] })) } : {}),
  };
}

function notify(db: Db, st: PlaytestState) {
  if (st.campaignId) publish(st.campaignId, { type: "playtest-status", sessionId: st.sessionId, status: publicPlaytest(db, st) });
}

function newDir(db: Db, campaignId: string) {
  const camp = db.select().from(campaigns).where(eq(campaigns.id, campaignId)).get();
  const base = `${new Date().toLocaleDateString("en-CA")}-${slug(camp?.name ?? "campaign")}`;
  let dir = path.join(playtestRoot(), base);
  for (let i = 2; fs.existsSync(dir); i++) dir = path.join(playtestRoot(), `${base}-${i}`);
  fs.mkdirSync(path.join(dir, "audio"), { recursive: true, mode: 0o700 });
  return dir;
}

export function setPlaytestConsent(db: Db, sessionId: string, userId: string, agree: boolean, hooks: { onStop?: (st: PlaytestState) => void } = {}) {
  const st = getPlaytest(db, sessionId);
  st.consent[userId] = !!agree;
  if (!agree && st.on) stopCapture(db, st, "consent withdrawn", hooks.onStop);
  save(db, st);
  notify(db, st);
  return st;
}

export function setCapture(db: Db, sessionId: string, on: boolean, hooks: { onStop?: (st: PlaytestState) => void } = {}) {
  const st = getPlaytest(db, sessionId);
  if (!st.campaignId) throw new PlaytestError("Session not found", 404);
  if (on && !st.on) {
    const missing = playersOf(db, st.campaignId).filter((p) => !st.consent[p]);
    if (missing.length) throw new PlaytestError(`Waiting for ${missing.length} player(s) to agree to debug capture`, 409);
    st.dir = st.dir && fs.existsSync(st.dir) ? st.dir : newDir(db, st.campaignId);
    st.on = true;
    st.startedAt = new Date().toISOString();
    active.set(sessionId, { dir: st.dir, campaignId: st.campaignId, t0: Date.now(), counts: {} });
    ptLog(sessionId, "capture_start", { sessionId, campaignId: st.campaignId, host: os.hostname(), node: process.version, cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, memGb: Math.round(os.totalmem() / 1e9) });
    startPerf();
  } else if (!on && st.on) stopCapture(db, st, "dm", hooks.onStop);
  save(db, st);
  notify(db, st);
  return st;
}

function stopCapture(db: Db, st: PlaytestState, reason: string, onStop?: (st: PlaytestState) => void) {
  ptLog(st.sessionId, "capture_stop", { reason });
  const a = active.get(st.sessionId);
  st.on = false;
  try {
    onStop?.(st);
  } catch {}
  if (a && st.dir) writeSummary(st.dir, a, st);
  active.delete(st.sessionId);
  if (!active.size) stopPerf();
  if (st.dir) syncDir(db, st);
}

/** Restore after a host restart: captures that were on stay on. */
export function resumeCaptures(db: Db) {
  ensure(db);
  for (const r of db.$client.prepare("SELECT data_json FROM playtest_state").all() as Array<{ data_json: string }>) {
    const st = JSON.parse(r.data_json) as PlaytestState;
    if (st.on && st.dir && fs.existsSync(st.dir)) {
      active.set(st.sessionId, { dir: st.dir, campaignId: st.campaignId, t0: Date.parse(st.startedAt ?? "") || Date.now(), counts: {} });
      ptLog(st.sessionId, "capture_resume", {});
      startPerf();
    }
  }
}

export function writeFileInCapture(sessionId: string, rel: string, data: string | Uint8Array) {
  const dir = captureDir(sessionId);
  if (!dir) return null;
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
  return p;
}

const EXT: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/aac": "aac" };
/** Keep a raw mic chunk: audio/<ms-from-start>-<source>-<speaker>.<ext>. */
export function saveAudioChunk(sessionId: string, audio: Uint8Array, meta: { mime: string; source: string; label: string; offset: number }) {
  const a = active.get(sessionId);
  if (!a) return null;
  const ext = EXT[meta.mime.split(";")[0]!.trim()] ?? "bin";
  const name = `${String(Date.now() - a.t0).padStart(9, "0")}-${meta.source}-${meta.label.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40)}.${ext}`;
  writeFileInCapture(sessionId, path.join("audio", name), audio);
  ptLog(sessionId, "audio_chunk", { file: `audio/${name}`, bytes: audio.length, mime: meta.mime, source: meta.source, speaker: meta.label, offset: meta.offset });
  return name;
}

export function addMark(db: Db, sessionId: string, who: { userId: string; name: string; isDm: boolean }, note: string, clientAt?: string) {
  if (!active.has(sessionId)) throw new PlaytestError("Debug capture is off", 409);
  const clean = String(note ?? "").slice(0, 2000);
  ptLog(sessionId, "mark", { by: who.name, userId: who.userId, isDm: who.isDm, note: clean, clientAt });
  const dir = captureDir(sessionId)!;
  const ms = Date.now() - active.get(sessionId)!.t0;
  fs.appendFileSync(path.join(dir, "notes.md"), `- ⚑ [${fmt(ms)}] **${who.name}**${who.isDm ? " (DM)" : ""}: ${clean || "(marked)"}\n`);
  return { at: ms };
}

export function addNotes(db: Db, sessionId: string, who: { userId: string; name: string; isDm: boolean }, text: string) {
  const st = getPlaytest(db, sessionId);
  if (!st.dir || !fs.existsSync(st.dir)) throw new PlaytestError("No playtest folder for this session", 404);
  const clean = String(text ?? "").trim().slice(0, 20_000);
  if (!clean) throw new PlaytestError("Write something first");
  const rec = redact({ t: new Date().toISOString(), by: who.name, userId: who.userId, isDm: who.isDm, text: clean });
  fs.appendFileSync(path.join(st.dir, "notes.jsonl"), JSON.stringify(rec) + "\n");
  fs.appendFileSync(path.join(st.dir, "notes.md"), `\n### Notes from ${who.name}${who.isDm ? " (DM)" : ""} — ${rec.t}\n\n${rec.text}\n`);
  ptLog(sessionId, "notes", { by: who.name });
  if (!st.on) syncDir(db, st);
  return { ok: true };
}

const fmt = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

function writeSummary(dir: string, a: { t0: number; counts: Record<string, number> }, st: PlaytestState) {
  const lines: string[] = [];
  let llm = 0, llmMs = 0, tps: number[] = [], errors: string[] = [], marks: string[] = [];
  try {
    for (const l of fs.readFileSync(path.join(dir, "events.jsonl"), "utf8").split("\n")) {
      if (!l) continue;
      const e = JSON.parse(l);
      if (e.type === "llm") (llm++, (llmMs += e.latencyMs ?? 0), e.tokensPerSec && tps.push(e.tokensPerSec));
      if (e.type === "server_error" || e.type === "llm_error" || (e.type === "client_log" && e.level === "error")) errors.push(`[${fmt(e.ms)}] ${e.type}: ${String(e.message ?? e.msg ?? e.error ?? "").slice(0, 160)}`);
      if (e.type === "mark") marks.push(`[${fmt(e.ms)}] ${e.by}: ${e.note || "(marked)"}`);
    }
  } catch {}
  const audio = fs.existsSync(path.join(dir, "audio")) ? fs.readdirSync(path.join(dir, "audio")).length : 0;
  lines.push(`# Playtest ${path.basename(dir)}`, "", `- Session: ${st.sessionId}`, `- Started: ${st.startedAt}`, `- Length: ${fmt(Date.now() - a.t0)}`, `- Audio chunks: ${audio}`);
  lines.push(`- DM model calls: ${llm}${llm ? `, avg ${Math.round(llmMs / llm)} ms` : ""}${tps.length ? `, avg ${(tps.reduce((x, y) => x + y, 0) / tps.length).toFixed(1)} tokens/s` : ""}`);
  lines.push("", "## Event counts", "", ...Object.entries(a.counts).sort((x, y) => y[1] - x[1]).map(([k, v]) => `- ${k}: ${v}`));
  lines.push("", `## Marked moments (${marks.length})`, "", ...(marks.length ? marks.map((m) => `- ${m}`) : ["- none"]));
  lines.push("", `## Errors (${errors.length})`, "", ...(errors.length ? errors.slice(0, 100).map((m) => `- ${m}`) : ["- none"]));
  lines.push("", "Next: `python3 packaging/playtest/to-training.py " + dir + "` → training-candidates.jsonl + bugs.md", "");
  fs.writeFileSync(path.join(dir, "summary.md"), lines.join("\n"));
}

// ---------- LAN sync (rsync over SSH to Omarchy) ----------
/** TF_PLAYTEST_SYNC, or TF_PLAYTEST_SYNC=… in ~/.config/tableforge/playtest.env (written by setup on the host PC). */
export function syncTarget(): string | null {
  if (process.env.TF_PLAYTEST_SYNC) return process.env.TF_PLAYTEST_SYNC;
  try {
    const f = process.env.TF_PLAYTEST_CONF || path.join(os.homedir(), ".config/tableforge/playtest.env");
    return fs.readFileSync(f, "utf8").match(/^TF_PLAYTEST_SYNC=["']?([^"'\n]+)/m)?.[1]?.trim() || null;
  } catch {
    return null;
  }
}
const SYNC_SCRIPT = () => process.env.TF_PLAYTEST_SYNC_SCRIPT || path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../../packaging/playtest/sync-to-omarchy.sh");
export function syncDir(db: Db, st: PlaytestState): Promise<PlaytestState["lastSync"]> {
  const target = syncTarget(); // e.g. davis@10.1.2.182:tableforge-playtests/
  if (!target || !st.dir) return Promise.resolve(null);
  return new Promise((resolve) => {
    const p = spawn("bash", [SYNC_SCRIPT(), st.dir!, target], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    const t = setTimeout(() => p.kill("SIGKILL"), 10 * 60_000);
    p.on("close", (code) => {
      clearTimeout(t);
      const fresh = getPlaytest(db, st.sessionId);
      fresh.lastSync = { at: new Date().toISOString(), ok: code === 0, detail: out.trim().split("\n").slice(-2).join(" ").slice(0, 300) };
      save(db, fresh);
      resolve(fresh.lastSync);
    });
    p.on("error", () => resolve(null));
  });
}

// ---------- perf sampler ----------
let perfTimer: ReturnType<typeof setInterval> | null = null;
let lastCpu = os.cpus().map((c) => c.times);
function sampleGpu(): Promise<any> {
  return new Promise((resolve) =>
    execFile("nvidia-smi", ["--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw", "--format=csv,noheader,nounits"], { timeout: 2000 }, (err, out) => {
      if (err) return resolve(null);
      resolve(out.trim().split("\n").map((l) => { const [name, util, used, total, temp, power] = l.split(",").map((x) => x.trim()); return { name, util: +util!, memUsedMb: +used!, memTotalMb: +total!, tempC: +temp!, powerW: +power! }; }));
    }),
  );
}
let lastGpu: any = null;
let gpuInflight: Promise<any> | null = null;
function refreshGpu() {
  if (gpuInflight) return gpuInflight;
  gpuInflight = sampleGpu()
    .then((g) => {
      lastGpu = g;
      return g;
    })
    .finally(() => {
      gpuInflight = null;
    });
  return gpuInflight;
}
function samplePerf() {
  const sids = [...active.keys()];
  if (!sids.length) return;
  const now = os.cpus().map((c) => c.times);
  let idle = 0, total = 0;
  now.forEach((t, i) => { const p = lastCpu[i] ?? t; const d = (k: keyof typeof t) => t[k] - p[k]; idle += d("idle"); total += d("user") + d("nice") + d("sys") + d("irq") + d("idle"); });
  lastCpu = now;
  // Log CPU/mem immediately. nvidia-smi can take longer than a short capture (and longer than the
  // playtest test's wait), so GPU is filled from the last completed sample and refreshed in the background.
  void refreshGpu();
  const data = { cpuPct: total ? Math.round(100 * (1 - idle / total)) : null, load: os.loadavg(), memUsedGb: +((os.totalmem() - os.freemem()) / 1e9).toFixed(2), hostRssMb: Math.round(process.memoryUsage().rss / 1e6), gpu: lastGpu };
  for (const sid of sids) ptLog(sid, "perf", data);
}
function startPerf() {
  if (perfTimer) return;
  void refreshGpu();
  samplePerf();
  perfTimer = setInterval(() => samplePerf(), Number(process.env.TF_PLAYTEST_PERF_MS ?? 15_000));
  perfTimer.unref?.();
}
function stopPerf() {
  if (perfTimer) clearInterval(perfTimer);
  perfTimer = null;
}

// ---------- wiring ----------

/** Wrap the DM model client so every prompt/response (full context, tools, latency, tokens/s) is captured. */
export function wrapLlmForCapture<T extends { chatCompletion: (o: any) => Promise<any>; chatCompletionStream?: (o: any, h: any) => Promise<any> }>(client: T): T {
  const rec = async (kind: string, opts: any, run: () => Promise<any>) => {
    if (!active.size) return run();
    const t0 = Date.now();
    try {
      const res = await run();
      const ms = Date.now() - t0;
      const out = res?.usage?.completion_tokens;
      ptLogContext("llm", { kind, model: opts?.model ?? null, temperature: opts?.temperature, messages: opts?.messages, tools: opts?.tools, responseFormat: opts?.responseFormat, response: res?.choices, usage: res?.usage, latencyMs: ms, tokensPerSec: out && ms ? +(out / (ms / 1000)).toFixed(1) : null });
      return res;
    } catch (e: any) {
      ptLogContext("llm_error", { kind, model: opts?.model ?? null, messages: opts?.messages, error: String(e?.message ?? e), latencyMs: Date.now() - t0 });
      throw e;
    }
  };
  const wrapped: any = { ...client, chatCompletion: (o: any) => rec("chat", o, () => client.chatCompletion(o)) };
  if (client.chatCompletionStream) wrapped.chatCompletionStream = (o: any, h: any) => rec("stream", o, () => client.chatCompletionStream!(o, h));
  return wrapped;
}

const wired = new WeakSet<object>();
export function registerPlaytest(db: Db) {
  if (wired.has(db)) return;
  wired.add(db);
  ensure(db);
  observeEvents(db, (ev: any) => ptLog(ev?.sessionId, "game_event", { kind: ev?.kind, seq: ev?.seq, payload: ev?.payload }));
  addGlobalListener((campaignId, msg: any) => {
    if (!active.size) return;
    if (msg?.type === "stream" && msg.phase === "delta") return; // the final message is logged; deltas would flood
    ptLogCampaign(campaignId, "realtime", { msg });
  });
  resumeCaptures(db);
}
