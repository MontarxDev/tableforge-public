import { describe, it, expect } from "vitest";
import path from "node:path";
import { cpuOnlyEnv, defaultPiperBins, loadVoiceConfig } from "../src/voice/config.js";

describe("Piper discovery (local, CPU-only)", () => {
  it("finds the Tableforge venv even when Piper is not on PATH", () => {
    const bins = defaultPiperBins({ home: "/home/davis", env: {} });
    expect(bins[0]).toBe("piper-tts");
    expect(bins).toContain("piper");
    expect(bins).toContain(path.join("/home/davis", ".local/share/tableforge/piper-venv/bin/piper"));
  });

  it("tries TF_PIPER_BIN first, then the usual fallbacks", () => {
    const bins = defaultPiperBins({ home: "/tmp/home", env: { TF_PIPER_BIN: "/opt/piper/piper" } });
    expect(bins[0]).toBe("/opt/piper/piper");
    expect(bins).toContain(path.join("/tmp/home", ".local/share/tableforge/piper-venv/bin/piper"));
  });

  it("loadVoiceConfig uses those bins and never reads a cloud voice key", () => {
    const cfg = loadVoiceConfig({ TF_PIPER_BIN: "/custom/piper", XAI_API_KEY: "secret", TF_TTS_PROVIDER: "auto" });
    expect(cfg.piperBins[0]).toBe("/custom/piper");
    expect(cfg.xaiKey).toBeNull();
    expect(cfg.ttsMode).toBe("auto");
  });

  it("hides the GPU from Piper so training and the LLM keep it", () => {
    const env = cpuOnlyEnv({ PATH: "/bin", CUDA_VISIBLE_DEVICES: "0" });
    expect(env.CUDA_VISIBLE_DEVICES).toBe("-1");
    expect(env.HIP_VISIBLE_DEVICES).toBe("-1");
    expect(env.PATH).toBe("/bin");
  });
});
