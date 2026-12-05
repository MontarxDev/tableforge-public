import { autoVoiceFor, genderCue, VOICE_PROFILES, isAmbienceLoopId, isSceneMood, isVoiceId, MOOD_TRACKS, npcIdFor, type AmbienceLoopId, type NpcVoice, type SceneMood, type VoiceSegment } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { appendEvent } from "./event-log.js";

function latestSessionId(db: Db, campaignId: string): string | null {
  const row = db.$client.prepare(`SELECT id FROM sessions WHERE campaign_id = ? ORDER BY created_at DESC LIMIT 1`).get(campaignId) as { id: string } | undefined;
  return row?.id ?? null;
}

/**
 * Per-campaign audio state: current scene mood, narrator voice and the NPC voice book.
 * Own table (created lazily) so it stays independent of the core schema/migrations.
 */
const ready = new WeakSet<object>();
function ensure(db: Db) {
  if (ready.has(db.$client)) return;
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS campaign_audio (
      campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id),
      mood TEXT,
      mood_by TEXT,
      mood_at TEXT,
      narrator_voice TEXT NOT NULL DEFAULT 'narrator',
      npc_voices_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );
  `);
  for (const col of ["mix_json TEXT", "overlay TEXT"]) {
    try {
      db.$client.exec(`ALTER TABLE campaign_audio ADD COLUMN ${col}`);
    } catch {
      /* already present */
    }
  }
  ready.add(db.$client);
}

export type TableMix = { master: number; ambience: number; music: number; voice: number; sfx: number };
export const DEFAULT_TABLE_MIX: TableMix = { master: 0.8, ambience: 0.55, music: 0.4, voice: 1, sfx: 0.7 };

export function normalizeTableMix(raw: any): TableMix {
  const n = (v: any, d: number) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(1, Number(v))) : d);
  return {
    master: n(raw?.master, DEFAULT_TABLE_MIX.master),
    ambience: n(raw?.ambience, DEFAULT_TABLE_MIX.ambience),
    music: n(raw?.music, DEFAULT_TABLE_MIX.music),
    voice: n(raw?.voice, DEFAULT_TABLE_MIX.voice),
    sfx: n(raw?.sfx, DEFAULT_TABLE_MIX.sfx),
  };
}

export type AudioState = {
  campaignId: string;
  mood: SceneMood | null;
  moodBy: string | null;
  moodAt: string | null;
  narratorVoice: string;
  npcVoices: Record<string, NpcVoice>;
  mix: TableMix;
  overlay: AmbienceLoopId | null;
};

type Row = { campaign_id: string; mood: string | null; mood_by: string | null; mood_at: string | null; narrator_voice: string; npc_voices_json: string; mix_json?: string | null; overlay?: string | null };

export function getAudioState(db: Db, campaignId: string): AudioState {
  ensure(db);
  const row = db.$client.prepare(`SELECT * FROM campaign_audio WHERE campaign_id = ?`).get(campaignId) as Row | undefined;
  let npcVoices: Record<string, NpcVoice> = {};
  try {
    npcVoices = row ? JSON.parse(row.npc_voices_json) : {};
  } catch {
    npcVoices = {};
  }
  const canon = npcCanon(db, campaignId);
  if (canon.size && rekeyBook(npcVoices, canon) && row) {
    db.$client.prepare(`UPDATE campaign_audio SET npc_voices_json = ? WHERE campaign_id = ?`).run(JSON.stringify(npcVoices), campaignId);
  }
  return {
    campaignId,
    mood: row && isSceneMood(row.mood) ? row.mood : null,
    moodBy: row?.mood_by ?? null,
    moodAt: row?.mood_at ?? null,
    narratorVoice: row?.narrator_voice && isVoiceId(row.narrator_voice) ? row.narrator_voice : "narrator",
    npcVoices,
    mix: normalizeTableMix((() => { try { return row?.mix_json ? JSON.parse(row.mix_json) : {}; } catch { return {}; } })()),
    overlay: row?.overlay && isAmbienceLoopId(row.overlay) ? row.overlay : null,
  };
}

function save(db: Db, s: AudioState) {
  ensure(db);
  db.$client
    .prepare(
      `INSERT INTO campaign_audio (campaign_id, mood, mood_by, mood_at, narrator_voice, npc_voices_json, mix_json, overlay, updated_at)
       VALUES (@campaignId, @mood, @moodBy, @moodAt, @narratorVoice, @npc, @mix, @overlay, @now)
       ON CONFLICT(campaign_id) DO UPDATE SET mood=@mood, mood_by=@moodBy, mood_at=@moodAt, narrator_voice=@narratorVoice, npc_voices_json=@npc, mix_json=@mix, overlay=@overlay, updated_at=@now`,
    )
    .run({ campaignId: s.campaignId, mood: s.mood, moodBy: s.moodBy, moodAt: s.moodAt, narratorVoice: s.narratorVoice, npc: JSON.stringify(s.npcVoices), mix: JSON.stringify(s.mix), overlay: s.overlay, now: new Date().toISOString() });
}

function logToTable(db: Db, campaignId: string, sessionId: string | null | undefined, kind: string, payload: unknown) {
  const sid = sessionId || latestSessionId(db, campaignId);
  return sid ? appendEvent(db, sid, kind, payload) : null;
}

/** Set (or clear with null) the scene mood; broadcasts a `scene_mood` event to the table. */
export function setSceneMood(db: Db, campaignId: string, mood: SceneMood | null, by: "ai" | "dm", sessionId?: string | null, note?: string) {
  const s = getAudioState(db, campaignId);
  const changed = s.mood !== mood;
  s.mood = mood;
  s.moodBy = by;
  s.moodAt = new Date().toISOString();
  save(db, s);
  const label = mood ? MOOD_TRACKS[mood].label : "Silence";
  const event = logToTable(db, campaignId, sessionId, "scene_mood", { mood, label, by, note: note ?? null, changed });
  return { state: s, event };
}

export function setTableMix(db: Db, campaignId: string, patch: Partial<TableMix>, sessionId?: string | null) {
  const s = getAudioState(db, campaignId);
  s.mix = normalizeTableMix({ ...s.mix, ...patch });
  save(db, s);
  const event = logToTable(db, campaignId, sessionId, "audio_mix", { mix: s.mix });
  return { state: s, event };
}

export function setAmbienceOverlay(db: Db, campaignId: string, overlay: AmbienceLoopId | null, sessionId?: string | null) {
  const s = getAudioState(db, campaignId);
  s.overlay = overlay;
  save(db, s);
  const event = logToTable(db, campaignId, sessionId, "scene_overlay", { overlay });
  return { state: s, event };
}

/**
 * NPC voices are keyed by the journal's stable npc id (set when the NPC was first met), not by the
 * name the DM happens to use now. After update_npc renames "Scarred Man" → "Elandor Vale", or a
 * merge folds a placeholder into the real record, lines spoken under any of those names map to
 * the same voice-book entry, so a DM's voice pick survives the rename.
 */
type Canon = Map<string, { npcId: string; title: string }>;
export function npcCanon(db: Db, campaignId: string): Canon {
  const out: Canon = new Map();
  let rows: Array<{ title: string; data_json: string }> = [];
  try {
    rows = db.$client.prepare(`SELECT title, data_json FROM codex_entries WHERE campaign_id = ? AND kind = 'npc'`).all(campaignId) as typeof rows;
  } catch {
    return out; // no journal table yet
  }
  for (const r of rows) {
    let d: any = {};
    try {
      d = JSON.parse(r.data_json);
    } catch {
      continue;
    }
    const npcId = d?.npc?.npcId || npcIdFor(r.title);
    const v = { npcId, title: r.title };
    for (const k of [npcId, npcIdFor(r.title), ...((d?.npc?.aliases as string[] | undefined) ?? []).map(npcIdFor)]) if (!out.has(k)) out.set(k, v);
  }
  // A current name or stable id always wins over someone else's alias.
  for (const v of new Set(out.values())) {
    out.set(v.npcId, v);
    out.set(npcIdFor(v.title), v);
  }
  return out;
}

/** Move voice-book entries stored under an old name/alias to the stable id; refresh names. Returns true if changed. */
function rekeyBook(book: Record<string, NpcVoice>, canon: Canon): boolean {
  let changed = false;
  for (const k of Object.keys(book)) {
    const c = canon.get(k);
    if (!c) continue;
    const cur = book[k];
    if (c.npcId !== k) {
      const there = book[c.npcId];
      // Keep the DM's pick over an automatic voice; otherwise the stable entry wins.
      if (!there || (there.source !== "dm" && cur.source === "dm")) book[c.npcId] = { ...cur, npcId: c.npcId };
      delete book[k];
      changed = true;
    }
    const e = book[c.npcId];
    if (e && e.name !== c.title) {
      e.name = c.title;
      changed = true;
    }
  }
  return changed;
}

/** Point NPC segments at the stable journal id (the spoken name stays as written). */
export function canonicalSegments<T extends VoiceSegment>(db: Db, campaignId: string, segs: T[]): T[] {
  const canon = npcCanon(db, campaignId);
  if (!canon.size) return segs;
  return segs.map((s) => {
    if (s.kind !== "npc") return s;
    const c = canon.get(s.npcId) ?? canon.get(npcIdFor(s.name));
    return c && c.npcId !== s.npcId ? { ...s, npcId: c.npcId } : s;
  });
}

/** Give NPCs heard for the first time an automatic voice (DM overrides are never touched). */
export function ensureNpcVoices(db: Db, campaignId: string, npcs: Array<{ npcId: string; name: string; traits?: string; casting?: string }>): Record<string, NpcVoice> {
  const s = getAudioState(db, campaignId);
  let dirty = false;
  for (const n of npcs) {
    const cur = s.npcVoices[n.npcId];
    if (!cur) {
      s.npcVoices[n.npcId] = { npcId: n.npcId, name: n.name, traits: n.traits, voiceId: autoVoiceFor({ npcId: n.npcId, name: n.name, traits: n.casting ?? n.traits }), source: "auto", updatedAt: new Date().toISOString() };
      dirty = true;
    } else if (n.traits && !cur.traits) {
      cur.traits = n.traits;
      if (cur.source === "auto") cur.voiceId = autoVoiceFor({ npcId: n.npcId, name: n.name, traits: n.casting ?? n.traits });
      dirty = true;
    } else if (cur.source === "auto" && cur.traits) {
      // Older automatic picks could give a man a woman's voice (or vice versa): re-cast those.
      const want = genderCue(cur.traits);
      const have = VOICE_PROFILES.find((v) => v.id === cur.voiceId)?.gender;
      if (want && (have === "male" || have === "female") && have !== want) {
        cur.voiceId = autoVoiceFor({ npcId: cur.npcId, name: cur.name, traits: cur.traits });
        dirty = true;
      }
    }
  }
  if (dirty) save(db, s);
  return s.npcVoices;
}

/** DM override (voiceId) or reset to automatic (voiceId null). */
export function setNpcVoice(db: Db, campaignId: string, rawNpcId: string, input: { voiceId: string | null; name?: string; traits?: string }, sessionId?: string | null) {
  const s = getAudioState(db, campaignId);
  const c = npcCanon(db, campaignId).get(rawNpcId);
  const npcId = c?.npcId ?? rawNpcId;
  if (c) input = { ...input, name: c.title };
  const cur = s.npcVoices[npcId];
  const name = input.name?.trim() || cur?.name || npcId;
  const traits = input.traits ?? cur?.traits;
  if (input.voiceId && !isVoiceId(input.voiceId)) throw new Error("Unknown voice");
  const voiceId = input.voiceId ?? autoVoiceFor({ npcId, name, traits });
  s.npcVoices[npcId] = { npcId, name, traits, voiceId, source: input.voiceId ? "dm" : "auto", updatedAt: new Date().toISOString() };
  save(db, s);
  logToTable(db, campaignId, sessionId, "npc_voice", { npcId, name, voiceId, source: s.npcVoices[npcId].source });
  return Object.assign(s, { npcId });
}

export function removeNpcVoice(db: Db, campaignId: string, npcId: string) {
  const s = getAudioState(db, campaignId);
  delete s.npcVoices[npcId];
  save(db, s);
  return s;
}

export function setNarratorVoice(db: Db, campaignId: string, voiceId: string, sessionId?: string | null) {
  if (!isVoiceId(voiceId)) throw new Error("Unknown voice");
  const s = getAudioState(db, campaignId);
  s.narratorVoice = voiceId;
  save(db, s);
  logToTable(db, campaignId, sessionId, "npc_voice", { npcId: null, narrator: true, voiceId, source: "dm" });
  return s;
}
