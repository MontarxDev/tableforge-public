import type { TableAudio, VoiceStatus } from "../../audio/useTableAudio";

/** One honest line about what will actually speak on this device. */
export function ttsStatusLine(status: VoiceStatus | null, ta?: Pick<TableAudio, "narrator">): { text: string; tone: "ok" | "warn" | "off" } {
  if (!status) return { text: "Checking voices…", tone: "warn" };
  const t = status.tts;
  const fellBack = ta?.narrator.lastProvider === "browser" && (t.active === "piper" || t.active === "xai");
  if (t.active === "piper") {
    const n = t.voices.filter((v) => v.piper).length;
    return { text: `Voices: local Piper (${n}/${t.voices.length} voices installed)${fellBack ? " — last line fell back to browser speech" : ""}`, tone: fellBack ? "warn" : "ok" };
  }
  if (t.active === "xai") return { text: `Voices: xAI cloud TTS (${t.xai.voiceCount} voices)${fellBack ? " — last line fell back to browser speech" : ""}`, tone: fellBack ? "warn" : "ok" };
  if (t.active === "off") return { text: "Voices: narration is turned off on this host", tone: "off" };
  return { text: "Voices: browser speech fallback — no Piper or xAI TTS on the host (robotic, voices vary by device)", tone: "warn" };
}

export function sttStatusLine(status: VoiceStatus | null): { text: string; tone: "ok" | "warn" | "off" } {
  if (!status) return { text: "Checking speech-to-text…", tone: "warn" };
  const s = status.stt;
  if (s.active === "whisper") return { text: "Push-to-talk: local Whisper", tone: "ok" };
  if (s.active === "xai") return { text: "Push-to-talk: xAI speech-to-text (cloud)", tone: "ok" };
  return { text: "Push-to-talk unavailable — no Whisper server or xAI key on the host; type instead", tone: "off" };
}
