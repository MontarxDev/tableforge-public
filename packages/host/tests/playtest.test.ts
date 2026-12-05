import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, it, expect, afterEach, beforeAll } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { captureContext, wrapLlmForCapture } from "../src/services/playtest";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const FIX = path.join(ROOT, "packages/host/tests/fixtures/companion");
let ptRoot = "";
beforeAll(() => {
  ptRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tf-playtests-"));
  process.env.TF_PLAYTEST_DIR = ptRoot;
  process.env.TF_PLAYTEST_PERF_MS = "50";
});
const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  delete process.env.TF_PLAYTEST_SYNC;
  delete process.env.TF_PLAYTEST_SYNC_SCRIPT;
});

const stubStt: any = {
  status: async () => ({ mode: "auto", active: "whisper", label: "", whisper: { ready: true, url: "", detail: "" }, xai: { configured: false, detail: "" } }),
  transcribe: async () => ({ text: "I got a 17", provider: "whisper" }),
};

async function setup() {
  const t = createTestApp({ stt: stubStt });
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const outsider = await registerUser(t.app, { displayName: "Eve" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1", name: "Lost Mine Test" } as any);
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const req = async (method: string, p: string, token: string, body?: any, raw?: Uint8Array) => {
    const r = await t.app.request(`/api${p}`, { method, headers: raw ? { authorization: `Bearer ${token}`, "content-type": "audio/wav" } : H(token), body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
    const text = await r.text();
    let json: any = text;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: r.status, body: json };
  };
  return { ...t, dm, player, outsider, campaign, session, req, base: `/sessions/${session.id}/playtest`, cbase: `/sessions/${session.id}/companion` };
}
const events = (dir: string) => fs.readFileSync(path.join(dir, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

describe("debug / playtest capture", () => {
  it("off by default, needs every player's consent, banner status for everyone, withdraw stops it", async () => {
    const s = await setup();
    expect((await s.req("GET", s.base, s.player.token)).body).toMatchObject({ on: false, consentNeeded: 1, consentGiven: 0 });
    expect((await s.req("POST", `${s.base}/capture`, s.dm.token, { on: true })).status).toBe(409);
    expect((await s.req("POST", `${s.base}/capture`, s.player.token, { on: true })).status).toBe(403);
    expect((await s.req("GET", s.base, s.outsider.token)).status).toBe(403);
    await s.req("POST", `${s.base}/consent`, s.player.token, { agree: true });
    const on = (await s.req("POST", `${s.base}/capture`, s.dm.token, { on: true })).body;
    expect(on.on).toBe(true);
    expect(path.basename(on.dir)).toMatch(/^\d{4}-\d{2}-\d{2}-lost-mine-test$/);
    expect((await s.req("GET", s.base, s.player.token)).body).not.toHaveProperty("dir");
    await s.req("POST", `${s.base}/consent`, s.player.token, { agree: false });
    expect((await s.req("GET", s.base, s.player.token)).body.on).toBe(false);
    expect(fs.existsSync(path.join(on.dir, "summary.md"))).toBe(true);
    expect(fs.existsSync(path.join(on.dir, "transcript.md"))).toBe(true);
  });

  it("keeps raw audio, logs STT/nudges/actions, marks, client logs, perf; redacts secrets; notes after; training script", { timeout: 60_000 }, async () => {
    const s = await setup();
    await s.req("POST", `${s.base}/consent`, s.player.token, { agree: true });
    await s.req("POST", `${s.cbase}/consent`, s.player.token, { agree: true });
    await s.req("POST", `${s.cbase}/recording`, s.dm.token, { on: true });
    const dir = (await s.req("POST", `${s.base}/capture`, s.dm.token, { on: true })).body.dir;
    // phone mic chunk is kept as audio/<ms>-phone-<who>.wav
    expect((await s.req("POST", `${s.cbase}/audio`, s.player.token, undefined, new Uint8Array(fs.readFileSync(path.join(FIX, "enroll-Ava.wav"))))).status).toBe(201);
    const audio = fs.readdirSync(path.join(dir, "audio"));
    expect(audio[0]).toMatch(/^\d{9}-phone-phone-[a-z0-9-]+\.wav$/);
    const r = (await s.req("POST", `${s.cbase}/segments`, s.dm.token, { text: "The goblins burst out of the brush." })).body;
    const act = await s.req("POST", `${s.cbase}/nudges/${r.nudges[0].id}`, s.dm.token, { action: "acted" });
    expect(act.status, JSON.stringify(act.body)).toBe(200);
    expect((await s.req("POST", `${s.base}/mark`, s.player.token, { note: "the DM forgot my bless" })).status).toBe(201);
    await s.req("POST", `${s.base}/client-log`, s.player.token, { device: "Pixel test", entries: [{ level: "error", msg: "boom Bearer abcdefghijklmnop12345 token=hunter2secret", at: "x" }, { level: "log", msg: "{\"authToken\":\"x\"} xai-ABCDEFGHIJKLMNOPQRSTU" }] });
    // a model call made while handling this session's request
    const llm = wrapLlmForCapture({ chatCompletion: async () => ({ choices: [{ message: { role: "assistant", content: "The goblin snarls." } }], usage: { completion_tokens: 40 } }) });
    await captureContext.run({ sessionId: s.session.id }, () => llm.chatCompletion({ model: "gemma4:12b", messages: [{ role: "system", content: "You are the DM. key: sk-ABCDEFGHIJKLMNOPQRST" }, { role: "user", content: "I attack" }], tools: [{ type: "function", function: { name: "roll" } }] }));
    await new Promise((res) => setTimeout(res, 120)); // perf sampler
    await s.req("POST", `${s.base}/capture`, s.dm.token, { on: false });
    const ev = events(dir);
    const types = new Set(ev.map((e) => e.type));
    for (const t of ["capture_start", "audio_chunk", "stt", "stt_segment", "nudge", "nudge_action", "mark", "client_log", "llm", "perf", "realtime", "capture_stop"]) expect(types, t).toContain(t);
    const l = ev.find((e) => e.type === "llm");
    expect(l).toMatchObject({ model: "gemma4:12b", tools: [{ function: { name: "roll" } }] });
    expect(l.latencyMs).toBeGreaterThanOrEqual(0);
    expect(ev.find((e) => e.type === "nudge_action").action).toBe("acted");
    const raw = fs.readFileSync(path.join(dir, "events.jsonl"), "utf8");
    for (const secret of ["abcdefghijklmnop12345", "hunter2secret", "ABCDEFGHIJKLMNOPQRSTU", "sk-ABCDEFGH", s.dm.token, s.player.token]) expect(raw).not.toContain(secret);
    // notes after the session, from a player
    expect((await s.req("POST", `${s.base}/notes`, s.player.token, { text: "Combat felt slow; loved the reaction popups." })).status).toBe(201);
    expect(fs.readFileSync(path.join(dir, "notes.md"), "utf8")).toMatch(/forgot my bless[\s\S]*Combat felt slow/);
    expect(fs.readFileSync(path.join(dir, "summary.md"), "utf8")).toMatch(/Marked moments \(1\)[\s\S]*Errors \(1\)/);
    // client logs are ignored when capture is off
    expect((await s.req("POST", `${s.base}/client-log`, s.player.token, { entries: [{ level: "log", msg: "late" }] })).body.kept).toBe(0);
    const out = JSON.parse(execFileSync("python3", [path.join(ROOT, "packaging/playtest/to-training.py"), dir]).toString());
    expect(out).toMatchObject({ candidates: 1, keep: 1, flagged: 1 });
    const cand = JSON.parse(fs.readFileSync(path.join(dir, "training-candidates.jsonl"), "utf8").trim());
    expect(cand.messages.at(-1)).toEqual({ role: "assistant", content: "The goblin snarls." });
    expect(cand.meta.flags).toContain("near_mark");
    const bugs = fs.readFileSync(path.join(dir, "bugs.md"), "utf8");
    for (const re of [/Client errors \(1\)/, /Marked moments \(1\)[\s\S]*the DM forgot my bless/, /Player \/ DM notes \(1\)[\s\S]*Combat felt slow/]) expect(bugs).toMatch(re);
  });

  it("syncs the folder on stop with the configured script (rsync over SSH in production)", async () => {
    const s = await setup();
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), "tf-sync-"));
    const fake = path.join(dest, "fake-sync.sh");
    fs.writeFileSync(fake, `#!/usr/bin/env bash\ncp -r "$1" "${dest}/" && echo "synced $(basename "$1") → $2"\n`);
    process.env.TF_PLAYTEST_SYNC = "davis@omarchy:tableforge-playtests/";
    process.env.TF_PLAYTEST_SYNC_SCRIPT = fake;
    await s.req("POST", `${s.base}/consent`, s.player.token, { agree: true });
    const dir = (await s.req("POST", `${s.base}/capture`, s.dm.token, { on: true })).body.dir;
    await s.req("POST", `${s.base}/capture`, s.dm.token, { on: false });
    for (let i = 0; i < 50 && !(await s.req("GET", s.base, s.dm.token)).body.lastSync; i++) await new Promise((r) => setTimeout(r, 50));
    expect((await s.req("GET", s.base, s.dm.token)).body.lastSync).toMatchObject({ ok: true });
    expect(fs.existsSync(path.join(dest, path.basename(dir), "summary.md"))).toBe(true);
  });
});
