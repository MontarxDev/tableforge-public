import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { diceBus } from "../dice3d/bus";
import { AMBIENCE_LOOPS, barkTraits, sfxForEvent, type AmbienceLoopId, type CombatFx, type NpcVoice, type SceneMood, type SfxId } from "@tableforge/shared";
import { api } from "../api";
import { audioEngine, type Mix } from "./engine";
import { Narrator, browserSpeechAvailable, type NarratorState, type TtsProvider } from "./narrator";

export type VoiceStatus = {
  tts: {
    active: TtsProvider;
    label: string;
    mode: string;
    browserFallback: boolean;
    ffmpeg: boolean;
    piper: { ready: boolean; bin: string | null; voicesDir: string; installedModels: string[]; missingModels: string[]; detail: string };
    xai: { configured: boolean; ready: boolean; detail: string; voiceCount: number };
    voices: Array<{ id: string; label: string; blurb: string; gender: string; effect: string; piper: boolean; xai: boolean }>;
  };
  stt: { active: "whisper" | "xai" | "off"; label: string; whisper: { ready: boolean; url: string; detail: string }; xai: { configured: boolean; detail: string } };
};

export type AudioState = { mood: SceneMood | null; moodBy: string | null; narratorVoice: string; npcVoices: Record<string, NpcVoice>; mix?: Mix; overlay?: AmbienceLoopId | null };

/** Which sounds this device plays. Sound starts on; Mute and the header button turn it off. */
export type DeviceAudio = { narration: boolean; ambience: boolean; sfx: boolean };
const DEVICE_KEY = "tf_audio_device";

export function deviceDefaults(_view: string): DeviceAudio {
  return { narration: true, ambience: true, sfx: true };
}
function loadDevice(view: string): DeviceAudio {
  try {
    const saved = JSON.parse(localStorage.getItem(DEVICE_KEY) ?? "{}")[view] ?? {};
    return { ...deviceDefaults(view), ...saved };
  } catch {
    return deviceDefaults(view);
  }
}

const engine = audioEngine();
let narratorSingleton: Narrator | null = null;
const narrator = () => (narratorSingleton ??= new Narrator(engine));

function useEngine() {
  const [, force] = useState(0);
  useEffect(() => engine.subscribe(() => force((n) => n + 1)), []);
  return engine;
}
function useNarratorState(): NarratorState {
  const n = narrator();
  return useSyncExternalStore(
    (fn) => n.subscribe(fn),
    () => n.state,
  );
}

