import os from "node:os";
import path from "node:path";

/**
 * Voice / audio configuration (read from process.env at call time so tests can vary it).
 *
 *   TF_TTS_PROVIDER     auto | piper | xai | browser | off      (default auto: piper → xai → browser)
 *   TF_PIPER_BIN        path or name of the Piper TTS CLI         (default: piper-tts, then piper)
 *   TF_PIPER_VOICES_DIR folder with <voice>.onnx + .onnx.json     (default ~/.local/share/tableforge/piper-voices)
 *   TF_FFMPEG_BIN       ffmpeg for creature/fey voice effects     (default ffmpeg; optional)
 *   (cloud TTS/STT keys are never read: Tableforge voice is local Piper/Whisper or the browser)
 *   TF_STT_PROVIDER     auto | whisper | xai | off                (default auto: whisper → xai → off)
 *   TF_WHISPER_URL      whisper.cpp `whisper-server` base URL     (default http://127.0.0.1:8178)
 */
export type TtsMode = "auto" | "piper" | "xai" | "browser" | "off";
export type SttMode = "auto" | "whisper" | "xai" | "off";

export type VoiceConfig = {
  ttsMode: TtsMode;
  sttMode: SttMode;
  piperBins: string[];
  piperVoicesDir: string;
  ffmpegBin: string;
  xaiKey: string | null;
  xaiBaseUrl: string;
  whisperUrl: string;
};

const pick = <T extends string>(v: string | undefined, allowed: readonly T[], dflt: T): T => {
  const s = (v ?? "").trim().toLowerCase() as T;
  return allowed.includes(s) ? s : dflt;
};

/** Local Piper CLIs to try, in order. The venv next to the voice models is first-class so the table
 *  finds Piper even when it is not on PATH (common on Arch, where `piper` is a mouse tool). */
export function defaultPiperBins(opts?: { home?: string; env?: NodeJS.ProcessEnv }): string[] {
  const env = opts?.env ?? process.env;
  const home = opts?.home ?? os.homedir();
  const bins: string[] = [];
  const explicit = env.TF_PIPER_BIN?.trim();
  if (explicit) bins.push(explicit);
  bins.push("piper-tts", "piper");
  bins.push(path.join(home, ".local/share/tableforge/piper-venv/bin/piper"));
  bins.push(path.join(home, ".local/share/tableforge/bin/piper"));
  return [...new Set(bins)];
}

/** Piper (and ffmpeg voice FX) must stay on the CPU so they never fight a training or LLM job for the GPU. */
export function cpuOnlyEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...base, CUDA_VISIBLE_DEVICES: "-1", HIP_VISIBLE_DEVICES: "-1" };
}

export function loadVoiceConfig(e: NodeJS.ProcessEnv = process.env): VoiceConfig {
  // Local/offline product rule: no cloud voice key is ever read from the environment. The xAI voice
  // adapters stay type-compatible for tests but are unreachable in the shipped host (xaiKey is always null).
  const xaiKey: string | null = null;
  return {
    ttsMode: pick(e.TF_TTS_PROVIDER, ["auto", "piper", "xai", "browser", "off"] as const, "auto"),
    sttMode: pick(e.TF_STT_PROVIDER, ["auto", "whisper", "xai", "off"] as const, "auto"),
    piperBins: defaultPiperBins({ env: e }),
    piperVoicesDir: e.TF_PIPER_VOICES_DIR?.trim() || path.join(os.homedir(), ".local/share/tableforge/piper-voices"),
    ffmpegBin: e.TF_FFMPEG_BIN?.trim() || "ffmpeg",
    xaiKey,
    xaiBaseUrl: (e.TF_XAI_BASE_URL?.trim() || "").replace(/\/$/, ""),
    whisperUrl: (e.TF_WHISPER_URL?.trim() || "http://127.0.0.1:8178").replace(/\/$/, ""),
  };
}
