import { Hono } from "hono";
import type { SttClient } from "../voice/stt.js";
import type { TtsClient } from "../voice/tts.js";
import { runVoiceTurn, DEFAULT_VOICE_PREFS, type VoicePrefs } from "../voice/pipeline.js";
import { requireAuth } from "./auth.js";

export function createVoiceRoutes(
  sessionSecret: string,
  stt: SttClient,
  tts: TtsClient,
  chatHandler: (sessionId: string, userId: string, message: string) => Promise<string>,
) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.post("/sessions/:id/voice", auth, async (c) => {
    const userId = c.get("userId");
    const sessionId = c.req.param("id");
    const contentType = c.req.header("content-type") ?? "";
    let prefs: VoicePrefs = { ...DEFAULT_VOICE_PREFS };
    let textFallback = "";
    let audio: Buffer | undefined;

    if (contentType.includes("application/json")) {
      const body = await c.req.json<any>();
      textFallback = body.message ?? body.text ?? "";
      prefs = { ...prefs, ...body.prefs };
    } else {
      const buf = Buffer.from(await c.req.arrayBuffer());
      audio = buf.length ? buf : undefined;
      textFallback = c.req.query("text") ?? "";
    }

    try {
      const out = await runVoiceTurn({
        audio,
        textFallback,
        stt,
        tts,
        prefs,
        handleText: (text) => chatHandler(sessionId, userId, text),
      });
      if (out.audio && !prefs.muteTts) {
        return new Response(new Uint8Array(out.audio), {
          headers: {
            "content-type": "audio/wav",
            "x-player-text": encodeURIComponent(out.playerText),
            "x-assistant-text": encodeURIComponent(out.assistantText),
          },
        });
      }
      return c.json({ playerText: out.playerText, assistantText: out.assistantText });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Voice turn failed" }, 400);
    }
  });

  return app;
}