export function useTableAudio(opts: { campaignId: string; view: string; isDm: boolean; sessionId: string | null }) {
  const eng = useEngine();
  const narr = useNarratorState();
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [audio, setAudio] = useState<AudioState>({ mood: null, moodBy: null, narratorVoice: "narrator", npcVoices: {} });
  const [device, setDeviceState] = useState<DeviceAudio>(() => loadDevice(opts.view));
  const deviceRef = useRef(device);
  deviceRef.current = device;
  const audioRef = useRef(audio);
  audioRef.current = audio;
  const lastLocalMix = useRef(0);
  const bedsRef = useRef<Record<string, { music?: string | null; ambience?: string | null }>>({});

  const playMood = (mood: SceneMood | null) => {
    const beds = mood ? bedsRef.current[mood] : undefined;
    engine.setLibraryBeds(beds ? { music: beds.music ?? null, ambience: beds.ambience ?? null } : null);
    return engine.setMood(mood);
  };

  const reloadLibraryBeds = useCallback(async () => {
    try {
      const r = await api<{ moods: Record<string, { music?: string | null; ambience?: string | null }> }>(`/api/campaigns/${opts.campaignId}/library/moods`);
      bedsRef.current = r.moods ?? {};
    } catch {
      bedsRef.current = {};
    }
    if (deviceRef.current.ambience) await playMood(audioRef.current.mood);
  }, [opts.campaignId]);

  useEffect(() => setDeviceState(loadDevice(opts.view)), [opts.view]);

  const refreshStatus = useCallback(async (force = false) => {
    try {
      const s = await api<VoiceStatus>(`/api/voice/status${force ? "?refresh=1" : ""}`);
      setStatus(s);
      setStatusError(null);
      narrator().provider = s.tts.active === "browser" && !browserSpeechAvailable() ? "off" : s.tts.active;
    } catch (e: any) {
      setStatusError(e.message ?? "Voice status unavailable");
      narrator().provider = browserSpeechAvailable() ? "browser" : "off";
    }
  }, []);

  const refreshAudio = useCallback(async () => {
    try {
      const a = await api<AudioState>(`/api/campaigns/${opts.campaignId}/audio`);
      setAudio(a);
      return a;
    } catch {
      return null;
    }
  }, [opts.campaignId]);

  useEffect(() => {
    void refreshStatus();
    void (async () => {
      const a = await refreshAudio();
      try {
        const r = await api<{ moods: Record<string, { music?: string | null; ambience?: string | null }> }>(`/api/campaigns/${opts.campaignId}/library/moods`);
        bedsRef.current = r.moods ?? {};
      } catch {
        /* the library is local; a missing route just leaves the stock beds */
      }
      if (!a) return;
      if (a.mix) engine.setMix({ ...a.mix });
      if (deviceRef.current.ambience) {
        void playMood(a.mood);
        void engine.setOverlay(a.overlay ? AMBIENCE_LOOPS[a.overlay].url : null);
      }
    })();
  }, [refreshStatus, refreshAudio, opts.campaignId]);

  // Browsers block sound until a gesture. The first click or key starts the beds that are already queued.
  useEffect(() => {
    const onGesture = () => {
      if (engine.unlocked) return;
      void engine.unlock().then((ok) => {
        if (!ok || !deviceRef.current.ambience) return;
        const a = audioRef.current;
        if (a.mood) void playMood(a.mood);
        if (a.overlay) void engine.setOverlay(AMBIENCE_LOOPS[a.overlay].url);
      });
    };
    window.addEventListener("pointerdown", onGesture);
    window.addEventListener("keydown", onGesture);
    return () => {
      window.removeEventListener("pointerdown", onGesture);
      window.removeEventListener("keydown", onGesture);
    };
  }, []);

  // Device toggles take effect immediately.
  useEffect(() => {
    void playMood(device.ambience ? audioRef.current.mood : null);
    void engine.setOverlay(device.ambience && audioRef.current.overlay ? AMBIENCE_LOOPS[audioRef.current.overlay].url : null);
    if (!device.narration) narrator().stop();
  }, [device.ambience, device.narration]);

  const setDevice = useCallback(
    (patch: Partial<DeviceAudio>) => {
      setDeviceState((d) => {
        const next = { ...d, ...patch };
        try {
          const all = JSON.parse(localStorage.getItem(DEVICE_KEY) ?? "{}");
          all[opts.view] = next;
          localStorage.setItem(DEVICE_KEY, JSON.stringify(all));
        } catch {
          /* ignore */
        }
        return next;
      });
    },
    [opts.view],
  );

  const playSfx = useCallback((id: SfxId) => {
    if (deviceRef.current.sfx) void engine.playSfx(id);
  }, []);

  /** First narrator sentence already spoken from the live stream (TTS starts before the turn finishes). */
  const leadRef = useRef<{ streamId: string; text: string } | null>(null);
  /** Live narration stream: speak the lead sentence as soon as it is complete; stop it if the round resets. */
  const handleStream = useCallback((msg: { streamId: string; phase: string; lead?: string | null }) => {
    if (!deviceRef.current.narration) return;
    if (msg.phase === "reset" || msg.phase === "done") {
      if (msg.phase === "reset" && leadRef.current?.streamId === msg.streamId) {
        narrator().stop();
        leadRef.current = null;
      }
      return;
    }
    if (msg.lead && leadRef.current?.streamId !== msg.streamId) {
      leadRef.current = { streamId: msg.streamId, text: msg.lead };
      const a = audioRef.current;
      narrator().speak([{ kind: "narration", text: msg.lead } as any], a.npcVoices, a.narratorVoice);
    }
  }, []);

  /** Feed every live table event through here. */
  const handleEvent = useCallback(
    (ev: { kind: string; payload: any }) => {
      const p = ev.payload ?? {};
      if (ev.kind === "scene_mood") {
        setAudio((a) => ({ ...a, mood: p.mood ?? null, moodBy: p.by ?? null }));
        if (deviceRef.current.ambience) void playMood(p.mood ?? null);
        return;
      }
      if (ev.kind === "audio_mix" && p.mix) {
        setAudio((a) => ({ ...a, mix: p.mix }));
        // While this device is dragging a slider, an older echo of its own change must not pull the slider back.
        if (Date.now() - lastLocalMix.current > 1500) engine.setMix({ ...p.mix });
        return;
      }
      if (ev.kind === "scene_overlay") {
        const overlay = p.overlay ?? null;
        setAudio((a) => ({ ...a, overlay }));
        if (deviceRef.current.ambience) void engine.setOverlay(overlay ? AMBIENCE_LOOPS[overlay as AmbienceLoopId]?.url ?? null : null);
        return;
      }
      if (ev.kind === "npc_voice") {
        void refreshAudio();
        return;
      }
      if (ev.kind === "assistant_message") {
        if (!deviceRef.current.narration) return;
        let segs = Array.isArray(p.segments) && p.segments.length ? p.segments : p.text ? [{ kind: "narration", text: p.text }] : [];
        const lead = leadRef.current;
        if (lead && p.streamId && lead.streamId === p.streamId) {
          leadRef.current = null;
          segs = withoutSpokenLead(segs, lead.text);
          if (!segs) {
            // The final reply was rewritten (rules check): say the real one from the top.
            narrator().stop();
            segs = Array.isArray(p.segments) && p.segments.length ? p.segments : [{ kind: "narration", text: p.text }];
          }
        }
        // Pick up NPCs that were just auto-assigned before speaking.
        const a = audioRef.current;
        narrator().speak(segs, a.npcVoices, a.narratorVoice);
        if (segs.some((s: any) => s.kind === "npc" && !a.npcVoices[s.npcId])) void refreshAudio();
        return;
      }
      if (ev.kind === "sfx" && p.sfx) {
        playSfx(p.sfx);
        return;
      }
      const s = sfxForEvent(ev);
      if (s === "crit" || s === "fumble") {
        // Dice clatter now; the crit/fumble sting when the 3D dice land.
        playSfx("dice");
        diceBus.afterLanding(() => playSfx(s));
      } else if (s) playSfx(s);
    },
    [refreshAudio, playSfx],
  );

  /** Combat fx (Phase 3.4): a crit sting, and monster barks spoken in a fitting local voice when narration is on. */
  const lastBark = useRef(0);
  const handleFx = useCallback(
    (fx: CombatFx[]) => {
      if (fx.some((f) => f.kind === "crit") && deviceRef.current.sfx) playSfx("crit");
      const bark = fx.find((f) => f.kind === "bark" && f.text);
      if (!bark || !deviceRef.current.narration) return;
      const n = narrator();
      // Never talk over the DM, and at most one bark every few seconds.
      if (n.state?.speaking || Date.now() - lastBark.current < 4000) return;
      lastBark.current = Date.now();
      const name = bark.attackerName ?? "Monster";
      n.speak([{ kind: "npc", npcId: `bark-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, name, traits: barkTraits(name), text: bark.text! } as any], audioRef.current.npcVoices, audioRef.current.narratorVoice);
    },
    [playSfx],
  );

  const setMood = useCallback(
    async (mood: SceneMood | null) => {
      await engine.unlock();
      await api(`/api/campaigns/${opts.campaignId}/mood`, { method: "POST", body: JSON.stringify({ mood, sessionId: opts.sessionId }) });
    },
    [opts.campaignId, opts.sessionId],
  );
  const setNpcVoice = useCallback(
    async (npcId: string, voiceId: string | null, name?: string) => {
      const r = await api<{ npcVoices: Record<string, NpcVoice> }>(`/api/campaigns/${opts.campaignId}/npc-voices/${encodeURIComponent(npcId)}`, {
        method: "PUT",
        body: JSON.stringify({ voiceId, name, sessionId: opts.sessionId }),
      });
      setAudio((a) => ({ ...a, npcVoices: r.npcVoices }));
    },
    [opts.campaignId, opts.sessionId],
  );
  const setNarratorVoice = useCallback(
    async (voiceId: string) => {
      await api(`/api/campaigns/${opts.campaignId}/narrator-voice`, { method: "PUT", body: JSON.stringify({ voiceId, sessionId: opts.sessionId }) });
      setAudio((a) => ({ ...a, narratorVoice: voiceId }));
    },
    [opts.campaignId, opts.sessionId],
  );
  const applyingRemoteMix = useRef(false);
  const setMix = useCallback(
    (patch: Partial<Mix>) => {
      engine.setMix(patch);
      lastLocalMix.current = Date.now();
      const { muted: _muted, ...volumes } = patch;
      if (!Object.keys(volumes).length) return;
      if (applyingRemoteMix.current) return;
      void api(`/api/campaigns/${opts.campaignId}/mix`, { method: "POST", body: JSON.stringify({ ...volumes, sessionId: opts.sessionId }) }).catch(() => undefined);
    },
    [opts.campaignId, opts.sessionId],
  );
  const setOverlay = useCallback(
    async (overlay: AmbienceLoopId | null) => {
      await engine.unlock();
      await api(`/api/campaigns/${opts.campaignId}/overlay`, { method: "POST", body: JSON.stringify({ overlay, sessionId: opts.sessionId }) });
      setAudio((a) => ({ ...a, overlay }));
    },
    [opts.campaignId, opts.sessionId],
  );
  const triggerSfx = useCallback(
    async (sfx: SfxId) => {
      await engine.unlock();
      await api(`/api/campaigns/${opts.campaignId}/sfx`, { method: "POST", body: JSON.stringify({ sfx, sessionId: opts.sessionId }) });
    },
    [opts.campaignId, opts.sessionId],
  );

  const preview = useCallback(async (voiceId: string, line = "Well met, travelers. The road ahead is dark.") => {
    if (!engine.unlocked) await engine.unlock();
    narrator().speak([{ kind: "npc", npcId: "_preview", name: "Preview", text: line, voiceId } as any], {}, "narrator");
  }, []);

  const unlock = useCallback(async () => {
    const ok = await engine.unlock();
    // Prime speechSynthesis inside the same gesture (iOS / Safari need it).
    if (browserSpeechAvailable()) window.speechSynthesis.getVoices();
    return ok;
  }, []);

  const wantsSound = device.narration || device.ambience || device.sfx;

  return useMemo(
    () => ({
      status,
      statusError,
      refreshStatus,
      audio,
      device,
      setDevice,
      wantsSound,
      unlocked: eng.unlocked,
      supported: eng.supported,
      engineMood: eng.mood,
      engineError: eng.lastError,
      mix: eng.mix as Mix,
      setMix,
      setOverlay,
      unlock,
      narrator: narr,
      stopSpeaking: () => narrator().stop(),
      handleEvent,
      handleStream,
      handleFx,
      playSfx,
      setMood,
      reloadLibraryBeds,
      setNpcVoice,
      setNarratorVoice,
      triggerSfx,
      preview,
      isDm: opts.isDm,
    }),
    [status, statusError, refreshStatus, audio, device, setDevice, wantsSound, eng.unlocked, eng.supported, eng.mood, eng.lastError, eng.mix, unlock, narr, handleEvent, handleStream, handleFx, playSfx, setMood, reloadLibraryBeds, setNpcVoice, setNarratorVoice, triggerSfx, setMix, setOverlay, preview, opts.isDm],
  );
}

export type TableAudio = ReturnType<typeof useTableAudio>;

const norm = (t: string) => t.replace(/\s+/g, " ").trim();
/** Segments minus the lead sentence the stream already spoke; null when the reply no longer starts with it. */
export function withoutSpokenLead(segs: any[], lead: string): any[] | null {
  const i = segs.findIndex((s) => s.kind === "narration" && norm(s.text ?? ""));
  if (i !== 0) return null;
  const first = norm(segs[0].text);
  const l = norm(lead);
  if (!first.startsWith(l)) return null;
  const rest = first.slice(l.length).trim();
  return rest ? [{ ...segs[0], text: rest }, ...segs.slice(1)] : segs.slice(1);
}
