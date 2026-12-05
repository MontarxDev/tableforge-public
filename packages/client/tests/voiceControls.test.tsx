import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { VoiceControls } from "../src/components/VoiceControls";
import { AudioPanel, AudioDock } from "../src/components/audio/AudioPanel";
import { NpcVoicePanel } from "../src/components/audio/NpcVoicePanel";
import { PushToTalk } from "../src/components/audio/PushToTalk";
import { ttsStatusLine, sttStatusLine } from "../src/components/audio/status";
import { deviceDefaults, type TableAudio, type VoiceStatus } from "../src/audio/useTableAudio";
import { DEFAULT_MIX } from "../src/audio/engine";

const voices = [
  { id: "narrator", label: "Narrator (deep)", blurb: "", gender: "male", effect: "none", piper: true, xai: true },
  { id: "fey", label: "Fey / spirit", blurb: "", gender: "neutral", effect: "fey", piper: false, xai: true },
];
function status(active: "piper" | "xai" | "browser" | "off", stt: "whisper" | "xai" | "off" = "off"): VoiceStatus {
  return {
    tts: {
      active,
      label: "",
      mode: "auto",
      browserFallback: active === "browser",
      ffmpeg: true,
      piper: { ready: active === "piper", bin: active === "piper" ? "piper-tts" : null, voicesDir: "/v", installedModels: [], missingModels: [], detail: active === "piper" ? "Ready" : "Piper CLI not found" },
      xai: { configured: active === "xai", ready: active === "xai", detail: active === "xai" ? "Ready — 28 xAI voices" : "No xAI key", voiceCount: active === "xai" ? 28 : 0 },
      voices: voices.map((v) => ({ ...v, piper: active === "piper" && v.piper, xai: active === "xai" && v.xai })),
    },
    stt: { active: stt, label: "", whisper: { ready: stt === "whisper", url: "http://127.0.0.1:8178", detail: "" }, xai: { configured: stt === "xai", detail: "" } },
  };
}
function fakeTa(over: Partial<TableAudio> = {}): TableAudio {
  const noop = async () => {};
  return {
    status: status("xai"),
    statusError: null,
    refreshStatus: noop,
    audio: { mood: "tavern", moodBy: "ai", narratorVoice: "narrator", npcVoices: { grimble: { npcId: "grimble", name: "Grimble", traits: "gruff dwarf", voiceId: "male-gruff", source: "auto" }, vell: { npcId: "vell", name: "Sister Vell", voiceId: "fey", source: "dm" } } },
    device: deviceDefaults("table"),
    setDevice: () => {},
    wantsSound: true,
    unlocked: false,
    supported: true,
    engineMood: "tavern",
    engineError: null,
    mix: { ...DEFAULT_MIX },
    setMix: () => {},
    unlock: async () => true,
    narrator: { speaking: false, current: null, lastProvider: null, error: null },
    stopSpeaking: () => {},
    handleEvent: () => {},
    playSfx: () => {},
    setMood: noop,
    setNpcVoice: noop,
    setNarratorVoice: noop,
    triggerSfx: noop,
    preview: noop,
    isDm: true,
    ...over,
  } as TableAudio;
}

describe("voice status is honest", () => {
  it("labels each provider truthfully", () => {
    expect(ttsStatusLine(status("piper")).text).toMatch(/local Piper \(1\/2 voices installed\)/);
    expect(ttsStatusLine(status("xai")).text).toMatch(/xAI cloud TTS \(28 voices\)/);
    expect(ttsStatusLine(status("browser"))).toMatchObject({ tone: "warn", text: expect.stringMatching(/browser speech fallback/) });
    expect(ttsStatusLine(status("off")).tone).toBe("off");
    expect(ttsStatusLine(status("xai"), { narrator: { speaking: false, current: null, lastProvider: "browser", error: null } }).text).toMatch(/fell back to browser speech/);
    expect(ttsStatusLine(null).text).toMatch(/Checking/);
    expect(sttStatusLine(status("xai", "off")).text).toMatch(/unavailable/);
    expect(sttStatusLine(status("xai", "whisper")).text).toMatch(/local Whisper/);
  });

  it("VoiceControls shows provider details and never claims Piper when it is missing", () => {
    const html = renderToStaticMarkup(<VoiceControls ta={fakeTa({ status: status("browser") })} prefs={{ reducedMotion: false }} onChange={() => {}} />);
    expect(html).toContain("browser speech fallback");
    expect(html).toMatch(/Piper \(local\):<\/b> not available/);
    expect(html).toMatch(/xAI \(cloud\):<\/b> not configured/);
    expect(html).toContain("Push-to-talk unavailable");
    // The read-aloud toggle lives once, in the Sound panel; this panel no longer duplicates it.
    expect(html).not.toContain("Read the DM aloud on this device");
  });
});

