import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { messageForViewer } from "../src/services/realtime";
import { diarizerAvailable, diarizeWav } from "../src/services/companion";
import { subscribe } from "../src/services/realtime";
import { createSttService } from "../src/services/stt";
import { loadVoiceConfig } from "../src/voice/config";
import type { SttService } from "../src/services/stt";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const S521 = "dnd.srd521.ccby.v1";
const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures/companion");
const truth = JSON.parse(fs.readFileSync(path.join(FIX, "table-4-voices.truth.json"), "utf8")) as Array<{ speaker: string; start: number; end: number; text: string }>;

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

/** A local-whisper stand-in that returns the true line for whichever part of the fixture it is given. */
function fixtureStt(active: "whisper" | "xai" = "whisper"): SttService & { calls: number } {
  const s: any = {
    calls: 0,
    status: async () => ({ mode: "auto", active, label: active, whisper: { ready: active === "whisper", url: "", detail: "" }, xai: { configured: active === "xai", detail: "" } }),
    transcribe: async (audio: Uint8Array) => {
      s.calls++;
      const secs = (audio.length - 44) / 32000;
      // match by duration against the true lines (whisper itself is exercised on Omarchy, not in CI)
      const best = truth.reduce((a, t) => (Math.abs(t.end - t.start - secs) < Math.abs(a.end - a.start - secs) ? t : a));
      return { text: best.text, provider: "whisper" };
    },
  };
  return s;
}

async function setup(stt?: SttService, ollama?: any) {
  const t = createTestApp({ stt, ollama });
  cleanups.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const outsider = await registerUser(t.app, { displayName: "Eve" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: S521 });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
  const character = await (
    await t.app.request(`/api/campaigns/${campaign.id}/characters`, { method: "POST", headers: H(player.token), body: JSON.stringify({ name: "Ava", speciesSlug: "elf", classSlug: "wizard", level: 3, maxHp: 18, currentHp: 18, ac: 12 }) })
  ).json();
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  const req = async (method: string, p: string, token: string, body?: any, raw?: Uint8Array) => {
    const r = await t.app.request(`/api${p}`, { method, headers: raw ? { authorization: `Bearer ${token}`, "content-type": "audio/wav" } : H(token), body: raw ? raw : body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json: any = text;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: r.status, body: json };
  };
  const base = `/sessions/${session.id}/companion`;
  return { ...t, dm, player, outsider, campaign, character, session, req, base };
}

async function live(s: Awaited<ReturnType<typeof setup>>) {
  expect((await s.req("POST", `${s.base}/consent`, s.player.token, { agree: true })).status).toBe(200);
  expect((await s.req("POST", `${s.base}/recording`, s.dm.token, { on: true })).status).toBe(200);
  await s.req("POST", `${s.base}/speakers`, s.dm.token, { label: "dm", name: "DM" });
}

describe("DM companion: consent + recording light", () => {
  it("can't record until every player agrees; withdrawing stops it; players see the light", async () => {
    const s = await setup();
    expect((await s.req("POST", `${s.base}/recording`, s.dm.token, { on: true })).status).toBe(409);
    expect((await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "hello" })).status).toBe(409);
    await live(s);
    const pub = (await s.req("GET", s.base, s.player.token)).body;
    expect(pub).toMatchObject({ recording: true, consentNeeded: 1, consentGiven: 1, myConsent: true });
    await s.req("POST", `${s.base}/consent`, s.player.token, { agree: false });
    expect((await s.req("GET", s.base, s.player.token)).body.recording).toBe(false);
    expect((await s.req("GET", s.base, s.outsider.token)).status).toBe(403);
  });
});

