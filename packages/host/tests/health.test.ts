import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, cleanupDb } from "./helpers/app";

describe("health", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("returns ok payload with llm provider/model and ollama compat", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.catalog).toBe("dnd.srd51.ccby.v1");
    expect(typeof body.ollama).toBe("boolean");
    expect(body.llm).toBeDefined();
    expect(body.llm.provider).toMatch(/^(ollama|xai|openai-compat)$/);
    expect(typeof body.llm.model).toBe("string");
    expect(typeof body.llm.host).toBe("string");
    expect(typeof body.llm.ok).toBe("boolean");
    // Never leak secrets in health payload
    expect(JSON.stringify(body)).not.toMatch(/api[_-]?key/i);
    expect(JSON.stringify(body)).not.toMatch(/Bearer /i);
  });

  it("reports Piper/whisper from the configured voice services (not just PATH)", async () => {
    const tts = { status: async () => ({ active: "piper", piper: { ready: true } }) } as any;
    const stt = { status: async () => ({ active: "whisper", whisper: { ready: true } }) } as any;
    const { app, db, dbPath } = createTestApp({ tts, stt });
    cleanups.push(() => cleanupDb(db, dbPath));
    const body = await (await app.request("/api/health")).json();
    expect(body.piper).toBe(true);
    expect(body.whisper).toBe(true);
    expect(body.voice).toEqual({ tts: "piper", stt: "whisper" });
  });

  it("reports playtest: false unless TF_PLAYTEST is set", async () => {
    const prev = process.env.TF_PLAYTEST;
    delete process.env.TF_PLAYTEST;
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const body = await (await app.request("/api/health")).json();
    expect(body.playtest).toBe(false);
    process.env.TF_PLAYTEST = "1";
    const on = await (await app.request("/api/health")).json();
    expect(on.playtest).toBe(true);
    if (prev === undefined) delete process.env.TF_PLAYTEST;
    else process.env.TF_PLAYTEST = prev;
  });
});
