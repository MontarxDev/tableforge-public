import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import {
  COMPANION_NUDGE_TYPES,
  callsForInitiative,
  combatNudges,
  concentrationFromSpeech,
  contradictionNudges,
  correctNames,
  matchName,
  extractiveRecap,
  factsFromDmSpeech,
  gateNudges,
  parseInitiativeCallout,
  ruleNudges,
  secretNudges,
  transcriptMarkdown,
  transcriptText,
  type CompanionNudge,
  type CompanionNudgeType,
  type TranscriptSegment,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { campaignMembers, campaigns } from "../db/schema.js";
import { campaignForSession, publish } from "./realtime.js";
import { listCanon, upsertCanon } from "./canon.js";
import { listCharactersForCampaign } from "./characters.js";
import * as combat from "./combat.js";
import { ptLog } from "./playtest.js";

/**
 * DM Companion — host side. Local-only: audio goes to the local whisper-server and the local
 * sherpa-onnx diarizer; transcripts, nudges and speaker names live in this SQLite file. Nudges and
 * the transcript are DM-only (enforced in the routes and in realtime.messageForViewer).
 */

export type Speaker = { label: string; name: string; userId?: string | null; characterId?: string | null; enrolled?: boolean };
export type PendingInitiative = { id: string; name: string; value: number; combatantId: string | null; characterId: string | null; segmentId: string; at: string; /** DM confirmed before the fight existed: applied when it starts. */ queued?: boolean };
export type CompanionState = {
  sessionId: string;
  consent: Record<string, boolean>;
  recording: boolean;
  recordingSince: string | null;
  speakers: Record<string, Speaker>;
  muted: CompanionNudgeType[];
  sent: Array<{ key: string; at: number }>;
  nudges: CompanionNudge[];
  concentrating: Record<string, string>;
  awaitingInitiative: number;
  pendingInitiative: PendingInitiative[];
  recap: string | null;
  recapShared: boolean;
  clock: number;
};

const ready = new WeakSet<object>();
function ensure(db: Db) {
  if (ready.has(db)) return;
  db.$client.exec(`CREATE TABLE IF NOT EXISTS companion_state (session_id TEXT PRIMARY KEY, data_json TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS companion_segments (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, start REAL NOT NULL, data_json TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS companion_segments_s ON companion_segments(session_id, start);`);
  ready.add(db);
}

export class CompanionError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 | 501 = 400) {
    super(message);
  }
}

const blank = (sessionId: string): CompanionState => ({
  sessionId, consent: {}, recording: false, recordingSince: null, speakers: {}, muted: [], sent: [], nudges: [], concentrating: {},
  awaitingInitiative: 0, pendingInitiative: [], recap: null, recapShared: false, clock: 0,
});

export function getCompanion(db: Db, sessionId: string): CompanionState {
  ensure(db);
  const row = db.$client.prepare("SELECT data_json FROM companion_state WHERE session_id = ?").get(sessionId) as { data_json: string } | undefined;
  return row ? { ...blank(sessionId), ...JSON.parse(row.data_json) } : blank(sessionId);
}
function save(db: Db, st: CompanionState) {
  ensure(db);
  st.nudges = st.nudges.slice(-200);
  st.sent = st.sent.slice(-100);
  db.$client.prepare("INSERT INTO companion_state (session_id, data_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at").run(st.sessionId, JSON.stringify(st), new Date().toISOString());
  return st;
}

/** Everyone at the table who must agree before recording: every non-DM member. */
export function tablePlayers(db: Db, campaignId: string): string[] {
  const camp = db.select().from(campaigns).where(eq(campaigns.id, campaignId)).get();
  const rows = db.select().from(campaignMembers).where(eq(campaignMembers.campaignId, campaignId)).all();
  return rows.filter((r) => r.userId !== camp?.createdBy && r.role !== "dm").map((r) => r.userId);
}

/** What a player may see: the recording light and consent status. Never nudges or transcript. */
export function publicStatus(db: Db, st: CompanionState, campaignId: string, userId?: string) {
  const players = tablePlayers(db, campaignId);
  return {
    recording: st.recording,
    recordingSince: st.recordingSince,
    consentNeeded: players.length,
    consentGiven: players.filter((p) => st.consent[p]).length,
    myConsent: userId ? !!st.consent[userId] : undefined,
    recapShared: st.recapShared,
    recap: st.recapShared ? st.recap : null,
  };
}

