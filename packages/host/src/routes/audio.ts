import { Hono } from "hono";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AMBIENCE_LOOPS, isAmbienceLoopId, isSceneMood, isSfxId, isVoiceId, SCENE_MOODS, SFX, VOICE_PROFILES, MOOD_TRACKS } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { isCampaignMember } from "./table.js";
import { isCampaignDm } from "../services/characters.js";
import { getAudioState, removeNpcVoice, setAmbienceOverlay, setNarratorVoice, setNpcVoice, setSceneMood, setTableMix } from "../services/audio-state.js";
import { ensureOpeningMood } from "../services/adventures.js";
import { appendEvent } from "../services/event-log.js";
import { latestSessionId } from "../services/spellbook.js";
import { TtsFailedError, TtsUnavailableError, type TtsService } from "../services/tts.js";
import { SttUnavailableError, type SttService } from "../services/stt.js";

/**
 * Voices + scene audio:
 *   GET  /voice/status                      honest TTS / STT provider status for VoiceControls
 *   GET  /tts/voices                        voice profiles + which provider can speak each
 *   POST /tts {text, voice}                 streams audio (audio/wav from Piper, audio/mpeg from xAI)
 *                                           503 {fallback:"browser"} when the host has no TTS
 *   POST /stt (raw audio body)              push-to-talk transcript; 501 when no STT
 *   GET  /campaigns/:id/audio               mood + narrator voice + NPC voice book
 *   POST /campaigns/:id/mood {mood|null}    DM: set scene mood (broadcast as `scene_mood`)
 *   PUT  /campaigns/:id/npc-voices/:npcId   DM: {voiceId|null, name?, traits?} override / reset
 *   DELETE /campaigns/:id/npc-voices/:npcId DM: forget an NPC
 *   PUT  /campaigns/:id/narrator-voice      DM: {voiceId}
 *   POST /campaigns/:id/sfx {sfx}           DM: play a sound effect on the table screen
 *   POST /campaigns/:id/mix {master,music,sfx,…}  anyone at the table: sync volume sliders
 *   POST /campaigns/:id/overlay {overlay|null}    DM: layer rain/fire/wind/cave over the mood
 *   GET  /audio/custom/sfx/:file            custom drop-in .ogg from ~/.local/share/tableforge/audio/custom
 */