describe("sound defaults", () => {
  it("starts narration, ambience, and effects on for every screen", () => {
    for (const view of ["player", "table", "full"]) {
      expect(deviceDefaults(view)).toEqual({ narration: true, ambience: true, sfx: true });
    }
  });
});

describe("sound controls render", () => {
  it("table panel: enable-sound gate, mood chips for the DM, sliders, mute, device toggles", () => {
    const html = renderToStaticMarkup(<AudioPanel ta={fakeTa()} variant="tv" />);
    expect(html).toContain("Enable sound on this screen");
    expect(html).toMatch(/Scene: <b>Tavern<\/b>/);
    expect(html).toContain("set by AI DM");
    expect(html).toMatch(/role="radio" aria-checked="true" class="au-mood on"[^>]*>Tavern/);
    for (const m of ["Ambiance", "Dungeon", "Cave", "City", "Storm", "Combat", "Boss fight", "Victory", "Rest", "Camp", "DM", "Silence"]) expect(html).toContain(`>${m}<`);
    for (const s of ["Master", "Ambience", "Music", "Voices", "Effects"]) expect(html).toContain(`aria-label="${s} volume"`);
    expect(html).toContain("Mute");
    expect(html).toContain("Level up");
    expect(html).toContain("Trap click");
    expect(html).toContain("Rain");
    expect(html).toContain("xAI cloud TTS");
    expect(html).toContain('data-testid="dm-voice-toggle"');
    expect(html).toContain("Read the DM &amp; NPCs aloud (local, offline)");
  });

  it("players see the mood but cannot change it; unlocked screens hide the gate", () => {
    const html = renderToStaticMarkup(<AudioPanel ta={fakeTa({ isDm: false, unlocked: true })} variant="phone" />);
    expect(html).not.toContain("Enable sound");
    expect(html).not.toContain("au-moods");
    expect(html).not.toContain("Level up!");
  });

  it("dock shows mood and who is speaking", () => {
    const html = renderToStaticMarkup(<AudioDock ta={fakeTa({ unlocked: true, narrator: { speaking: true, current: { kind: "npc", name: "Grimble", voiceId: "male-gruff" }, lastProvider: "xai", error: null } })} />);
    expect(html).toContain("Tavern · Grimble speaking");
  });

  it("DM NPC voice list with overrides and auto badges", () => {
    const html = renderToStaticMarkup(<NpcVoicePanel ta={fakeTa()} />);
    expect(html).toContain("Grimble");
    expect(html).toContain("gruff dwarf");
    expect(html).toContain("Sister Vell");
    expect(html).toMatch(/aria-label="Voice for Grimble"/);
    expect(html).toMatch(/<option value="male-gruff" selected="">Gruff man/);
    expect(html).toContain('title="Back to the automatic voice"');
  });

  it("push-to-talk is disabled with a reason when the host has no STT", () => {
    const off = renderToStaticMarkup(<PushToTalk sttActive="off" onText={() => {}} />);
    expect(off).toContain('data-unavailable="true"');
    expect(off).toContain("Speech-to-text isn&#x27;t set up on this host");
    const on = renderToStaticMarkup(<PushToTalk sttActive="xai" onText={() => {}} />);
    expect(on).toContain("Talk");
  });
});