/** DM view: everything except the raw rate-limit bookkeeping. */
export function dmView(db: Db, st: CompanionState, campaignId: string) {
  const now = Date.now();
  return {
    ...publicStatus(db, st, campaignId),
    speakers: Object.values(st.speakers),
    muted: st.muted,
    concentrating: st.concentrating,
    pendingInitiative: st.pendingInitiative,
    recap: st.recap,
    nudges: st.nudges.filter((n) => n.status === "open" || (n.status === "snoozed" && (n.snoozeUntil ?? 0) <= now)).map((n) => ({ ...n, status: "open" as const })),
    players: tablePlayers(db, campaignId).map((u) => ({ userId: u, consent: !!st.consent[u] })),
  };
}

const notifyDm = (db: Db, sessionId: string, reason: string) => {
  const campaignId = campaignForSession(db, sessionId);
  if (campaignId) publish(campaignId, { type: "companion", sessionId, reason, audience: "dm" });
};
const notifyTable = (db: Db, sessionId: string) => {
  const campaignId = campaignForSession(db, sessionId);
  if (campaignId) publish(campaignId, { type: "companion-status", sessionId, status: publicStatus(db, getCompanion(db, sessionId), campaignId) });
};

export function setConsent(db: Db, sessionId: string, userId: string, agree: boolean) {
  const st = getCompanion(db, sessionId);
  st.consent[userId] = !!agree;
  // Anyone withdrawing consent stops recording immediately.
  if (!agree && st.recording) {
    st.recording = false;
    st.recordingSince = null;
  }
  save(db, st);
  notifyTable(db, sessionId);
  notifyDm(db, sessionId, "consent");
  return st;
}

export function setRecording(db: Db, sessionId: string, campaignId: string, on: boolean) {
  const st = getCompanion(db, sessionId);
  if (on) {
    const missing = tablePlayers(db, campaignId).filter((p) => !st.consent[p]);
    if (missing.length) throw new CompanionError(`Waiting for ${missing.length} player(s) to agree before recording`, 409);
    st.recording = true;
    st.recordingSince = st.recordingSince ?? new Date().toISOString();
  } else {
    st.recording = false;
    st.recordingSince = null;
  }
  save(db, st);
  notifyTable(db, sessionId);
  notifyDm(db, sessionId, "recording");
  return st;
}

export function nameSpeaker(db: Db, sessionId: string, label: string, sp: { name: string; userId?: string | null; characterId?: string | null }) {
  const st = getCompanion(db, sessionId);
  const clean = String(sp.name ?? "").trim().slice(0, 40);
  if (!label || !clean) throw new CompanionError("label and name required");
  st.speakers[label] = { ...(st.speakers[label] ?? {}), label, name: clean, userId: sp.userId ?? null, characterId: sp.characterId ?? null };
  // Rename past lines too, so a speaker only has to be named once.
  ensure(db);
  const rows = db.$client.prepare("SELECT id, data_json FROM companion_segments WHERE session_id = ?").all(sessionId) as Array<{ id: string; data_json: string }>;
  const upd = db.$client.prepare("UPDATE companion_segments SET data_json = ? WHERE id = ?");
  for (const r of rows) {
    const s = JSON.parse(r.data_json) as TranscriptSegment;
    if (s.speakerLabel === label) upd.run(JSON.stringify({ ...s, speakerName: clean }), r.id);
  }
  save(db, st);
  notifyDm(db, sessionId, "speakers");
  return st;
}

export function listSegments(db: Db, sessionId: string): TranscriptSegment[] {
  ensure(db);
  return (db.$client.prepare("SELECT data_json FROM companion_segments WHERE session_id = ? ORDER BY start, rowid").all(sessionId) as Array<{ data_json: string }>).map((r) => JSON.parse(r.data_json));
}

const DM_NAMES = new Set(["dm", "gm", "dungeon master"]);
const isDmSpeaker = (st: CompanionState, label: string, campaignDm: string | null) => {
  const sp = st.speakers[label];
  if (!sp) return label === "dm";
  return DM_NAMES.has(sp.name.toLowerCase()) || (!!campaignDm && sp.userId === campaignDm);
};