export function createAudioRoutes(db: Db, sessionSecret: string, tts: TtsService, stt: SttService, customDir?: string) {
  const audioCustom = customDir || path.join(os.homedir(), ".local/share/tableforge/audio/custom");

  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  const member = (campaignId: string, userId: string) => isCampaignMember(db, campaignId, userId);
  const dm = (campaignId: string, userId: string) => isCampaignDm(db, campaignId, userId);

  app.get("/voice/status", auth, async (c) => {
    const force = c.req.query("refresh") === "1";
    const [t, s] = await Promise.all([tts.status(force), stt.status(force)]);
    return c.json({ tts: t, stt: s, moods: SCENE_MOODS, sfx: Object.keys(SFX) });
  });

  app.get("/tts/voices", auth, async (c) => {
    const t = await tts.status();
    return c.json({ active: t.active, voices: t.voices });
  });

  app.post("/tts", auth, async (c) => {
    const body = await c.req.json<{ text?: string; voice?: string }>().catch(() => ({}) as any);
    const text = String(body.text ?? "").trim();
    if (!text) return c.json({ error: "text required" }, 400);
    if (text.length > 4000) return c.json({ error: "text too long (max 4000 chars)" }, 400);
    const voice = isVoiceId(body.voice) ? body.voice : "narrator";
    try {
      const out = await tts.synth(text, voice);
      const headers: Record<string, string> = {
        "content-type": out.mime,
        "cache-control": "no-store",
        "x-tts-provider": out.provider,
        "x-tts-voice": out.voiceId,
        "x-tts-cached": out.cached ? "1" : "0",
      };
      if (out.note) headers["x-tts-note"] = out.note.slice(0, 200);
      return new Response(out.body as any, { status: 200, headers });
    } catch (e: any) {
      if (e instanceof TtsUnavailableError) return c.json({ error: e.message, active: e.active, fallback: e.active === "off" ? null : "browser" }, 503);
      if (e instanceof TtsFailedError) {
        return c.json({ error: e.message, fallback: "browser" }, 502);
      }
      return c.json({ error: e?.message ?? "TTS failed", fallback: "browser" }, 500);
    }
  });

  app.post("/stt", auth, async (c) => {
    const mime = (c.req.header("content-type") ?? "audio/webm").split(";")[0].trim();
    const buf = new Uint8Array(await c.req.arrayBuffer());
    if (!buf.length) return c.json({ error: "audio body required" }, 400);
    if (buf.length > 15 * 1024 * 1024) return c.json({ error: "audio too large" }, 413);
    const ext = mime.includes("mp4") || mime.includes("m4a") ? "m4a" : mime.includes("ogg") ? "ogg" : mime.includes("wav") ? "wav" : mime.includes("mpeg") ? "mp3" : "webm";
    try {
      const out = await stt.transcribe(buf, mime, `speech.${ext}`);
      return c.json(out);
    } catch (e: any) {
      if (e instanceof SttUnavailableError) return c.json({ error: e.message, available: false }, 501);
      return c.json({ error: e?.message ?? "STT failed" }, 502);
    }
  });

  app.get("/campaigns/:id/audio", auth, (c) => {
    const id = c.req.param("id");
    if (!member(id, c.get("userId"))) return c.json({ error: "Not a member of this campaign" }, 403);
    ensureOpeningMood(db, id);
    const s = getAudioState(db, id);
    return c.json({ ...s, tracks: s.mood ? MOOD_TRACKS[s.mood] : null, voices: VOICE_PROFILES.map((v) => ({ id: v.id, label: v.label, blurb: v.blurb })) });
  });

  app.post("/campaigns/:id/mood", auth, async (c) => {
    const id = c.req.param("id");
    if (!dm(id, c.get("userId"))) return c.json({ error: "Only the DM can set the scene mood" }, 403);
    const body = await c.req.json<{ mood?: string | null; sessionId?: string }>().catch(() => ({}) as any);
    const mood = body.mood == null || body.mood === "" || body.mood === "silence" ? null : body.mood;
    if (mood !== null && !isSceneMood(mood)) return c.json({ error: `mood must be one of ${SCENE_MOODS.join(", ")}` }, 400);
    const out = setSceneMood(db, id, mood, "dm", body.sessionId);
    return c.json({ mood: out.state.mood, event: out.event });
  });

  app.put("/campaigns/:id/npc-voices/:npcId", auth, async (c) => {
    const id = c.req.param("id");
    if (!dm(id, c.get("userId"))) return c.json({ error: "Only the DM can assign NPC voices" }, 403);
    const body = await c.req.json<{ voiceId?: string | null; name?: string; traits?: string; sessionId?: string }>().catch(() => ({}) as any);
    if (body.voiceId != null && !isVoiceId(body.voiceId)) return c.json({ error: "Unknown voice" }, 400);
    const npcId = c.req.param("npcId").toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 48);
    const s = setNpcVoice(db, id, npcId, { voiceId: body.voiceId ?? null, name: body.name, traits: body.traits }, body.sessionId);
    return c.json({ npcVoices: s.npcVoices, voice: s.npcVoices[s.npcId] });
  });

  app.delete("/campaigns/:id/npc-voices/:npcId", auth, (c) => {
    const id = c.req.param("id");
    if (!dm(id, c.get("userId"))) return c.json({ error: "Only the DM can edit NPC voices" }, 403);
    const s = removeNpcVoice(db, id, c.req.param("npcId"));
    return c.json({ npcVoices: s.npcVoices });
  });

  app.put("/campaigns/:id/narrator-voice", auth, async (c) => {
    const id = c.req.param("id");
    if (!dm(id, c.get("userId"))) return c.json({ error: "Only the DM can change the narrator" }, 403);
    const body = await c.req.json<{ voiceId?: string; sessionId?: string }>().catch(() => ({}) as any);
    if (!isVoiceId(body.voiceId)) return c.json({ error: "Unknown voice" }, 400);
    const s = setNarratorVoice(db, id, body.voiceId, body.sessionId);
    return c.json({ narratorVoice: s.narratorVoice });
  });

  app.post("/campaigns/:id/sfx", auth, async (c) => {
    const id = c.req.param("id");
    if (!dm(id, c.get("userId"))) return c.json({ error: "Only the DM can trigger sound effects" }, 403);
    const body = await c.req.json<{ sfx?: string; sessionId?: string }>().catch(() => ({}) as any);
    if (!isSfxId(body.sfx)) return c.json({ error: `sfx must be one of ${Object.keys(SFX).join(", ")}` }, 400);
    const sid = body.sessionId || latestSessionId(db, id);
    if (!sid) return c.json({ error: "No session yet" }, 409);
    const event = appendEvent(db, sid, "sfx", { sfx: body.sfx });
    return c.json({ event });
  });

  app.post("/campaigns/:id/mix", auth, async (c) => {
    const id = c.req.param("id");
    if (!member(id, c.get("userId"))) return c.json({ error: "Not a member of this campaign" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    const out = setTableMix(db, id, body, body.sessionId);
    return c.json({ mix: out.state.mix, event: out.event });
  });

  app.post("/campaigns/:id/overlay", auth, async (c) => {
    const id = c.req.param("id");
    if (!dm(id, c.get("userId"))) return c.json({ error: "Only the DM can set ambience" }, 403);
    const body = await c.req.json<{ overlay?: string | null; sessionId?: string }>().catch(() => ({}) as any);
    const overlay = body.overlay == null || body.overlay === "" || body.overlay === "none" ? null : body.overlay;
    if (overlay !== null && !isAmbienceLoopId(overlay)) return c.json({ error: `overlay must be one of ${Object.keys(AMBIENCE_LOOPS).join(", ")}` }, 400);
    const out = setAmbienceOverlay(db, id, overlay, body.sessionId);
    return c.json({ overlay: out.state.overlay, event: out.event });
  });

  app.get("/audio/custom/:kind/:file", (c) => {
    const kind = c.req.param("kind");
    const file = c.req.param("file");
    if (!/^(sfx|ambience|music)$/.test(kind) || !/^[a-z0-9][a-z0-9-]*\.ogg$/.test(file)) return c.json({ error: "Not found" }, 404);
    const resolved = path.resolve(path.join(audioCustom, kind, file));
    const root = path.resolve(path.join(audioCustom, kind)) + path.sep;
    if (!resolved.startsWith(root) || !fs.existsSync(resolved)) return c.json({ error: "Not found" }, 404);
    const buf = fs.readFileSync(resolved);
    return new Response(buf, { headers: { "content-type": "audio/ogg", "cache-control": "private, max-age=60" } });
  });

  return app;
}