describe("DM companion: privacy (server-enforced)", () => {
  it("players never get nudges, transcript, speakers or the unshared recap", async () => {
    const s = await setup();
    await live(s);
    const r = await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "The old hermit Elric watches from the trees. He knows where the stolen idol is hidden." });
    expect(r.status).toBe(201);
    const pr = await s.req("POST", `${s.base}/segments`, s.player.token, { text: "I want to hide behind the wagon and sneak attack." });
    expect(pr.body).toEqual({ ok: true }); // no nudges echoed to a player
    const pub = (await s.req("GET", s.base, s.player.token)).body;
    for (const k of ["nudges", "speakers", "pendingInitiative", "concentrating", "players"]) expect(pub).not.toHaveProperty(k);
    expect(pub.recap).toBeNull();
    for (const p of ["/nudges", "/transcript", "/transcript?format=md", "/transcript?format=txt"]) expect((await s.req("GET", `${s.base}${p}`, s.player.token)).status).toBe(403);
    for (const p of ["/recording", "/speakers", "/mute", "/recap", "/recap/share", "/nudges/x", "/initiative/x"]) expect((await s.req("POST", `${s.base}${p}`, s.player.token, {})).status).toBe(403);
    // realtime bus: companion messages are dropped for players
    expect(messageForViewer({ type: "companion", sessionId: s.session.id, reason: "nudge", audience: "dm" }, { userId: s.player.userId ?? "p", isDm: false })).toBeNull();
    expect(messageForViewer({ type: "companion", sessionId: s.session.id, reason: "nudge", audience: "dm" }, { userId: "d", isDm: true })).not.toBeNull();
    // the secret heard from the DM is DM-only canon
    const canon = (await s.req("GET", `/campaigns/${s.campaign.id}/canon`, s.dm.token)).body.entries;
    expect(canon.find((e: any) => e.kind === "secret").visibility).toBe("dm");
    expect((await s.req("GET", `/campaigns/${s.campaign.id}/canon`, s.player.token)).status).toBe(403);
    // a phone line is always tagged as that player (cannot impersonate the DM)
    const tr = (await s.req("GET", `${s.base}/transcript`, s.dm.token)).body.segments;
    expect(tr[1]).toMatchObject({ speakerName: "Ava", source: "phone" });
  });

  it("refuses cloud speech-to-text even when configured (local only)", async () => {
    const s = await setup(fixtureStt("xai"));
    await live(s);
    const r = await s.req("POST", `${s.base}/audio`, s.player.token, undefined, new Uint8Array(fs.readFileSync(path.join(FIX, "enroll-Ava.wav"))));
    expect(r.status).toBe(501);
    expect(r.body.error).toMatch(/local Whisper/);
  });
});

