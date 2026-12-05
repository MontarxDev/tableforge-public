import { Hono } from "hono";
import fs from "node:fs";
import path from "node:path";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { isCampaignDm, listCharactersForCampaign } from "../services/characters.js";
import { isCampaignMember } from "./table.js";
import { campaignForSession } from "../services/realtime.js";
import type { SttService } from "../services/stt.js";
import * as C from "../services/companion.js";
import { ptLog, saveAudioChunk } from "../services/playtest.js";

/**
 * DM Companion routes. Privacy is enforced HERE, not in the client:
 *  - nudges, transcript, speakers, pending initiative and the unshared recap: DM only (403 for players)
 *  - players can only: give/withdraw consent, read the recording light, send their own phone-mic lines
 *    (always tagged as themselves), and read the recap once the DM shares it
 *  - audio only goes to the LOCAL whisper-server; cloud STT is refused even when configured.
 */
export function createCompanionRoutes(db: Db, sessionSecret: string, stt?: SttService, llm?: C.RecapLlm) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  const ctx = (c: any) => {
    const sessionId = c.req.param("sid");
    const campaignId = campaignForSession(db, sessionId);
    const userId = c.get("userId") as string;
    if (!campaignId) return { err: c.json({ error: "Not found" }, 404) };
    const isDm = isCampaignDm(db, campaignId, userId);
    if (!isDm && !isCampaignMember(db, campaignId, userId)) return { err: c.json({ error: "Not allowed" }, 403) };
    return { sessionId, campaignId, userId, isDm };
  };
  const dmOnly = (c: any) => {
    const x = ctx(c);
    if ("err" in x) return x;
    if (!x.isDm) return { err: c.json({ error: "DM only" }, 403) };
    return x;
  };
  const fail = (c: any, e: any) => c.json({ error: e?.message ?? "Failed" }, e instanceof C.CompanionError ? e.status : 400);
  const phoneLabel = (userId: string) => `phone:${userId}`;
  const autoNamePhone = (sessionId: string, campaignId: string, userId: string) => {
    const st = C.getCompanion(db, sessionId);
    if (st.speakers[phoneLabel(userId)]) return;
    const ch = listCharactersForCampaign(db, campaignId).find((x) => x.ownerUserId === userId);
    C.nameSpeaker(db, sessionId, phoneLabel(userId), { name: ch?.name ?? "Player", userId, characterId: ch?.id ?? null });
  };

  app.get("/sessions/:sid/companion", auth, (c) => {
    const x = ctx(c);
    if ("err" in x) return x.err;
    const st = C.getCompanion(db, x.sessionId);
    return c.json(x.isDm ? { ...C.dmView(db, st, x.campaignId), diarizer: C.diarizerAvailable() } : C.publicStatus(db, st, x.campaignId, x.userId));
  });

  app.post("/sessions/:sid/companion/consent", auth, async (c) => {
    const x = ctx(c);
    if ("err" in x) return x.err;
    const b = await c.req.json<any>().catch(() => ({}));
    C.setConsent(db, x.sessionId, x.userId, b?.agree !== false);
    return c.json(C.publicStatus(db, C.getCompanion(db, x.sessionId), x.campaignId, x.userId));
  });

  app.post("/sessions/:sid/companion/recording", auth, async (c) => {
    const x = dmOnly(c);
    if ("err" in x) return x.err;
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json(C.dmView(db, C.setRecording(db, x.sessionId, x.campaignId, !!b?.on), x.campaignId));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/sessions/:sid/companion/speakers", auth, async (c) => {
    const x = dmOnly(c);
    if ("err" in x) return x.err;
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json(C.dmView(db, C.nameSpeaker(db, x.sessionId, String(b?.label ?? ""), b ?? {}), x.campaignId));
    } catch (e) {
      return fail(c, e);
    }
  });

  /** A short voice sample for a named speaker (room-mic diarization matches against it). Players may only enroll themselves. */
  app.post("/sessions/:sid/companion/speakers/:label/enroll", auth, async (c) => {
    const x = ctx(c);
    if ("err" in x) return x.err;
    let label = c.req.param("label");
    if (!x.isDm) label = phoneLabel(x.userId);
    const st = C.getCompanion(db, x.sessionId);
    if (!x.isDm && !st.consent[x.userId]) return c.json({ error: "Agree to recording first" }, 409);
    if (!st.speakers[label]) {
      if (!x.isDm) autoNamePhone(x.sessionId, x.campaignId, x.userId);
      else return c.json({ error: "Name this speaker first" }, 400);
    }
    const buf = new Uint8Array(await c.req.arrayBuffer());
    if (buf.length < 8000) return c.json({ error: "Voice sample too short (5–15 s works best)" }, 400);
    try {
      await C.saveEnrollment(db, x.sessionId, label, buf);
      return c.json({ ok: true, label });
    } catch (e) {
      return fail(c, e);
    }
  });

  /** One heard line. DM/table device: any speaker label. Player phone: always tagged as that player. */
  app.post("/sessions/:sid/companion/segments", auth, async (c) => {
    const x = ctx(c);
    if ("err" in x) return x.err;
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      if (!x.isDm) {
        if (!C.getCompanion(db, x.sessionId).consent[x.userId]) return c.json({ error: "Agree to recording first" }, 409);
        autoNamePhone(x.sessionId, x.campaignId, x.userId);
        C.ingestSegment(db, x.sessionId, { text: b?.text, speakerLabel: phoneLabel(x.userId), start: b?.start, end: b?.end, source: "phone" });
        return c.json({ ok: true }, 201); // never echo nudges to a player
      }
      const out = C.ingestSegment(db, x.sessionId, { text: b?.text, speakerLabel: String(b?.speakerLabel ?? "dm"), start: b?.start, end: b?.end, source: b?.source === "room" ? "room" : "typed" });
      return c.json(out, 201);
    } catch (e) {
      return fail(c, e);
    }
  });

  /** Raw audio → local whisper (+ local diarization for a room mic). */
  app.post("/sessions/:sid/companion/audio", auth, async (c) => {
    const x = ctx(c);
    if ("err" in x) return x.err;
    const st = C.getCompanion(db, x.sessionId);
    if (!st.recording) return c.json({ error: "Recording is off" }, 409);
    if (!x.isDm && !st.consent[x.userId]) return c.json({ error: "Agree to recording first" }, 409);
    if (!stt) return c.json({ error: "Speech-to-text isn't set up" }, 501);
    const status = await stt.status();
    if (status.active !== "whisper") return c.json({ error: "The DM Companion only uses local Whisper (nothing is uploaded). Start whisper-server on this PC." }, 501);
    const audio = new Uint8Array(await c.req.arrayBuffer());
    if (!audio.length) return c.json({ error: "No audio" }, 400);
    const offset = Number(c.req.query("start") ?? st.clock) || 0;
    // Debug capture keeps the raw chunk (otherwise audio is deleted right after transcription).
    saveAudioChunk(x.sessionId, audio, { mime: c.req.header("content-type") ?? "audio/webm", source: !x.isDm || c.req.query("source") === "phone" ? "phone" : "room", label: x.isDm ? String(c.req.query("speaker") ?? "dm") : `phone-${x.userId.slice(0, 8)}`, offset });
    let wav: string | null = null;
    try {
      wav = await C.toWav16k(audio);
      const wavBuf = fs.readFileSync(wav);
      if (!x.isDm || c.req.query("source") === "phone") {
        const label = x.isDm ? String(c.req.query("speaker") ?? "dm") : phoneLabel(x.userId);
        if (!x.isDm) autoNamePhone(x.sessionId, x.campaignId, x.userId);
        const t0 = Date.now();
        const { text } = await stt.transcribe(wavBuf, "audio/wav", "speech.wav");
        ptLog(x.sessionId, "stt", { source: "phone", speaker: label, text, latencyMs: Date.now() - t0, seconds: (wavBuf.length - 44) / 32000 });
        if (!text.trim()) return c.json({ ok: true, segments: 0 });
        const out = C.ingestSegment(db, x.sessionId, { text, speakerLabel: label, start: offset, source: "phone" });
        return c.json(x.isDm ? { segments: [out.segment], nudges: out.nudges } : { ok: true, segments: 1 }, 201);
      }
      // Room mic: who spoke when (sherpa-onnx, offline), then whisper per turn.
      const d0 = Date.now();
      const turns = await C.diarizeWav(wav, x.sessionId);
      ptLog(x.sessionId, "diarization", { turns, latencyMs: Date.now() - d0, seconds: (wavBuf.length - 44) / 32000 });
      const segments = [], nudges = [];
      for (const t of turns) {
        if (t.end - t.start < 0.4) continue;
        const s0 = Date.now();
        const { text } = await stt.transcribe(Buffer.from(await C.sliceWav(wav, t.start, t.end)), "audio/wav", "turn.wav");
        ptLog(x.sessionId, "stt", { source: "room", diarizationLabel: t.speaker, score: t.score, start: offset + t.start, end: offset + t.end, text, latencyMs: Date.now() - s0 });
        if (!text.trim()) continue;
        const label = t.speaker.startsWith("S") ? `room:${t.speaker}` : t.speaker;
        const out = C.ingestSegment(db, x.sessionId, { text, speakerLabel: label, start: offset + t.start, end: offset + t.end, source: "room" });
        segments.push(out.segment);
        nudges.push(...out.nudges);
      }
      return c.json({ segments, nudges }, 201);
    } catch (e) {
      return fail(c, e);
    } finally {
      if (wav) fs.rmSync(path.dirname(wav), { recursive: true, force: true });
    }
  });

  app.get("/sessions/:sid/companion/nudges", auth, (c) => {
    const x = dmOnly(c);
    if ("err" in x) return x.err;
    return c.json({ nudges: C.dmView(db, C.getCompanion(db, x.sessionId), x.campaignId).nudges });
  });

  app.post("/sessions/:sid/companion/nudges/:id", auth, async (c) => {
    const x = dmOnly(c);
    if ("err" in x) return x.err;
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json({ nudge: C.actOnNudge(db, x.sessionId, c.req.param("id"), b?.action === "snooze" ? "snooze" : b?.action === "acted" ? "acted" : "dismiss", Number(b?.minutes) || 10) });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/sessions/:sid/companion/mute", auth, async (c) => {
    const x = dmOnly(c);
    if ("err" in x) return x.err;
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json({ muted: C.setMuted(db, x.sessionId, String(b?.type), b?.muted !== false).muted });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/sessions/:sid/companion/initiative/:id", auth, async (c) => {
    const x = dmOnly(c);
    if ("err" in x) return x.err;
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json(C.confirmInitiative(db, x.sessionId, c.req.param("id"), { accept: b?.accept !== false, value: b?.value != null ? Number(b.value) : undefined, combatantId: b?.combatantId }));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get("/sessions/:sid/companion/transcript", auth, (c) => {
    const x = dmOnly(c);
    if ("err" in x) return x.err;
    const f = c.req.query("format");
    if (f === "md" || f === "txt") {
      const body = C.exportTranscript(db, x.sessionId, f);
      return c.body(body, 200, { "content-type": f === "md" ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8", "content-disposition": `attachment; filename="transcript-${x.sessionId.slice(0, 8)}.${f}"` });
    }
    return c.json({ segments: C.listSegments(db, x.sessionId) });
  });

  app.post("/sessions/:sid/companion/recap", auth, async (c) => {
    const x = dmOnly(c);
    if ("err" in x) return x.err;
    const b = await c.req.json<any>().catch(() => ({}));
    return c.json(await C.buildRecap(db, x.sessionId, b?.offline ? null : llm));
  });

  app.post("/sessions/:sid/companion/recap/share", auth, async (c) => {
    const x = dmOnly(c);
    if ("err" in x) return x.err;
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json(C.publicStatus(db, C.shareRecap(db, x.sessionId, b?.share !== false, b?.text), x.campaignId));
    } catch (e) {
      return fail(c, e);
    }
  });

  return app;
}
