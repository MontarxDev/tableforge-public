import { describe, it, expect } from "vitest";
import { runVoiceTurn } from "../src/voice/pipeline";
import { createStubSttClient } from "../src/voice/stt";
import { createStubTtsClient } from "../src/voice/tts";

describe("voice pipeline", () => {
  it("runs STT → handler → TTS", async () => {
    const out = await runVoiceTurn({
      audio: Buffer.from("fake"),
      stt: createStubSttClient("I attack the goblin"),
      tts: createStubTtsClient(),
      prefs: { muteTts: false, muteStt: false, reducedMotion: true },
      handleText: async (t) => `DM hears: ${t}`,
    });
    expect(out.playerText).toContain("attack");
    expect(out.assistantText).toContain("goblin");
    expect(out.audio?.toString()).toContain("WAV-STUB");
  });

  it("respects muteTts", async () => {
    const out = await runVoiceTurn({
      textFallback: "hello",
      stt: createStubSttClient(),
      tts: createStubTtsClient(),
      prefs: { muteTts: true, muteStt: true, reducedMotion: false },
      handleText: async () => "hi",
    });
    expect(out.audio).toBeUndefined();
  });
});
