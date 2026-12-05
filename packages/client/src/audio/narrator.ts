import { voiceForSegment, voiceProfile, type NpcVoice, type VoiceSegment } from "@tableforge/shared";
import { apiUrl, getToken } from "../api";
import type { AudioEngine } from "./engine";

export type SpokenSegment = VoiceSegment & { voiceId?: string };
export type TtsProvider = "piper" | "xai" | "browser" | "off";
export type NarratorState = {
  speaking: boolean;
  current: { kind: "narration" | "npc"; name: string; voiceId: string } | null;
  /** What actually produced the last clip (may be "browser" when host TTS failed mid-scene). */
  lastProvider: TtsProvider | null;
  error: string | null;
};

const FEMALE_HINT = /female|woman|samantha|victoria|karen|moira|tessa|zira|susan|hazel|fiona|serena|allison|ava|kate|libby|sonia|jenny|aria|emma|amy|joanna|salli|kimberly|ivy|kendra|natasha|catherine|martha/i;
const MALE_HINT = /\bmale|daniel|alex\b|fred|david|mark|george|oliver|arthur|rishi|tom|aaron|guy|ryan|brian|matthew|justin|joey|thomas|james|lee/i;

export function browserSpeechAvailable(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof (window as any).SpeechSynthesisUtterance === "function";
}

function pickBrowserVoice(voiceId: string): SpeechSynthesisVoice | null {
  if (!browserSpeechAvailable()) return null;
  const all = window.speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang));
  if (!all.length) return null;
  const prof = voiceProfile(voiceId);
  const pool =
    prof.gender === "female" ? all.filter((v) => FEMALE_HINT.test(v.name)) : prof.gender === "male" ? all.filter((v) => MALE_HINT.test(v.name) && !FEMALE_HINT.test(v.name)) : all;
  const list = pool.length ? pool : all;
  let h = 0;
  for (const c of voiceId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}

/**
 * Reads DM replies aloud segment by segment, switching voices for each NPC. Uses the host TTS
 * (Piper locally, xAI in the cloud) and falls back to the browser's speechSynthesis — and says so.
 */
export class Narrator {
  state: NarratorState = { speaking: false, current: null, lastProvider: null, error: null };
  provider: TtsProvider = "browser";
  private queue: Array<{ segments: SpokenSegment[]; book: Record<string, NpcVoice>; narrator: string }> = [];
  private running = false;
  private abort: AbortController | null = null;
  private listeners = new Set<() => void>();

  constructor(private engine: AudioEngine) {}

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private set(patch: Partial<NarratorState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  /** Queue a reply. Older queued replies are dropped so the table never falls far behind. */
  speak(segments: SpokenSegment[], book: Record<string, NpcVoice> = {}, narrator = "narrator") {
    if (this.provider === "off" || !segments.length) return;
    this.queue.push({ segments, book, narrator });
    while (this.queue.length > 2) this.queue.shift();
    void this.run();
  }

  stop() {
    this.queue = [];
    this.abort?.abort();
    if (browserSpeechAvailable()) window.speechSynthesis.cancel();
    this.set({ speaking: false, current: null });
  }

  private async fetchClip(text: string, voiceId: string, signal: AbortSignal): Promise<ArrayBuffer> {
    const res = await fetch(apiUrl("/api/tts"), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${getToken() ?? ""}` },
      body: JSON.stringify({ text, voice: voiceId }),
      signal,
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw Object.assign(new Error(j.error || `TTS HTTP ${res.status}`), { status: res.status });
    }
    return res.arrayBuffer();
  }

  private speakBrowser(text: string, voiceId: string, signal: AbortSignal): Promise<void> {
    if (!browserSpeechAvailable()) return Promise.reject(new Error("This browser has no speech synthesis"));
    const prof = voiceProfile(voiceId);
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      const v = pickBrowserVoice(voiceId);
      if (v) u.voice = v;
      u.lang = v?.lang ?? "en-US";
      u.pitch = Math.max(0, Math.min(2, prof.browser.pitch));
      u.rate = prof.browser.rate;
      u.volume = this.engine.mix.muted ? 0 : Math.min(1, this.engine.mix.master * this.engine.mix.voice);
      const done = () => {
        this.engine.setSpeaking(false);
        signal.removeEventListener("abort", cancel);
        resolve();
      };
      const cancel = () => window.speechSynthesis.cancel();
      u.onend = done;
      u.onerror = done;
      signal.addEventListener("abort", cancel);
      this.engine.setSpeaking(true);
      window.speechSynthesis.speak(u);
    });
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const job = this.queue.shift()!;
        const ctrl = new AbortController();
        this.abort = ctrl;
        const segs = job.segments.map((s) => ({ seg: s, voiceId: s.kind === "npc" && job.book[s.npcId] ? job.book[s.npcId].voiceId : s.voiceId ?? voiceForSegment(s, job.book, job.narrator) }));
        const host = this.provider === "piper" || this.provider === "xai";
        // Prefetch the next clip while the current one plays.
        const clips: Array<Promise<ArrayBuffer> | null> = segs.map(() => null);
        const get = (i: number) => {
          if (!host || i >= segs.length) return null;
          if (!clips[i]) {
            clips[i] = this.fetchClip(segs[i].seg.text, segs[i].voiceId, ctrl.signal);
            clips[i]!.catch(() => {});
          }
          return clips[i];
        };
        for (let i = 0; i < segs.length && !ctrl.signal.aborted; i++) {
          const { seg, voiceId } = segs[i];
          this.set({ speaking: true, current: { kind: seg.kind, name: seg.kind === "npc" ? seg.name : "Narrator", voiceId } });
          let usedHost = false;
          if (host) {
            try {
              const data = await get(i)!;
              get(i + 1);
              await this.engine.playVoice(data, ctrl.signal);
              usedHost = true;
              this.set({ lastProvider: this.provider, error: null });
            } catch (e: any) {
              if (ctrl.signal.aborted) break;
              this.set({ error: `Host voice failed (${e?.message ?? e}) — using browser speech` });
            }
          }
          if (!usedHost) {
            try {
              await this.speakBrowser(seg.text, voiceId, ctrl.signal);
              this.set({ lastProvider: "browser" });
            } catch (e: any) {
              this.set({ error: e?.message ?? "Speech failed" });
              break;
            }
          }
        }
      }
    } finally {
      this.running = false;
      this.abort = null;
      this.set({ speaking: false, current: null });
    }
  }
}
