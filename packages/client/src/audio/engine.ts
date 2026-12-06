import { MOOD_TRACKS, SFX, type SceneMood, type SfxId } from "@tableforge/shared";

/**
 * Table audio engine (Web Audio). Two looping beds (ambience + music) that crossfade when the
 * scene mood changes, one-shot SFX, and a voice bus that ducks the beds while someone speaks.
 * Browsers only allow sound after a tap, so nothing plays until unlock() runs from a click.
 */
export type Mix = { master: number; ambience: number; music: number; voice: number; sfx: number; muted: boolean };
export const DEFAULT_MIX: Mix = { master: 0.8, ambience: 0.55, music: 0.4, voice: 1, sfx: 0.7, muted: false };
const MIX_KEY = "tf_audio_mix";
const FADE = 2.5;

export function loadMix(): Mix {
  try {
    return { ...DEFAULT_MIX, ...JSON.parse(localStorage.getItem(MIX_KEY) ?? "{}") };
  } catch {
    return { ...DEFAULT_MIX };
  }
}

type Layer = { src: AudioBufferSourceNode; gain: GainNode; url: string };
type Listener = () => void;

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private bus: Record<"ambience" | "music" | "voice" | "sfx", GainNode> = {} as any;
  private duck!: GainNode;
  private layers: { ambience: Layer | null; music: Layer | null; overlay: Layer | null } = { ambience: null, music: null, overlay: null };
  /** Bumped on every swap of a bed; a swap that finishes loading after a newer one started must not start its loop. */
  private seq = { ambience: 0, music: 0, overlay: 0 };
  private analyser: AnalyserNode | null = null;
  private buffers = new Map<string, Promise<AudioBuffer>>();
  private listeners = new Set<Listener>();
  mix: Mix = loadMix();
  mood: SceneMood | null = null;
  /** Uploaded tracks that stand in for the stock beds of the current mood. */
  libraryBeds: { music: string | null; ambience: string | null } | null = null;
  lastError: string | null = null;
  private speaking = 0;

  get unlocked() {
    return !!this.ctx && this.ctx.state === "running";
  }
  get supported() {
    return typeof window !== "undefined" && !!(window.AudioContext || (window as any).webkitAudioContext);
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private emit() {
    for (const fn of this.listeners) fn();
  }

  /** Must be called from a user gesture (tap / click). */
  async unlock(): Promise<boolean> {
    if (!this.supported) {
      this.lastError = "This browser has no Web Audio support";
      this.emit();
      return false;
    }
    if (!this.ctx) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      // Read-only tap used by the self-check (level()); it makes no sound of its own.
      this.analyser = this.ctx.createAnalyser?.() ?? null;
      if (this.analyser) {
        this.analyser.fftSize = 1024;
        this.master.connect(this.analyser);
      }
      this.duck = this.ctx.createGain();
      this.duck.connect(this.master);
      for (const k of ["ambience", "music"] as const) {
        this.bus[k] = this.ctx.createGain();
        this.bus[k].connect(this.duck);
      }
      for (const k of ["voice", "sfx"] as const) {
        this.bus[k] = this.ctx.createGain();
        this.bus[k].connect(this.master);
      }
      this.applyMix();
    }
    try {
      await this.ctx.resume();
    } catch {
      /* ignore */
    }
    const want = this.mood;
    this.mood = null;
    if (want) void this.setMood(want);
    this.emit();
    return this.unlocked;
  }

  setMix(patch: Partial<Mix>) {
    this.mix = { ...this.mix, ...patch };
    try {
      localStorage.setItem(MIX_KEY, JSON.stringify(this.mix));
    } catch {
      /* private mode */
    }
    this.applyMix();
    this.emit();
  }

  private applyMix() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.mix.muted ? 0 : this.mix.master, t, 0.05);
    for (const k of ["ambience", "music", "voice", "sfx"] as const) this.bus[k].gain.setTargetAtTime(this.mix[k], t, 0.05);
  }

  private load(url: string): Promise<AudioBuffer> {
    let p = this.buffers.get(url);
    if (!p) {
      p = fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
          return r.arrayBuffer();
        })
        .then((ab) => this.ctx!.decodeAudioData(ab));
      p.catch(() => this.buffers.delete(url));
      this.buffers.set(url, p);
    }
    return p;
  }

  private async swap(kind: "ambience" | "music" | "overlay", url: string | null) {
    if (!this.ctx) return;
    // Claim this bed first: any swap still loading is now stale and will not start its loop.
    const mine = ++this.seq[kind];
    const cur = this.layers[kind];
    if (cur?.url === url) return;
    const t = this.ctx.currentTime;
    if (cur) {
      cur.gain.gain.cancelScheduledValues(t);
      cur.gain.gain.setValueAtTime(cur.gain.gain.value, t);
      cur.gain.gain.linearRampToValueAtTime(0, t + FADE);
      cur.src.stop(t + FADE + 0.1);
      cur.src.onended = () => {
        cur.src.disconnect();
        cur.gain.disconnect();
      };
      this.layers[kind] = null;
    }
    if (!url) return;
    const buf = await this.load(url);
    if (!this.ctx || this.seq[kind] !== mine) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    const bus = kind === "overlay" ? this.bus.ambience : this.bus[kind];
    src.connect(gain).connect(bus);
    const now = this.ctx.currentTime;
    // Start at a random point so repeated scenes don't always open identically.
    src.start(now, Math.random() * Math.max(0, buf.duration - 1));
    gain.gain.linearRampToValueAtTime(1, now + FADE);
    this.layers[kind] = { src, gain, url };
  }

  /** Output level (RMS, 0..1) at the master bus; 0 until sound is unlocked. */
  level(): number {
    if (!this.analyser) return 0;
    const d = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(d);
    let sum = 0;
    for (const v of d) sum += v * v;
    return Math.sqrt(sum / d.length);
  }

  /** What is playing right now (loop urls, bus gains, output level). Used by tests and the real-run check. */
  debug() {
    const g = (n: GainNode | undefined) => (n ? n.gain.value : null);
    return {
      unlocked: this.unlocked,
      mood: this.mood,
      loops: { ambience: this.layers.ambience?.url ?? null, music: this.layers.music?.url ?? null, overlay: this.layers.overlay?.url ?? null },
      gains: { master: g(this.master), ambience: g(this.bus.ambience), music: g(this.bus.music), sfx: g(this.bus.sfx), voice: g(this.bus.voice) },
      mix: this.mix,
      level: this.level(),
    };
  }

  /** Uploaded music or ambience for the mood that is about to play. Null uses the stock beds. */
  setLibraryBeds(beds: { music?: string | null; ambience?: string | null } | null) {
    this.libraryBeds = beds ? { music: beds.music || null, ambience: beds.ambience || null } : null;
  }

  /** Crossfade to a mood's beds (null = fade to silence). Remembered until unlocked. */
  async setMood(mood: SceneMood | null) {
    const prev = this.mood;
    this.mood = mood;
    this.emit();
    if (!this.unlocked) return;
    try {
      const tr = mood ? MOOD_TRACKS[mood] : null;
      const music = this.libraryBeds?.music || tr?.music || null;
      const ambience = this.libraryBeds?.ambience || tr?.ambience || null;
      await Promise.all([this.swap("ambience", ambience), this.swap("music", music)]);
      if (tr?.stinger && prev !== mood && !this.libraryBeds?.music) void this.playUrl(tr.stinger, "sfx");
      this.lastError = null;
    } catch (e: any) {
      this.lastError = `Couldn't load scene audio (${e?.message ?? e})`;
    }
    this.emit();
  }

  /** Layer a named ambience loop (rain, fire, …) on top of the mood beds. */
  async setOverlay(url: string | null) {
    if (!this.unlocked) {
      this.emit();
      return;
    }
    try {
      await this.swap("overlay", url);
      this.lastError = null;
    } catch (e: any) {
      this.lastError = `Couldn't load ambience (${e?.message ?? e})`;
    }
    this.emit();
  }

  async playUrl(url: string, busName: "sfx" | "voice" = "sfx") {
    if (!this.unlocked) return;
    try {
      const buf = await this.load(url);
      const src = this.ctx!.createBufferSource();
      src.buffer = buf;
      src.connect(this.bus[busName]);
      src.start();
    } catch {
      /* missing sfx shouldn't break the table */
    }
  }

  playSfx(id: SfxId) {
    const key = id === "dice" && Math.random() < 0.5 ? "dice2" : id;
    const urls = [`/api/audio/custom/sfx/${key}.ogg`, SFX[key]];
    return (async () => {
      for (const url of urls) {
        if (!this.unlocked) return;
        try {
          const buf = await this.load(url);
          const src = this.ctx!.createBufferSource();
          src.buffer = buf;
          src.connect(this.bus.sfx);
          src.start();
          return;
        } catch {
          /* try the next source */
        }
      }
    })();
  }

  /** Duck the beds while a voice speaks (also used by the browser-speech fallback). */
  setSpeaking(on: boolean) {
    this.speaking = Math.max(0, this.speaking + (on ? 1 : -1));
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.duck.gain.setTargetAtTime(this.speaking ? 0.35 : 1, t, 0.25);
  }

  /** Decode + play one voice clip; resolves when it finishes (or is stopped). */
  async playVoice(data: ArrayBuffer, signal?: AbortSignal): Promise<void> {
    if (!this.unlocked) throw new Error("Sound is not enabled on this device yet");
    const buf = await this.ctx!.decodeAudioData(data);
    if (signal?.aborted) return;
    const src = this.ctx!.createBufferSource();
    src.buffer = buf;
    src.connect(this.bus.voice);
    this.setSpeaking(true);
    await new Promise<void>((resolve) => {
      const done = () => {
        signal?.removeEventListener("abort", stop);
        resolve();
      };
      const stop = () => {
        try {
          src.stop();
        } catch {
          /* already stopped */
        }
      };
      src.onended = done;
      signal?.addEventListener("abort", stop);
      src.start();
    });
    this.setSpeaking(false);
  }
}

let shared: AudioEngine | null = null;
export function audioEngine(): AudioEngine {
  if (!shared) {
    shared = new AudioEngine();
    if (typeof window !== "undefined") (window as any).__tfAudio = shared;
  }
  return shared;
}