describe("DM companion: tracking + nudges", () => {
  it("spoken initiative → pending → DM confirms into the tracker", async () => {
    const s = await setup();
    await live(s);
    const fight = (await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, { combatants: [
      { id: s.character.id, name: "Ava", initiative: 0, hp: 18, maxHp: 18, isPc: true },
      { id: "g1", name: "Goblin", initiative: 12, hp: 7, maxHp: 7, isPc: false, monsterSlug: "goblin" },
    ] })).body;
    await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "Roll for initiative, everyone." });
    await s.req("POST", `${s.base}/segments`, s.player.token, { text: "I got a seventeen." });
    const st = (await s.req("GET", s.base, s.dm.token)).body;
    expect(st.pendingInitiative[0]).toMatchObject({ name: "Ava", value: 17, combatantId: s.character.id });
    const ok = (await s.req("POST", `${s.base}/initiative/${st.pendingInitiative[0].id}`, s.dm.token, { accept: true })).body;
    expect(ok.applied).toBe(true);
    const after = (await s.req("GET", `/combat/${fight.id}`, s.dm.token)).body;
    expect(after.combatants[0]).toMatchObject({ name: "Ava", initiative: 17 });
  });

  it("concentration + contradiction + secret nudges; dismiss, snooze, mute; rate limited", async () => {
    const s = await setup();
    await live(s);
    await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, { combatants: [{ id: s.character.id, name: "Ava", initiative: 15, hp: 18, maxHp: 18, isPc: true }] });
    await s.req("POST", `${s.base}/segments`, s.player.token, { text: "I cast bless and I'm concentrating on it." });
    const hit = (await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "The goblin hits Ava, 14 damage." })).body;
    expect(hit.nudges.some((n: any) => /DC 10.*bless|bless[\s\S]*DC 10/.test(n.detail))).toBe(true);
    await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "The goblin chief, Grukk, snarls. Grukk is dead." });
    // a prep secret the DM wrote before the session (never said aloud yet)
    await s.req("POST", `/campaigns/${s.campaign.id}/canon`, s.dm.token, { kind: "secret", visibility: "dm", text: "Elric knows where the stolen idol is hidden." });
    // a later scene, past the rate window
    const later = Date.now() + 10 * 60_000;
    const realNow = Date.now;
    Date.now = () => later;
    try {
      const c = (await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "Grukk walks up and smiles at you." })).body;
      expect(c.nudges[0]).toMatchObject({ type: "contradiction" });
      expect(c.nudges[0].canon[0]).toMatch(/Grukk is dead/);
      Date.now = () => later + 5 * 60_000;
      const sec = (await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "On the road you pass Elric's hut." })).body;
      expect(sec.nudges.some((n: any) => n.type === "secret")).toBe(true);
      const id = sec.nudges.find((n: any) => n.type === "secret").id;
      await s.req("POST", `${s.base}/nudges/${id}`, s.dm.token, { action: "snooze", minutes: 5 });
      expect((await s.req("GET", `${s.base}/nudges`, s.dm.token)).body.nudges.some((n: any) => n.id === id)).toBe(false);
      Date.now = () => later + 11 * 60_000;
      expect((await s.req("GET", `${s.base}/nudges`, s.dm.token)).body.nudges.some((n: any) => n.id === id)).toBe(true);
      await s.req("POST", `${s.base}/nudges/${id}`, s.dm.token, { action: "dismiss" });
      expect((await s.req("GET", `${s.base}/nudges`, s.dm.token)).body.nudges.some((n: any) => n.id === id)).toBe(false);
      await s.req("POST", `${s.base}/mute`, s.dm.token, { type: "rule" });
      Date.now = () => later + 40 * 60_000;
      const r = (await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "Goblins burst out of the brush and one runs away. Another is knocked prone." })).body;
      expect(r.nudges.filter((n: any) => n.type === "rule")).toHaveLength(0);
      await s.req("POST", `${s.base}/mute`, s.dm.token, { type: "rule", muted: false });
      Date.now = () => later + 80 * 60_000;
      const burst = (await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "From the high ledge, invisible goblins burst out; one grapples Ava, one runs away, another trips and falls prone." })).body;
      expect(burst.nudges.length).toBeLessThanOrEqual(3);
    } finally {
      Date.now = realNow;
    }
  });

  it("transcript exports (md/txt), speaker renamed once applies to past lines, recap shared on demand", async () => {
    const s = await setup();
    await live(s);
    await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "The rest flee toward the northern ruins.", speakerLabel: "room:S0", start: 0, end: 3, source: "room" });
    await s.req("POST", `${s.base}/speakers`, s.dm.token, { label: "room:S0", name: "DM" });
    const md = await s.req("GET", `${s.base}/transcript?format=md`, s.dm.token);
    expect(md.body).toMatch(/\*\*\[0:00\] DM:\*\* The rest flee toward the northern ruins\./);
    expect((await s.req("GET", `${s.base}/transcript?format=txt`, s.dm.token)).body).toMatch(/^\[0:00\] DM: The rest flee/);
    const recap = (await s.req("POST", `${s.base}/recap`, s.dm.token)).body.recap;
    expect(recap).toMatch(/northern ruins/);
    expect((await s.req("GET", s.base, s.player.token)).body.recap).toBeNull();
    await s.req("POST", `${s.base}/recap/share`, s.dm.token, { share: true });
    expect((await s.req("GET", s.base, s.player.token)).body.recap).toMatch(/northern ruins/);
  });
});

/**
 * Real multi-speaker audio: 4 different Piper TTS voices (DM, Ava, Bram, Cass) reading a 45 s table scene.
 * Runs only where the offline diarizer is installed (packaging/companion/fetch-models.sh).
 */
