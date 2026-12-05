import { loadVoiceConfig, type VoiceConfig } from "../voice/config.js";

/**
 * Push-to-talk speech-to-text.
 *   whisper — local whisper.cpp `whisper-server` (Omarchy): POST {url}/inference (multipart `file`).
 *   xai     — xAI STT (POST /v1/stt) when an xAI key is configured (box / cloud mode).
 *   off     — honest 501: the phone hides the mic button.
 */
export type SttActive = "whisper" | "xai" | "off";
export type SttStatus = { mode: VoiceConfig["sttMode"]; active: SttActive; label: string; whisper: { ready: boolean; url: string; detail: string }; xai: { configured: boolean; detail: string } };

export class SttUnavailableError extends Error {
  status = 501 as const;
}

export type SttService = ReturnType<typeof createSttService>;

export function createSttService(cfgSource: VoiceConfig | (() => VoiceConfig) = loadVoiceConfig, deps: { fetch?: typeof fetch; xaiReady?: () => Promise<boolean> } = {}) {
  const cfg = () => (typeof cfgSource === "function" ? cfgSource() : cfgSource);
  const doFetch = deps.fetch ?? fetch;
  let cached: { at: number; value: SttStatus } | null = null;

  async function probeWhisper(url: string): Promise<{ ready: boolean; detail: string }> {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 800);
      const res = await doFetch(`${url}/`, { signal: ctrl.signal });
      clearTimeout(t);
      return res.ok ? { ready: true, detail: `whisper-server at ${url}` } : { ready: false, detail: `whisper-server error HTTP ${res.status}` };
    } catch {
      return { ready: false, detail: `No whisper-server at ${url}` };
    }
  }

  async function status(force = false): Promise<SttStatus> {
    const c = cfg();
    if (!force && cached && Date.now() - cached.at < 60_000 && cached.value.mode === c.sttMode) return cached.value;
    const whisper = c.sttMode === "auto" || c.sttMode === "whisper" ? await probeWhisper(c.whisperUrl) : { ready: false, detail: `Disabled (TF_STT_PROVIDER=${c.sttMode})` };
    const xaiOk = !!c.xaiKey && (c.sttMode === "auto" || c.sttMode === "xai") && (deps.xaiReady ? await deps.xaiReady() : true);
    let active: SttActive = "off";
    if (whisper.ready) active = "whisper";
    else if (xaiOk) active = "xai";
    const value: SttStatus = {
      mode: c.sttMode,
      active,
      label: active === "whisper" ? "Local Whisper" : active === "xai" ? "xAI speech-to-text (cloud)" : "Speech-to-text unavailable — type instead",
      whisper: { ...whisper, url: c.whisperUrl },
      xai: { configured: !!c.xaiKey, detail: c.xaiKey ? (xaiOk ? "Ready" : "Key configured but xAI not verified") : "No xAI key" },
    };
    cached = { at: Date.now(), value };
    return value;
  }

  async function transcribe(audio: Uint8Array, mime = "audio/webm", filename = "speech.webm"): Promise<{ text: string; provider: SttActive }> {
    const st = await status();
    if (st.active === "off") throw new SttUnavailableError(st.label);
    const c = cfg();
    const blob = new Blob([audio as Uint8Array<ArrayBuffer>], { type: mime });
    if (st.active === "whisper") {
      const form = new FormData();
      form.append("response_format", "json");
      form.append("temperature", "0");
      form.append("file", blob, filename);
      const res = await doFetch(`${c.whisperUrl}/inference`, { method: "POST", body: form });
      if (!res.ok) throw new Error(`Whisper failed (HTTP ${res.status})`);
      const j: any = await res.json().catch(() => ({}));
      return { text: String(j?.text ?? "").trim(), provider: "whisper" };
    }
    const form = new FormData();
    form.append("model", "grok-voice-transcribe-2.0");
    form.append("language", "en");
    form.append("format", "true");
    form.append("file", blob, filename);
    const res = await doFetch(`${c.xaiBaseUrl}/stt`, { method: "POST", headers: { authorization: `Bearer ${c.xaiKey}` }, body: form });
    if (!res.ok) throw new Error(`xAI STT failed (HTTP ${res.status})`);
    const j: any = await res.json().catch(() => ({}));
    return { text: String(j?.text ?? "").trim(), provider: "xai" };
  }

  return { status, transcribe };
}