function findCombat(sessionId: string) {
  return combat.listCombats().find((c: any) => c.sessionId === sessionId && !c.ended) ?? null;
}

/**
 * One line heard at the table: save it, track canon/initiative/concentration from it, and raise
 * (rate-limited) private nudges for the DM.
 */
export function ingestSegment(
  db: Db,
  sessionId: string,
  input: { text: string; speakerLabel: string; start?: number; end?: number; source: TranscriptSegment["source"] },
  now = Date.now(),
): { segment: TranscriptSegment; nudges: CompanionNudge[]; pending: PendingInitiative | null; canon: number } {
  const campaignId = campaignForSession(db, sessionId);
  if (!campaignId) throw new CompanionError("Session not found", 404);
  const st = getCompanion(db, sessionId);
  if (!st.recording) throw new CompanionError("The companion isn't listening (recording is off)", 409);
  const rawText = String(input.text ?? "").replace(/\s+/g, " ").trim().slice(0, 2000);
  if (!rawText) throw new CompanionError("text required");
  const knownNames = [
    ...listCanon(db, campaignId).map((c) => String((c.data as any)?.name ?? "")),
    ...listCharactersForCampaign(db, campaignId).map((c) => c.name),
    ...Object.values(st.speakers).map((x) => x.name),
  ].filter((n) => n && !/^(dm|gm|player)$/i.test(n));
  const corrected = correctNames(rawText, knownNames);
  const text = corrected.text;
  const camp = db.select().from(campaigns).where(eq(campaigns.id, campaignId)).get();
  const label = input.speakerLabel || "room";
  const sp = st.speakers[label];
  const start = Number.isFinite(input.start) ? Number(input.start) : st.clock;
  const end = Number.isFinite(input.end) ? Number(input.end) : start + Math.max(1, text.split(" ").length / 2.5);
  st.clock = Math.max(st.clock, end);
  const segment: TranscriptSegment = { id: randomUUID(), sessionId, speakerLabel: label, speakerName: sp?.name ?? (label === "dm" ? "DM" : label), start, end, text, ...(corrected.fixes.length ? { heard: rawText } : {}), source: input.source, createdAt: new Date(now).toISOString() };
  ensure(db);
  db.$client.prepare("INSERT INTO companion_segments (id, session_id, start, data_json) VALUES (?, ?, ?, ?)").run(segment.id, sessionId, start, JSON.stringify(segment));

  const fromDm = isDmSpeaker(st, label, camp?.createdBy ?? null);
  const chars = listCharactersForCampaign(db, campaignId);
  const fight = findCombat(sessionId) as any;
  let canonWritten = 0;
  let pending: PendingInitiative | null = null;

  // Canon: only what the DM states becomes fact.
  if (fromDm) {
    if (callsForInitiative(text)) st.awaitingInitiative = now + 3 * 60_000;
    const known = listCanon(db, campaignId).filter((c) => c.kind === "npc").map((c) => String((c.data as any)?.name ?? "")).filter(Boolean);
    for (const f of factsFromDmSpeech(text, known)) {
      const e = upsertCanon(db, campaignId, { key: `companion:${f.key}`, kind: f.kind, text: f.text, status: f.status ?? null, source: "companion", visibility: f.visibility, sessionId, data: f.name ? { name: f.name, heardAt: start } : { heardAt: start } } as any);
      if (e) canonWritten++;
    }
  } else {
    // Initiative said out loud by a player → pending, the DM confirms.
    const value = parseInitiativeCallout(text, { awaitingInitiative: st.awaitingInitiative > now || !!fight });
    if (value != null) {
      const ch = (sp?.characterId && chars.find((c) => c.id === sp.characterId)) || (sp?.userId && chars.find((c) => c.ownerUserId === sp.userId)) || null;
      const name = ch?.name ?? sp?.name ?? label;
      const cb = fight?.combatants?.find((x: any) => (ch && x.id === ch.id) || x.name?.toLowerCase() === name.toLowerCase()) ?? null;
      const queued = st.pendingInitiative.find((p) => p.name === name && p.queued);
      if (queued) st.pendingInitiative = st.pendingInitiative.filter((p) => p !== queued); // a re-roll replaces it
      pending = { id: randomUUID(), name, value, combatantId: cb?.id ?? null, characterId: ch?.id ?? null, segmentId: segment.id, at: segment.createdAt };
      st.pendingInitiative = [...st.pendingInitiative.filter((p) => p.name !== name), pending].slice(-20);
    }
    const spell = concentrationFromSpeech(text);
    if (spell) {
      const ch = (sp?.userId && chars.find((c) => c.ownerUserId === sp.userId)) || null;
      st.concentrating[ch?.name ?? sp?.name ?? label] = spell;
    }
  }

  // Nudges.
  const canon = listCanon(db, campaignId) as any[];
  const recent = listSegments(db, sessionId).filter((s) => s.start >= start - 15 * 60 && s.id !== segment.id).map((s) => s.text).join(" ");
  const cands = [
    ...(fromDm ? contradictionNudges(text, canon) : []),
    ...secretNudges(text, canon, recent),
    ...ruleNudges(text, { inCombat: !!fight }),
    ...combatNudges({ text, combat: fight, concentrating: st.concentrating }),
  ];
  const passed = gateNudges(cands, { sent: st.sent, muted: st.muted }, now);
  const made: CompanionNudge[] = passed.map((n) => ({ ...n, id: randomUUID(), segmentId: segment.id, createdAt: new Date(now).toISOString(), status: "open" }));
  st.nudges.push(...made);
  ptLog(sessionId, "stt_segment", { segment, fromDm, diarizationLabel: label, corrections: corrected.fixes, canonWritten, pendingInitiative: pending });
  for (const n of made) ptLog(sessionId, "nudge", { nudge: n });
  if (cands.length > made.length) ptLog(sessionId, "nudge_suppressed", { keys: cands.filter((c) => !made.some((m) => m.key === c.key)).map((c) => c.key) });
  st.sent.push(...made.map((n) => ({ key: n.key, at: now })));
  save(db, st);
  notifyDm(db, sessionId, made.length ? "nudge" : "segment");
  return { segment, nudges: made, pending, canon: canonWritten };
}