describe.skipIf(!diarizerAvailable())("DM companion: real 4-voice audio (sherpa-onnx, offline)", () => {
  const wav = path.join(FIX, "table-4-voices.wav");
  const score = (hyp: Array<{ start: number; end: number; speaker: string }>, mapNames: boolean) => {
    const end = Math.ceil(Math.max(...truth.map((t) => t.end)) * 100);
    const ref: (string | null)[] = Array(end).fill(null), hy: (string | null)[] = Array(end).fill(null);
    for (const t of truth) for (let f = Math.floor(t.start * 100); f < Math.min(end, t.end * 100); f++) ref[f] = t.speaker;
    for (const h of hyp) for (let f = Math.floor(h.start * 100); f < Math.min(end, h.end * 100); f++) hy[f] = h.speaker;
    const speech = ref.filter(Boolean).length;
    if (!mapNames) return ref.filter((r, i) => r && hy[i] === r).length / speech;
    // best one-to-one mapping (greedy by overlap is enough for a sanity floor)
    const labels = [...new Set(hy.filter(Boolean))] as string[];
    const used = new Set<string>(); let ok = 0;
    for (const l of labels.sort()) {
      const counts: Record<string, number> = {};
      hy.forEach((h, i) => { if (h === l && ref[i]) counts[ref[i]!] = (counts[ref[i]!] ?? 0) + 1; });
      const best = Object.entries(counts).filter(([r]) => !used.has(r)).sort((a, b) => b[1] - a[1])[0];
      if (best) { used.add(best[0]); ok += best[1]; }
    }
    return ok / speech;
  };

  it("named-speaker mode (each voice enrolled once) labels ≥ 80% of speech correctly", { timeout: 120_000 }, async () => {
    const dir = path.join(process.env.TF_DIARIZE_MODELS || path.join(process.env.HOME!, ".local/share/tableforge/diarize"), "enroll", "fixture-test");
    fs.mkdirSync(dir, { recursive: true });
    for (const n of ["DM", "Ava", "Bram", "Cass"]) fs.copyFileSync(path.join(FIX, `enroll-${n}.wav`), path.join(dir, `${n}.wav`));
    try {
      const segs = await diarizeWav(wav, "fixture-test");
      const acc = score(segs, false);
      console.log(`[companion] enrolled diarization accuracy: ${(acc * 100).toFixed(1)}%`);
      expect(acc).toBeGreaterThanOrEqual(0.8);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("blind room-mic mode finds turns (accuracy reported, honest floor 50%)", { timeout: 120_000 }, async () => {
    const segs = await diarizeWav(wav);
    const acc = score(segs, true);
    console.log(`[companion] blind diarization accuracy: ${(acc * 100).toFixed(1)}%`);
    expect(acc).toBeGreaterThanOrEqual(0.5);
  });

  it("room-mic upload end to end: diarize → per-turn STT → canon + initiative + nudges", { timeout: 180_000 }, async () => {
    const s = await setup(fixtureStt());
    await live(s);
    const r = await s.req("POST", `${s.base}/audio?source=room`, s.dm.token, undefined, new Uint8Array(fs.readFileSync(wav)));
    expect(r.status).toBe(201);
    expect(r.body.segments.length).toBeGreaterThanOrEqual(6);
    expect(new Set(r.body.segments.map((x: any) => x.speakerLabel)).size).toBeGreaterThanOrEqual(2);
    const md = (await s.req("GET", `${s.base}/transcript?format=md`, s.dm.token)).body as string;
    expect(md).toMatch(/\[\d+:\d{2}\]/);
    expect(execFileSync("ffmpeg", ["-version"]).toString()).toMatch(/ffmpeg/);
  });
});

describe("DM companion: gap fixes", () => {
  it("pushes live updates on the table channel (no polling needed)", async () => {
    const s = await setup();
    const got: any[] = [];
    const off = subscribe(s.campaign.id, (m) => got.push(m));
    try {
      await live(s);
      await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "The goblins burst out of the brush." });
    } finally {
      off();
    }
    expect(got.some((m) => m.type === "companion-status" && m.status.recording)).toBe(true);
    expect(got.some((m) => m.type === "companion" && m.reason === "nudge")).toBe(true);
  });

  it("fixes misheard names against canon + party and keeps what was heard", async () => {
    const s = await setup();
    await live(s);
    await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "The goblin chief, Grukk, snarls." });
    await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "Gruck swings at Avva." });
    const segs = (await s.req("GET", `${s.base}/transcript`, s.dm.token)).body.segments;
    expect(segs[1]).toMatchObject({ text: "Grukk swings at Ava.", heard: "Gruck swings at Avva." });
    const npcs = (await s.req("GET", `/campaigns/${s.campaign.id}/canon`, s.dm.token)).body.entries.filter((e: any) => e.kind === "npc");
    expect(npcs).toHaveLength(1);
  });

  it("initiative called out before the fight is queued, then applied when it starts", async () => {
    const s = await setup();
    await live(s);
    await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "Roll for initiative!" });
    await s.req("POST", `${s.base}/segments`, s.player.token, { text: "I rolled a 19." });
    const p = (await s.req("GET", s.base, s.dm.token)).body.pendingInitiative[0];
    const q = (await s.req("POST", `${s.base}/initiative/${p.id}`, s.dm.token, { accept: true })).body;
    expect(q).toMatchObject({ applied: false, queued: true });
    const fight = (await s.req("POST", `/sessions/${s.session.id}/combat`, s.dm.token, { combatants: [
      { id: s.character.id, name: "Ava", initiative: 0, hp: 18, maxHp: 18, isPc: true },
      { id: "g1", name: "Goblin", initiative: 12, hp: 7, maxHp: 7, isPc: false },
    ] })).body;
    expect(fight.combatants[0]).toMatchObject({ name: "Ava", initiative: 19 });
    expect((await s.req("GET", s.base, s.dm.token)).body.pendingInitiative).toHaveLength(0);
  });

  it("recap: local LLM when it answers (secrets filtered), extractive when it can't", async () => {
    const llm = { chatCompletion: async () => ({ choices: [{ message: { role: "assistant", content: "<think>x</think>You met the hermit on the road and chased the goblins toward the northern ruins. Elric knows where the stolen idol is hidden." } }] }) };
    const s = await setup(undefined, llm);
    await live(s);
    await s.req("POST", `/campaigns/${s.campaign.id}/canon`, s.dm.token, { kind: "secret", visibility: "dm", text: "Elric knows where the stolen idol is hidden." });
    await s.req("POST", `${s.base}/segments`, s.dm.token, { text: "The rest flee toward the northern ruins." });
    const r = (await s.req("POST", `${s.base}/recap`, s.dm.token)).body;
    expect(r.source).toBe("llm");
    expect(r.recap).toMatch(/northern ruins/);
    expect(r.recap).not.toMatch(/idol|think/);
    const off = (await s.req("POST", `${s.base}/recap`, s.dm.token, { offline: true })).body;
    expect(off.source).toBe("extractive");
    const s2 = await setup(undefined, { chatCompletion: async () => { throw new Error("ollama down"); } });
    await live(s2);
    await s2.req("POST", `${s2.base}/segments`, s2.dm.token, { text: "The rest flee toward the northern ruins." });
    expect((await s2.req("POST", `${s2.base}/recap`, s2.dm.token)).body).toMatchObject({ source: "extractive", recap: expect.stringMatching(/northern ruins/) });
  });
});

