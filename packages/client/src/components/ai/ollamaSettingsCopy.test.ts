import { describe, expect, it } from "vitest";
import { FLASH_TOOLTIP, runningLabel, statusLine } from "./ollamaSettingsCopy";

describe("flash attention setting copy", () => {
  it("the tooltip says faster, less VRAM, and that it restarts / reloads the model", () => {
    expect(FLASH_TOOLTIP).toMatch(/faster/);
    expect(FLASH_TOOLTIP).toMatch(/VRAM/);
    expect(FLASH_TOOLTIP).toMatch(/restarts Ollama and reloads/);
  });
  it("says clearly when the app can't apply it itself", () => {
    expect(statusLine({ flashAttention: "on", managed: false, pid: null, running: null, note: "Ollama on this computer wasn't started by Tableforge, so the app can't restart it." })).toMatch(/can't restart it/);
  });
  it("reports a restart and the running value", () => {
    expect(statusLine({ flashAttention: "on", managed: true, pid: 42, running: "1", note: null, applied: true, restarted: true })).toMatch(/PID 42/);
    expect(runningLabel("unset")).toMatch(/Auto/);
    expect(runningLabel("1")).toBe("On");
    expect(runningLabel("0")).toBe("Off");
  });
});