export function actOnNudge(db: Db, sessionId: string, id: string, action: "dismiss" | "snooze" | "acted", minutes = 10) {
  const st = getCompanion(db, sessionId);
  const n = st.nudges.find((x) => x.id === id);
  if (!n) throw new CompanionError("Nudge not found", 404);
  ptLog(sessionId, "nudge_action", { id, nudgeType: n.type, key: n.key, action, minutes: action === "snooze" ? minutes : undefined, ageMs: Date.now() - Date.parse(n.createdAt) });
  if (action === "dismiss" || action === "acted") n.status = "dismissed";
  else {
    n.status = "snoozed";
    n.snoozeUntil = Date.now() + Math.max(1, Math.min(120, minutes)) * 60_000;
  }
  save(db, st);
  notifyDm(db, sessionId, "nudge");
  return n;
}

export function setMuted(db: Db, sessionId: string, type: string, muted: boolean) {
  if (!COMPANION_NUDGE_TYPES.includes(type as CompanionNudgeType)) throw new CompanionError(`type must be one of ${COMPANION_NUDGE_TYPES.join(", ")}`);
  const st = getCompanion(db, sessionId);
  ptLog(sessionId, "nudge_mute", { nudgeType: type, muted });
  st.muted = muted ? [...new Set([...st.muted, type as CompanionNudgeType])] : st.muted.filter((t) => t !== type);
  if (muted) for (const n of st.nudges) if (n.type === type && n.status !== "dismissed") n.status = "dismissed";
  save(db, st);
  notifyDm(db, sessionId, "muted");
  return st;
}

