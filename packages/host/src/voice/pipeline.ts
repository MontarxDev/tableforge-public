import type { SttClient } from "./stt.js";
import type { TtsClient } from "./tts.js";

export type VoicePrefs = {
  muteTts: boolean;
  muteStt: boolean;
  reducedMotion: boolean;
};

export const DEFAULT_VOICE_PREFS: VoicePrefs = {
  muteTts: false,
  muteStt: false,
  reducedMotion: false,
};

/** Sequential: STT → text handler → TTS. Never overlap GPU with LLM. */
export async function runVoiceTurn(opts: {
  audio?: Buffer;
  textFallback?: string;
  stt: SttClient;
  tts: TtsClient;
  prefs: VoicePrefs;
  handleText: (text: string) => Promise<string>;
}): Promise<{ playerText: string; assistantText: string; audio?: Buffer }> {
  let playerText = opts.textFallback ?? "";
  if (opts.audio && !opts.prefs.muteStt) {
    const { text } = await opts.stt.transcribe(opts.audio);
    playerText = text.trim() || playerText;
  }
  if (!playerText) throw new Error("No player text from STT or fallback");
  const assistantText = await opts.handleText(playerText);
  if (opts.prefs.muteTts) return { playerText, assistantText };
  const audio = await opts.tts.speak(assistantText);
  return { playerText, assistantText, audio };
}
