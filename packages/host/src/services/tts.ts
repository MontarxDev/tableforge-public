import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { VOICE_PROFILES, voiceProfile, type VoiceEffect } from "@tableforge/shared";
import { cpuOnlyEnv, loadVoiceConfig, type VoiceConfig } from "../voice/config.js";

/**
 * Narrator / NPC text-to-speech.
 *
 * Providers (TF_TTS_PROVIDER=auto picks the first that is *verified* working):
 *   piper  — local Piper CLI (Omarchy). Raw PCM is streamed back as WAV as it is synthesised.
 *   xai    — xAI TTS (POST /v1/tts) for the box / cloud mode; MP3 is streamed through.
 *   browser— nothing on the host: the client uses speechSynthesis and labels it as a fallback.
 * Status is honest: a provider is "ready" only after a real probe (Piper synthesises a test
 * phrase; xAI lists its voices with the configured key).
 */

export type TtsProviderId = "piper" | "xai";
export type TtsActive = TtsProviderId | "browser" | "off";

export type TtsVoiceStatus = {
  id: string;
  label: string;
  blurb: string;
  gender: string;
  effect: VoiceEffect;
  piper: boolean;
  xai: boolean;
};

export type TtsStatus = {
  mode: VoiceConfig["ttsMode"];
  active: TtsActive;
  label: string;
  piper: { ready: boolean; bin: string | null; voicesDir: string; installedModels: string[]; missingModels: string[]; detail: string };
  xai: { configured: boolean; ready: boolean; detail: string; voiceCount: number };
  ffmpeg: boolean;
  voices: TtsVoiceStatus[];
  browserFallback: boolean;
  checkedAt: string;
};

export type SynthResult = {
  provider: TtsProviderId;
  mime: string;
  voiceId: string;
  body: ReadableStream<Uint8Array> | Uint8Array;
  cached: boolean;
  note?: string;
};

export class TtsUnavailableError extends Error {
  status = 503 as const;
  constructor(message: string, readonly active: TtsActive) {
    super(message);
  }
}
export class TtsFailedError extends Error {
  status = 502 as const;
}

const EFFECTS: Record<VoiceEffect, ((sr: number) => string) | null> = {
  none: null,
  lower: (sr) => `asetrate=${Math.round(sr * 0.92)},aresample=${sr},atempo=1.087`,
  growl: (sr) => `asetrate=${Math.round(sr * 0.74)},aresample=${sr},atempo=1.35,lowpass=f=3200,aecho=0.8:0.6:35:0.3`,
  hiss: (sr) => `asetrate=${Math.round(sr * 0.9)},aresample=${sr},atempo=1.11,highpass=f=280,flanger=delay=2:depth=3:speed=0.6,aecho=0.7:0.5:20:0.25`,
  fey: (sr) => `asetrate=${Math.round(sr * 1.18)},aresample=${sr},atempo=0.85,aecho=0.8:0.55:70|140:0.3|0.18,chorus=0.6:0.9:50:0.4:0.25:2`,
};