/** DM confirms (optionally corrects) a spoken initiative roll → tactical-mode tracker. */
export function confirmInitiative(db: Db, sessionId: string, id: string, opts: { accept: boolean; value?: number; combatantId?: string }) {
  const st = getCompanion(db, sessionId);
  const p = st.pendingInitiative.find((x) => x.id === id);
  if (!p) throw new CompanionError("Not found", 404);
  st.pendingInitiative = st.pendingInitiative.filter((x) => x.id !== id);
  ptLog(sessionId, "initiative_confirm", { pending: p, accept: opts.accept, value: opts.value, combatantId: opts.combatantId });
  let state: any = null;
  if (opts.accept) {
    const fight = findCombat(sessionId) as any;
    const cid = opts.combatantId ?? p.combatantId ?? fight?.combatants?.find((x: any) => x.name?.toLowerCase() === p.name.toLowerCase())?.id;
    const value = Number.isFinite(opts.value) ? Number(opts.value) : p.value;
    if (fight && cid) state = combat.combatSetInitiative(fight.id, cid, value);
    else {
      // No fight yet (or they aren't in it): queue it; startCombat applies it.
      st.pendingInitiative.push({ ...p, value, combatantId: opts.combatantId ?? p.combatantId, queued: true });
      save(db, st);
      notifyDm(db, sessionId, "initiative");
      return { applied: false, queued: true, pending: p };
    }
  }
  save(db, st);
  notifyDm(db, sessionId, "initiative");
  return { applied: !!state, state };
}

/** Fight just started: apply every initiative the DM already confirmed (spoken before the fight). */
export function applyQueuedInitiative(db: Db, sessionId: string, fightId: string) {
  const st = getCompanion(db, sessionId);
  const q = st.pendingInitiative.filter((p) => p.queued);
  if (!q.length) return { applied: 0, state: combat.getCombat(fightId) };
  let state: any = combat.getCombat(fightId);
  let applied = 0;
  for (const p of q) {
    const cbs = state?.combatants ?? [];
    const cb = cbs.find((x: any) => x.id === p.combatantId || (p.characterId && x.id === p.characterId)) ?? cbs.find((x: any) => x.name === matchName(p.name, cbs.map((y: any) => y.name)));
    if (!cb) continue;
    state = combat.combatSetInitiative(fightId, cb.id, p.value);
    ptLog(sessionId, "initiative_applied", { name: p.name, combatantId: cb.id, value: p.value, queued: true });
    st.pendingInitiative = st.pendingInitiative.filter((x) => x.id !== p.id);
    applied++;
  }
  save(db, st);
  if (applied) notifyDm(db, sessionId, "initiative");
  return { applied, state };
}

export type RecapLlm = { chatCompletion: (opts: any) => Promise<any> } | null | undefined;

/**
 * Recap: written by the local Smart DM (gemma4 / tableforge-dm via Ollama) when it answers in time,
 * else the offline extractive recap. Only table-visible canon is given to the model (no DM secrets).
 */
export async function buildRecap(db: Db, sessionId: string, llm?: RecapLlm, opts: { timeoutMs?: number } = {}) {
  const st = getCompanion(db, sessionId);
  const dmLabel = Object.values(st.speakers).find((s) => DM_NAMES.has(s.name.toLowerCase()))?.name ?? "DM";
  const segs = listSegments(db, sessionId);
  const fallback = extractiveRecap(segs, dmLabel) || null;
  let recap = fallback, source: "llm" | "extractive" = "extractive";
  if (llm && segs.length) {
    const campaignId = campaignForSession(db, sessionId);
    const secrets = campaignId ? listCanon(db, campaignId).filter((c) => c.visibility === "dm").map((c) => c.text) : [];
    const lines = transcriptText(segs);
    const prompt = [
      "Write a short 'Previously on…' recap (4-8 sentences, past tense, second person plural) of this tabletop session for the players.",
      "Use only what the transcript says happened. Do not invent names, rewards or outcomes. Do not reveal hidden secrets or anything the DM only hinted at. Plain text, no headings.",
      "",
      lines.length > 12000 ? lines.slice(-12000) : lines,
    ].join("\n");
    try {
      const res = await Promise.race([
        llm.chatCompletion({ messages: [{ role: "system", content: "You are a concise session recap writer for a D&D table." }, { role: "user", content: prompt }], temperature: 0.4 }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), opts.timeoutMs ?? 90_000)),
      ]);
      let text = String((res as any)?.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
      // Never let a secret leak through the model: drop sentences that quote a DM-only fact.
      const leaky = (sent: string) => secrets.some((sec) => sec.length > 12 && sent.toLowerCase().includes(sec.toLowerCase().slice(0, 30)));
      text = text.split(/(?<=[.!?])\s+/).filter((x) => !leaky(x)).join(" ").trim();
      if (text.length > 40) {
        recap = text.slice(0, 4000);
        source = "llm";
      }
    } catch {
      /* model offline or slow: keep the extractive recap */
    }
  }
  const fresh = getCompanion(db, sessionId);
  fresh.recap = recap;
  save(db, fresh);
  return { recap, source };
}

