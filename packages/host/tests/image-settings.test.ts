import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { createImageSettingsStore } from "../src/services/image-settings.js";

describe("image settings providers", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  function store(fetchImpl?: typeof fetch) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-imgset-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    return createImageSettingsStore({
      filePath: path.join(dir, "settings.json"),
      sessionSecret: "test-secret-32-chars-long______",
      fetchImpl,
    });
  }

  it("defaults to Pollinations off, with no key required", () => {
    const s = store();
    const v = s.publicView();
    expect(v).toMatchObject({ enabled: false, provider: "pollinations", requiresKey: false, ready: false, keyConfigured: false });
    expect(s.canGenerate()).toEqual({ ok: false, reason: "disabled" });
    expect(s.client()).toBeNull();
  });

  it("enables Pollinations without a key", () => {
    const s = store();
    const v = s.update({ enabled: true, provider: "pollinations" });
    expect(v.ready).toBe(true);
    expect(v.requiresKey).toBe(false);
    expect(s.canGenerate()).toEqual({ ok: true });
    expect(s.client()?.model).toBe("flux");
  });

  it("still requires a key for xAI Grok Imagine", () => {
    const s = store();
    s.update({ enabled: true, provider: "xai-grok-imagine" });
    expect(s.publicView().requiresKey).toBe(true);
    expect(s.publicView().ready).toBe(false);
    expect(s.canGenerate()).toEqual({ ok: false, reason: "no_key" });
    expect(s.client()).toBeNull();
  });
});