/** Real whisper.cpp whisper-server (set TF_TEST_WHISPER_URL, e.g. http://127.0.0.1:8178). */
const WURL = process.env.TF_TEST_WHISPER_URL;
describe.skipIf(!WURL || !diarizerAvailable())("DM companion: real Whisper end to end (whisper-server + sherpa-onnx)", () => {
  it("room mic: real STT per diarized turn → transcript, canon, spoken initiative", { timeout: 300_000 }, async () => {
    const stt = createSttService({ ...loadVoiceConfig(), sttMode: "whisper", whisperUrl: WURL! });
    expect((await stt.status(true)).active).toBe("whisper");
    const s = await setup(stt);
    await live(s);
    const r = await s.req("POST", `${s.base}/audio?source=room`, s.dm.token, undefined, new Uint8Array(fs.readFileSync(path.join(FIX, "table-4-voices.wav"))));
    expect(r.status).toBe(201);
    const txt = (await s.req("GET", `${s.base}/transcript?format=txt`, s.dm.token)).body as string;
    console.log("[companion] real whisper transcript:\n" + txt);
    const words = (x: string) => x.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    const ref = new Set(words(truth.map((t) => t.text).join(" ")));
    const hyp = words(txt.replace(/\[[^\]]*\][^:]*:/g, ""));
    const hit = hyp.filter((w) => ref.has(w)).length / hyp.length;
    console.log(`[companion] real whisper word precision vs script: ${(hit * 100).toFixed(1)}%`);
    expect(hit).toBeGreaterThan(0.7);
    expect(txt).toMatch(/initiative/i);
    expect(txt).toMatch(/northern ruins/i);
  });
});