/** Speakable text: no markdown emphasis, headings, SRD citations or NPC markup. */
export function speakableText(raw: string): string {
  return String(raw ?? "")
    .replace(/<\/?_?npc\b[^>]*>/gi, "")
    .replace(/\[(SRD|PHB|DMG)[^\]]*\]/g, "")
    .replace(/[*_`#>~]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1500);
}

export function wavHeader(sampleRate: number, dataBytes: number, channels = 1, bits = 16): Buffer {
  const h = Buffer.alloc(44);
  const byteRate = (sampleRate * channels * bits) / 8;
  h.write("RIFF", 0);
  h.writeUInt32LE(Math.min(0xffffffff, 36 + dataBytes), 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(byteRate, 28);
  h.writeUInt16LE((channels * bits) / 8, 32);
  h.writeUInt16LE(bits, 34);
  h.write("data", 36);
  h.writeUInt32LE(Math.min(0xffffffff - 36, dataBytes), 40);
  return h;
}
/** Header for a WAV whose length isn't known yet (streaming). */
const STREAM_BYTES = 0x7ffff000;

function runQuick(bin: string, args: string[], input?: string, ms = 8000): Promise<{ code: number | null; out: Buffer; err: string }> {
  return new Promise((resolve) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(bin, args, { stdio: "pipe", env: cpuOnlyEnv() });
    } catch (e: any) {
      resolve({ code: -1, out: Buffer.alloc(0), err: String(e?.message ?? e) });
      return;
    }
    const out: Buffer[] = [];
    let err = "";
    const t = setTimeout(() => child.kill("SIGKILL"), ms);
    child.stdout.on("data", (c) => out.push(c));
    child.stderr.on("data", (c) => (err = (err + c).slice(-2000)));
    child.on("error", (e) => {
      clearTimeout(t);
      resolve({ code: -1, out: Buffer.alloc(0), err: String(e.message) });
    });
    child.on("close", (code) => {
      clearTimeout(t);
      resolve({ code, out: Buffer.concat(out), err });
    });
    child.stdin.on("error", () => {});
    if (input != null) child.stdin.end(input);
    else child.stdin.end();
  });
}

/** Wrap a child's stdout as a web stream; resolves once the first audio bytes arrive (or fails). */
function streamChild(
  child: ChildProcessWithoutNullStreams,
  prefix: Buffer | null,
  onComplete: (all: Buffer) => void,
  firstByteMs = 25000,
): Promise<ReadableStream<Uint8Array>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let stderr = "";
    let started = false;
    let ctrlRef: ReadableStreamDefaultController<Uint8Array> | null = null;
    const pendingChunks: Buffer[] = [];
    const timer = setTimeout(() => {
      if (!started) {
        child.kill("SIGKILL");
        reject(new TtsFailedError("TTS produced no audio in time"));
      }
    }, firstByteMs);
    const stream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrlRef = ctrl;
        if (prefix) ctrl.enqueue(new Uint8Array(prefix));
        for (const c of pendingChunks.splice(0)) ctrl.enqueue(new Uint8Array(c));
      },
      cancel() {
        child.kill("SIGKILL");
      },
    });
    child.stderr.on("data", (c) => (stderr = (stderr + c).slice(-1500)));
    child.stdout.on("data", (c: Buffer) => {
      chunks.push(c);
      if (ctrlRef) {
        try {
          ctrlRef.enqueue(new Uint8Array(c));
        } catch {
          /* consumer went away */
        }
      } else pendingChunks.push(c);
      if (!started) {
        started = true;
        clearTimeout(timer);
        resolve(stream);
      }
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      if (!started) reject(new TtsFailedError(`TTS process failed: ${e.message}`));
      else ctrlRef?.error(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (!started) {
        reject(new TtsFailedError(`TTS exited (${code}) without audio${stderr ? `: ${stderr.trim().split("\n").slice(-2).join(" ")}` : ""}`));
        return;
      }
      try {
        ctrlRef?.close();
      } catch {
        /* already closed */
      }
      if (code === 0) onComplete(Buffer.concat(chunks));
    });
  });
}

export type TtsService = ReturnType<typeof createTtsService>;

export function createTtsService(
  cfgSource: VoiceConfig | (() => VoiceConfig) = loadVoiceConfig,
  deps: { fetch?: typeof fetch } = {},
) {
  const cfg = () => (typeof cfgSource === "function" ? cfgSource() : cfgSource);
  const doFetch = deps.fetch ?? fetch;
  const cache = new Map<string, { mime: string; buf: Buffer; provider: TtsProviderId }>();
  const CACHE_MAX = 160;
  let statusCache: { at: number; value: TtsStatus } | null = null;
  let ffmpegOk: boolean | null = null;
  let xaiVoices: Set<string> = new Set();

  const remember = (key: string, v: { mime: string; buf: Buffer; provider: TtsProviderId }) => {
    cache.delete(key);
    cache.set(key, v);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  };

  async function hasFfmpeg(): Promise<boolean> {
    if (ffmpegOk != null) return ffmpegOk;
    const r = await runQuick(cfg().ffmpegBin, ["-hide_banner", "-version"], undefined, 4000);
    ffmpegOk = r.code === 0;
    return ffmpegOk;
  }

  function installedModels(dir: string): string[] {
    try {
      return fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".onnx") && fs.existsSync(path.join(dir, `${f}.json`)))
        .map((f) => f.replace(/\.onnx$/, ""))
        .sort();
    } catch {
      return [];
    }
  }

  function sampleRate(dir: string, model: string): number {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, `${model}.onnx.json`), "utf8"));
      return Number(j?.audio?.sample_rate) || 22050;
    } catch {
      return 22050;
    }
  }

  async function findPiper(): Promise<{ bin: string | null; detail: string }> {
    let detail = "Piper CLI not found (tried " + cfg().piperBins.join(", ") + ")";
    for (const bin of cfg().piperBins) {
      const r = await runQuick(bin, ["--help"], undefined, 6000);
      const text = r.out.toString() + r.err;
      if (/output[_-]raw/.test(text) && /model/i.test(text)) return { bin, detail: "" };
      if (r.code !== -1) detail = `"${bin}" exists but is not Piper TTS (on Arch, \`piper\` is the mouse tool — install piper-tts)`;
    }
    return { bin: null, detail };
  }

  async function probePiper(): Promise<TtsStatus["piper"]> {
    const c = cfg();
    const models = installedModels(c.piperVoicesDir);
    const needed = [...new Set(VOICE_PROFILES.map((v) => v.piper.model))];
    const missing = needed.filter((m) => !models.includes(m));
    const { bin, detail } = await findPiper();
    if (!bin) return { ready: false, bin: null, voicesDir: c.piperVoicesDir, installedModels: models, missingModels: missing, detail };
    if (!models.length) return { ready: false, bin, voicesDir: c.piperVoicesDir, installedModels: models, missingModels: missing, detail: `Piper found but no voices in ${c.piperVoicesDir}` };
    const model = models.includes(VOICE_PROFILES[0].piper.model) ? VOICE_PROFILES[0].piper.model : models[0];
    const r = await runQuick(bin, ["--model", path.join(c.piperVoicesDir, `${model}.onnx`), "--output_raw"], "Ready.", 30000);
    if (r.code !== 0 || r.out.length < 2000) {
      return { ready: false, bin, voicesDir: c.piperVoicesDir, installedModels: models, missingModels: missing, detail: `Piper test synthesis failed: ${r.err.trim().split("\n").slice(-1)[0] || `exit ${r.code}`}` };
    }
    return {
      ready: true,
      bin,
      voicesDir: c.piperVoicesDir,
      installedModels: models,
      missingModels: missing,
      detail: missing.length ? `Ready. Missing voices fall back to ${model}: ${missing.join(", ")}` : "Ready — all voices installed",
    };
  }

  async function probeXai(): Promise<TtsStatus["xai"]> {
    const c = cfg();
    if (!c.xaiKey) return { configured: false, ready: false, detail: "No xAI key (set TF_XAI_API_KEY, or use xAI as the LLM provider)", voiceCount: 0 };
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4000);
      const res = await doFetch(`${c.xaiBaseUrl}/tts/voices`, { headers: { authorization: `Bearer ${c.xaiKey}` }, signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) return { configured: true, ready: false, detail: `xAI voices check failed (HTTP ${res.status})`, voiceCount: 0 };
      const j: any = await res.json().catch(() => ({}));
      const ids = (j?.voices ?? []).map((v: any) => String(v.voice_id ?? v.id ?? "").toLowerCase()).filter(Boolean);
      xaiVoices = new Set(ids);
      if (!ids.length) return { configured: true, ready: false, detail: "xAI returned no voices", voiceCount: 0 };
      return { configured: true, ready: true, detail: `Ready — ${ids.length} xAI voices`, voiceCount: ids.length };
    } catch (e: any) {
      return { configured: true, ready: false, detail: `xAI unreachable: ${e?.name === "AbortError" ? "timeout" : e?.message ?? e}`, voiceCount: 0 };
    }
  }

  async function status(force = false): Promise<TtsStatus> {
    const c = cfg();
    const ttl = statusCache?.value.active === "browser" ? 30_000 : 5 * 60_000;
    if (!force && statusCache && Date.now() - statusCache.at < ttl && statusCache.value.mode === c.ttsMode) return statusCache.value;
    const off = c.ttsMode === "off" || c.ttsMode === "browser";
    const wantPiper = !off && (c.ttsMode === "auto" || c.ttsMode === "piper");
    const wantXai = !off && (c.ttsMode === "auto" || c.ttsMode === "xai");
    const [piper, xai, ffmpeg] = await Promise.all([
      wantPiper
        ? probePiper()
        : Promise.resolve({ ready: false, bin: null, voicesDir: c.piperVoicesDir, installedModels: installedModels(c.piperVoicesDir), missingModels: [], detail: `Disabled (TF_TTS_PROVIDER=${c.ttsMode})` }),
      wantXai
        ? probeXai()
        : Promise.resolve({ configured: !!c.xaiKey, ready: false, detail: `Disabled (TF_TTS_PROVIDER=${c.ttsMode})`, voiceCount: 0 }),
      hasFfmpeg(),
    ]);
    let active: TtsActive = "browser";
    if (c.ttsMode === "off") active = "off";
    else if (piper.ready && (c.ttsMode === "auto" || c.ttsMode === "piper")) active = "piper";
    else if (xai.ready && (c.ttsMode === "auto" || c.ttsMode === "xai")) active = "xai";
    const label =
      active === "piper"
        ? "Local Piper voices"
        : active === "xai"
          ? "xAI cloud voices"
          : active === "off"
            ? "Voice narration disabled on this host"
            : "Browser speech (fallback — no host TTS available)";
    const voices = VOICE_PROFILES.map((v) => ({
      id: v.id,
      label: v.label,
      blurb: v.blurb,
      gender: v.gender,
      effect: v.effect,
      piper: piper.ready && piper.installedModels.includes(v.piper.model),
      xai: xai.ready && xaiVoices.has(v.xai.voice),
    }));
    const value: TtsStatus = { mode: c.ttsMode, active, label, piper, xai, ffmpeg, voices, browserFallback: active === "browser", checkedAt: new Date().toISOString() };
    statusCache = { at: Date.now(), value };
    return value;
  }

  async function synthPiper(text: string, voiceId: string, st: TtsStatus, key: string): Promise<SynthResult> {
    const prof = voiceProfile(voiceId);
    const dir = st.piper.voicesDir;
    let model = prof.piper.model;
    let note: string | undefined;
    let speaker = prof.piper.speaker;
    if (!st.piper.installedModels.includes(model)) {
      model = st.piper.installedModels.includes(VOICE_PROFILES[0].piper.model) ? VOICE_PROFILES[0].piper.model : st.piper.installedModels[0];
      note = `voice model ${prof.piper.model} not installed; used ${model}`;
      speaker = undefined;
    }
    const sr = sampleRate(dir, model);
    const args = ["--model", path.join(dir, `${model}.onnx`), "--output_raw"];
    if (speaker != null) args.push("--speaker", String(speaker));
    if (prof.piper.lengthScale) args.push("--length_scale", String(prof.piper.lengthScale));
    const piper = spawn(st.piper.bin!, args, { stdio: "pipe", env: cpuOnlyEnv() });
    piper.stdin.on("error", () => {});
    piper.stdin.end(text);
    const fx = EFFECTS[prof.effect];
    let source: ChildProcessWithoutNullStreams = piper;
    if (fx && st.ffmpeg) {
      const ff = spawn(cfg().ffmpegBin, ["-hide_banner", "-loglevel", "error", "-f", "s16le", "-ar", String(sr), "-ac", "1", "-i", "pipe:0", "-af", fx(sr), "-f", "s16le", "-ar", String(sr), "-ac", "1", "pipe:1"], { stdio: "pipe", env: cpuOnlyEnv() });
      ff.stdin.on("error", () => {});
      piper.stdout.pipe(ff.stdin);
      piper.on("close", (code) => {
        if (code !== 0) ff.kill("SIGKILL");
      });
      source = ff;
    } else if (fx) note = [note, "ffmpeg missing: voice effect skipped"].filter(Boolean).join("; ");
    const body = await streamChild(source, wavHeader(sr, STREAM_BYTES), (pcm) => {
      remember(key, { mime: "audio/wav", buf: Buffer.concat([wavHeader(sr, pcm.length), pcm]), provider: "piper" });
    });
    return { provider: "piper", mime: "audio/wav", voiceId: prof.id, body, cached: false, note };
  }

  async function synthXai(text: string, voiceId: string, st: TtsStatus, key: string): Promise<SynthResult> {
    const c = cfg();
    const prof = voiceProfile(voiceId);
    let voice = prof.xai.voice;
    let note: string | undefined;
    if (xaiVoices.size && !xaiVoices.has(voice)) {
      note = `xAI voice ${voice} unavailable; used eve`;
      voice = "eve";
    }
    const res = await doFetch(`${c.xaiBaseUrl}/tts`, {
      method: "POST",
      headers: { authorization: `Bearer ${c.xaiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        text,
        voice_id: voice,
        language: "en",
        output_format: { codec: "mp3", sample_rate: 24000, bit_rate: 64000 },
        ...(prof.xai.speed && prof.xai.speed !== 1 ? { speed: prof.xai.speed } : {}),
      }),
    });
    if (!res.ok || !res.body) {
      const msg = (await res.text().catch(() => "")).slice(0, 200);
      if (res.status === 401 || res.status === 403) statusCache = null;
      throw new TtsFailedError(`xAI TTS failed (HTTP ${res.status})${msg ? `: ${msg}` : ""}`);
    }
    const fx = EFFECTS[prof.effect];
    if (fx && st.ffmpeg) {
      const ff = spawn(c.ffmpegBin, ["-hide_banner", "-loglevel", "error", "-f", "mp3", "-i", "pipe:0", "-af", fx(24000), "-c:a", "libmp3lame", "-b:a", "64k", "-f", "mp3", "pipe:1"], { stdio: "pipe", env: cpuOnlyEnv() });
      ff.stdin.on("error", () => {});
      (async () => {
        const reader = res.body!.getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!ff.stdin.write(Buffer.from(value))) await new Promise((r) => ff.stdin.once("drain", r));
          }
        } catch {
          /* upstream aborted */
        }
        ff.stdin.end();
      })();
      const body = await streamChild(ff, null, (all) => remember(key, { mime: "audio/mpeg", buf: all, provider: "xai" }));
      return { provider: "xai", mime: "audio/mpeg", voiceId: prof.id, body, cached: false, note };
    }
    if (fx) note = [note, "ffmpeg missing: voice effect skipped"].filter(Boolean).join("; ");
    // Pass the MP3 through as it arrives; keep a copy for replays.
    const chunks: Uint8Array[] = [];
    const tee = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctrl) {
        chunks.push(chunk);
        ctrl.enqueue(chunk);
      },
      flush() {
        remember(key, { mime: "audio/mpeg", buf: Buffer.concat(chunks), provider: "xai" });
      },
    });
    return { provider: "xai", mime: "audio/mpeg", voiceId: prof.id, body: res.body.pipeThrough(tee), cached: false, note };
  }

  async function synth(rawText: string, voiceId: string): Promise<SynthResult> {
    const text = speakableText(rawText);
    if (!text) throw new TtsFailedError("Nothing to say");
    const st = await status();
    if (st.active !== "piper" && st.active !== "xai") {
      throw new TtsUnavailableError(st.active === "off" ? "Voice narration is disabled on this host" : "No host TTS available — use the browser speech fallback", st.active);
    }
    const prof = voiceProfile(voiceId);
    const key = crypto.createHash("sha1").update(`${st.active}|${prof.id}|${text}`).digest("hex");
    const hit = cache.get(key);
    if (hit) {
      remember(key, hit);
      return { provider: hit.provider, mime: hit.mime, voiceId: prof.id, body: new Uint8Array(hit.buf), cached: true };
    }
    return st.active === "piper" ? synthPiper(text, prof.id, st, key) : synthXai(text, prof.id, st, key);
  }

  /** Buffered convenience (legacy /sessions/:id/voice route). */
  async function synthBuffer(text: string, voiceId = "narrator"): Promise<{ mime: string; buf: Buffer; provider: TtsProviderId }> {
    const r = await synth(text, voiceId);
    if (r.body instanceof Uint8Array) return { mime: r.mime, buf: Buffer.from(r.body), provider: r.provider };
    const parts: Uint8Array[] = [];
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
    }
    return { mime: r.mime, buf: Buffer.concat(parts), provider: r.provider };
  }

  return { status, synth, synthBuffer, invalidate: () => (statusCache = null) };
}