export function shareRecap(db: Db, sessionId: string, share: boolean, text?: string) {
  const st = getCompanion(db, sessionId);
  if (typeof text === "string" && text.trim()) st.recap = text.trim().slice(0, 6000);
  if (share && !st.recap) throw new CompanionError("Build the recap first");
  st.recapShared = !!share;
  save(db, st);
  notifyTable(db, sessionId);
  return st;
}

export function exportTranscript(db: Db, sessionId: string, format: "md" | "txt") {
  const st = getCompanion(db, sessionId);
  const segs = listSegments(db, sessionId);
  return format === "md" ? transcriptMarkdown(segs, { title: `Session transcript`, recap: st.recap }) : transcriptText(segs);
}

// ---------- local audio: whisper + sherpa-onnx diarization ----------

const DIAR_DIR = () => process.env.TF_DIARIZE_MODELS || path.join(os.homedir(), ".local/share/tableforge/diarize");
const DIAR_PY = () => process.env.TF_DIARIZE_PYTHON || path.join(DIAR_DIR(), "venv/bin/python");
const DIAR_SCRIPT = () => process.env.TF_DIARIZE_SCRIPT || path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../../packaging/companion/diarize.py");
export const enrollDir = (sessionId: string) => path.join(DIAR_DIR(), "enroll", sessionId.replace(/[^a-zA-Z0-9-]/g, ""));

export function diarizerAvailable() {
  return fs.existsSync(DIAR_PY()) && fs.existsSync(DIAR_SCRIPT()) && fs.existsSync(path.join(DIAR_DIR(), "sherpa-onnx-pyannote-segmentation-3-0/model.onnx"));
}

function run(cmd: string, args: string[], timeoutMs = 120_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    const t = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (clearTimeout(t), code === 0 ? resolve(out) : reject(new Error(err.slice(-400) || `${cmd} exit ${code}`))));
  });
}

/** Any audio → 16 kHz mono WAV (ffmpeg). */
export async function toWav16k(input: Uint8Array): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-comp-"));
  const src = path.join(dir, "in.bin"), dst = path.join(dir, "a.wav");
  fs.writeFileSync(src, input);
  await run("ffmpeg", ["-v", "error", "-y", "-i", src, "-ac", "1", "-ar", "16000", dst]);
  fs.rmSync(src);
  return dst;
}

export async function saveEnrollment(db: Db, sessionId: string, label: string, audio: Uint8Array) {
  const wav = await toWav16k(audio);
  const dir = enrollDir(sessionId);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.copyFileSync(wav, path.join(dir, `${label.replace(/[^a-zA-Z0-9_-]/g, "_")}.wav`));
  fs.rmSync(path.dirname(wav), { recursive: true, force: true });
  const st = getCompanion(db, sessionId);
  if (st.speakers[label]) st.speakers[label]!.enrolled = true;
  save(db, st);
}

export async function diarizeWav(wav: string, sessionId?: string, opts: { speakers?: number } = {}): Promise<Array<{ start: number; end: number; speaker: string; score?: number }>> {
  if (!diarizerAvailable()) throw new CompanionError("Offline diarization isn't installed: run packaging/companion/fetch-models.sh", 501);
  const args = [DIAR_SCRIPT(), wav];
  if (opts.speakers) args.push("--speakers", String(opts.speakers));
  const dir = sessionId ? enrollDir(sessionId) : null;
  if (dir && fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (f.endsWith(".wav")) args.push("--enroll", `${f.slice(0, -4)}=${path.join(dir, f)}`);
  const out = JSON.parse(await run(DIAR_PY(), args));
  if (out.error) throw new CompanionError(out.error, 501);
  return out.segments;
}

export async function sliceWav(wav: string, start: number, end: number): Promise<Uint8Array> {
  const dst = `${wav}.${start.toFixed(2)}.wav`;
  await run("ffmpeg", ["-v", "error", "-y", "-i", wav, "-ss", String(start), "-to", String(end), "-ac", "1", "-ar", "16000", dst]);
  const b = fs.readFileSync(dst);
  fs.rmSync(dst);
  return b;
}
