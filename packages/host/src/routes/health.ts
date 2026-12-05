import { Hono } from "hono";
import { checkOllama, checkVoiceBinaries, checkLlmHealth } from "../voice/health.js";
import { env } from "../env.js";
import { presetModels } from "../ai/presets.js";

export type HealthVoiceProbe = () => Promise<{ piper: boolean; whisper: boolean; tts: string; stt: string }>;

/**
 * `voiceProbe` reports the real voice services (TF_PIPER_BIN, the faster-whisper/whisper.cpp
 * server at TF_WHISPER_URL). Without one we fall back to looking for binaries on PATH.
 */
export function createHealthRoutes(voiceProbe?: HealthVoiceProbe) {
  const app = new Hono();
  app.get("/health", async (c) => {
    const [ollama, voice, llm] = await Promise.all([
      // Compat: still probes local Ollama tags when base is Ollama; otherwise false.
      env.LLM_PROVIDER === "ollama"
        ? checkOllama(env.LLM_BASE_URL)
        : checkOllama("http://127.0.0.1:11434/v1"),
      voiceProbe
        ? voiceProbe().catch(async () => ({ ...(await checkVoiceBinaries()), tts: "unknown", stt: "unknown" }))
        : checkVoiceBinaries().then((v) => ({ ...v, tts: "unknown", stt: "unknown" })),
      checkLlmHealth({
        baseUrl: env.LLM_BASE_URL,
        model: presetModels().smart || env.LLM_MODEL,
      }),
    ]);
    const presets = presetModels();
    return c.json({
      ok: true,
      ollama,
      llm: {
        provider: llm.provider,
        // The table DM uses the Smart preset (tableforge-dm v5 when pulled), not the fallback tag.
        model: presets.smart || llm.model,
        fallback: presets.fallback || env.LLM_MODEL,
        host: llm.host,
        ok: llm.ok,
      },
      piper: voice.piper,
      whisper: voice.whisper,
      voice: { tts: voice.tts, stt: voice.stt },
      catalog: "dnd.srd51.ccby.v1",
      playtest: process.env.TF_PLAYTEST === "1" || process.env.TF_PLAYTEST === "true",
    });
  });
  return app;
}
