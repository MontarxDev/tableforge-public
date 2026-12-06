import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import { createTtsService, wavHeader, speakableText } from "../src/services/tts";
import { createSttService } from "../src/services/stt";
import { subscribe } from "../src/services/realtime";
import { executeTool, toolsForDmMode } from "../src/ai/tools";
import type { VoiceConfig } from "../src/voice/config";

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

function cfg(over: Partial<VoiceConfig> = {}): VoiceConfig {
  return {
    ttsMode: "auto",
    sttMode: "auto",
    piperBins: ["tf-no-such-piper"],
    piperVoicesDir: path.join(os.tmpdir(), "tf-no-voices"),
    ffmpegBin: "tf-no-such-ffmpeg",
    xaiKey: null,
    xaiBaseUrl: "https://xai.test/v1",
    whisperUrl: "http://127.0.0.1:9", // nothing listens on the discard port
    ...over,
  };
}

const MP3 = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0x64, 1, 2, 3, 4]);

function fakeXai() {
  const calls: Array<{ url: string; body?: any }> = [];
  const fetchFn = (async (url: any, init?: any) => {
    const u = String(url);
    let body: any;
    try {
      body = init?.body && typeof init.body === "string" ? JSON.parse(init.body) : init?.body;
    } catch {
      body = init?.body;
    }
    calls.push({ url: u, body });
    if (u.endsWith("/tts/voices")) return new Response(JSON.stringify({ voices: ["orion", "rex", "ara", "zagan", "luna", "eve"].map((v) => ({ voice_id: v, name: v })) }), { status: 200, headers: { "content-type": "application/json" } });
    if (u.endsWith("/tts")) {
      if (body?.voice_id === "nope") return new Response("unknown voice", { status: 404 });
      return new Response(new ReadableStream({ start(c) { c.enqueue(MP3.slice(0, 9)); c.enqueue(MP3.slice(9)); c.close(); } }), { status: 200, headers: { "content-type": "audio/mpeg" } });
    }
    if (u.endsWith("/stt")) return new Response(JSON.stringify({ text: "I search the altar", duration: 1.2 }), { status: 200 });
    return new Response("nope", { status: 404 });
  }) as typeof fetch;
  return { calls, fetchFn };
}

/** A stand-in Piper CLI: answers --help like Piper and emits raw PCM for whatever text arrives on stdin. */
function fakePiper(dir: string, models: string[]) {
  const bin = path.join(dir, "fake-piper");
  fs.writeFileSync(
    bin,
    `#!/bin/sh\nfor a in "$@"; do if [ "$a" = "--help" ]; then echo "usage: piper -m MODEL [--output_raw] [-s SPEAKER]"; exit 0; fi; done\necho "$@" > "${dir}/last-args"\ncat > /dev/null\nhead -c 8000 /dev/zero\n`,
  );
  fs.chmodSync(bin, 0o755);
  const voices = path.join(dir, "voices");
  fs.mkdirSync(voices, { recursive: true });
  for (const m of models) {
    fs.writeFileSync(path.join(voices, `${m}.onnx`), "x");
    fs.writeFileSync(path.join(voices, `${m}.onnx.json`), JSON.stringify({ audio: { sample_rate: 22050 } }));
  }
  return { bin, voices };
}

async function setup(opts: Parameters<typeof createTestApp>[0] = {}) {
  const t = createTestApp(opts);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1" });
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  await t.app.request(`/api/join`, { method: "POST", headers: H(player.token), body: JSON.stringify({ code }) });
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST", headers: H(dm.token) })).json();
  return { ...t, dm, player, campaign, session };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

describe("TTS endpoint", () => {
  it("streams xAI audio for the narrator voice and caches replays", async () => {
    const x = fakeXai();
    const tts = createTtsService(cfg({ xaiKey: "test-key" }), { fetch: x.fetchFn });
    const s = await setup({ tts });
    cleanups.push(s.cleanup);
    const st = await (await s.app.request(`/api/voice/status`, { headers: H(s.player.token) })).json();
    expect(st.tts).toMatchObject({ active: "xai", browserFallback: false, xai: { configured: true, ready: true } });
    expect(st.tts.piper.ready).toBe(false);
    expect(st.tts.voices.find((v: any) => v.id === "narrator")).toMatchObject({ xai: true, piper: false });
    expect(JSON.stringify(st)).not.toContain("test-key");

    const res = await s.app.request(`/api/tts`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ text: "The door **creaks** open. [SRD 5.2.1 p.1]", voice: "narrator" }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(res.headers.get("x-tts-provider")).toBe("xai");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(MP3);
    const sent = x.calls.find((c) => c.url.endsWith("/tts"))!.body;
    expect(sent).toMatchObject({ text: "The door creaks open.", voice_id: "orion", language: "en", output_format: { codec: "mp3" } });

    const again = await s.app.request(`/api/tts`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ text: "The door **creaks** open. [SRD 5.2.1 p.1]", voice: "narrator" }) });
    expect(again.headers.get("x-tts-cached")).toBe("1");
    expect(new Uint8Array(await again.arrayBuffer())).toEqual(MP3);
    expect(x.calls.filter((c) => c.url.endsWith("/tts"))).toHaveLength(1);

    expect((await s.app.request(`/api/tts`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ text: "" }) })).status).toBe(400);
    expect((await s.app.request(`/api/tts`, { method: "POST", body: JSON.stringify({ text: "hi" }) })).status).toBe(401);
  });

  it("streams Piper WAV when a local Piper CLI + voices exist, and says when a voice model is missing", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-piper-"));
    const p = fakePiper(dir, ["en_US-norman-medium"]);
    const tts = createTtsService(cfg({ piperBins: ["tf-missing", p.bin], piperVoicesDir: p.voices, xaiKey: "k" }), { fetch: fakeXai().fetchFn });
    const s = await setup({ tts });
    cleanups.push(s.cleanup, () => fs.rmSync(dir, { recursive: true, force: true }));
    const st = await tts.status(true);
    expect(st.active).toBe("piper"); // local wins over cloud in auto mode
    expect(st.piper).toMatchObject({ ready: true, bin: p.bin, installedModels: ["en_US-norman-medium"] });
    expect(st.piper.missingModels).toContain("en_GB-cori-high");

    const res = await s.app.request(`/api/tts`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ text: "Welcome.", voice: "narrator" }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/wav");
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.subarray(0, 4).toString()).toBe("RIFF");
    expect(buf.readUInt32LE(24)).toBe(22050);
    expect(buf.length).toBe(44 + 8000);
    expect(fs.readFileSync(path.join(dir, "last-args"), "utf8")).toMatch(/--model .*en_US-norman-medium\.onnx --output_raw --length_scale 1\.12/);

    const fey = await s.app.request(`/api/tts`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ text: "Hello, mortal.", voice: "fey" }) });
    expect(fey.status).toBe(200);
    expect(fey.headers.get("x-tts-note")).toMatch(/en_GB-cori-high not installed; used en_US-norman-medium; ffmpeg missing/);
    await fey.arrayBuffer();
  });

  it("is honest when no host TTS exists: 503 with a browser fallback flag", async () => {
    const tts = createTtsService(cfg());
    const s = await setup({ tts });
    cleanups.push(s.cleanup);
    const st = await (await s.app.request(`/api/voice/status`, { headers: H(s.player.token) })).json();
    expect(st.tts).toMatchObject({ active: "browser", browserFallback: true, piper: { ready: false }, xai: { configured: false, ready: false } });
    expect(st.tts.label).toMatch(/fallback/i);
    expect(st.tts.voices.every((v: any) => !v.piper && !v.xai)).toBe(true);
    const res = await s.app.request(`/api/tts`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ text: "Hello" }) });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ fallback: "browser" });

    const off = createTtsService(cfg({ ttsMode: "off", xaiKey: "k" }));
    expect((await off.status()).active).toBe("off");
  });

  it("does not mistake a non-TTS `piper` binary for Piper", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-mouse-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bin = path.join(dir, "piper");
    fs.writeFileSync(bin, "#!/bin/sh\necho 'Usage: piper [OPTION…] GTK mouse configuration'\n");
    fs.chmodSync(bin, 0o755);
    const tts = createTtsService(cfg({ piperBins: [bin] }));
    const st = await tts.status(true);
    expect(st.piper.ready).toBe(false);
    expect(st.piper.detail).toMatch(/not Piper TTS/);
  });

  it("helpers: wav header + speakable text", () => {
    const h = wavHeader(16000, 320);
    expect(h.readUInt32LE(40)).toBe(320);
    expect(speakableText('<npc name="A">"*Hi*"</npc> # [SRD x]')).toBe('"Hi"');
  });
});

describe("speech-to-text", () => {
  it("501 when no STT; xAI transcript when a key is configured", async () => {
    const none = await setup({ stt: createSttService(cfg()) });
    cleanups.push(none.cleanup);
    const r = await none.app.request(`/api/stt`, { method: "POST", headers: { authorization: `Bearer ${none.player.token}`, "content-type": "audio/webm" }, body: new Uint8Array([1, 2, 3]) });
    expect(r.status).toBe(501);
    expect((await r.json()).available).toBe(false);

    const x = fakeXai();
    const s = await setup({ stt: createSttService(cfg({ xaiKey: "k" }), { fetch: x.fetchFn }) });
    cleanups.push(s.cleanup);
    const ok = await s.app.request(`/api/stt`, { method: "POST", headers: { authorization: `Bearer ${s.player.token}`, "content-type": "audio/webm" }, body: new Uint8Array([1, 2, 3]) });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ text: "I search the altar", provider: "xai" });
    const form = x.calls.find((c) => c.url.endsWith("/stt"))!.body as FormData;
    expect(form.get("model")).toBe("grok-voice-transcribe-2.0");
    expect(form.get("file")).toBeInstanceOf(Blob);
  });
});

describe("scene mood + NPC voices", () => {
  it("DM sets the mood; it persists and is broadcast to the table", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const got: any[] = [];
    cleanups.push(subscribe(s.campaign.id, (m) => got.push(m)));
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/mood`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ mood: "tavern" }) })).status).toBe(403);
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/mood`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ mood: "disco" }) })).status).toBe(400);
    const res = await s.app.request(`/api/campaigns/${s.campaign.id}/mood`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ mood: "tavern" }) });
    expect(res.status).toBe(200);
    const ev = got.find((m) => m.type === "event" && m.event.kind === "scene_mood");
    expect(ev.event.payload).toMatchObject({ mood: "tavern", label: "Tavern", by: "dm" });
    const audio = await (await s.app.request(`/api/campaigns/${s.campaign.id}/audio`, { headers: H(s.player.token) })).json();
    expect(audio).toMatchObject({ mood: "tavern", moodBy: "dm", tracks: { ambience: "/audio/ambience/tavern.ogg" } });
    await s.app.request(`/api/campaigns/${s.campaign.id}/mood`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ mood: null }) });
    expect((await (await s.app.request(`/api/campaigns/${s.campaign.id}/audio`, { headers: H(s.player.token) })).json()).mood).toBeNull();

    const sfx = await s.app.request(`/api/campaigns/${s.campaign.id}/sfx`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ sfx: "levelup" }) });
    expect(sfx.status).toBe(200);
    expect(got.some((m) => m.type === "event" && m.event.kind === "sfx" && m.event.payload.sfx === "levelup")).toBe(true);
  });

  it("set_scene_mood is an AI DM tool that changes the table's mood", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    expect(toolsForDmMode("ai_alone").map((t) => t.function.name)).toContain("set_scene_mood");
    const got: any[] = [];
    cleanups.push(subscribe(s.campaign.id, (m) => got.push(m)));
    const ctx = { rng: Math.random, characterId: null, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, db: s.db };
    expect(await executeTool("set_scene_mood", { mood: "jazz" }, ctx)).toMatchObject({ ok: false });
    expect(await executeTool("set_scene_mood", { mood: "combat", note: "ogre!" }, ctx)).toMatchObject({ ok: true, data: { mood: "combat" } });
    expect(got.find((m) => m.type === "event" && m.event.kind === "scene_mood")?.event.payload).toMatchObject({ mood: "combat", by: "ai", note: "ogre!" });
  });

  it("DM replies are split into voiced segments; NPC voices auto-assign, persist, and accept DM overrides", async () => {
    const replies = [
      'Smoke hangs low. <npc name="Grimble" traits="gruff old dwarf innkeeper">"Boots off the table!"</npc> A cat watches you.',
      '<npc name="Grimble">"Still here? The fire hasn\'t gone out."</npc>',
    ];
    let i = 0;
    const s = await setup({ ollama: { chatCompletion: async () => ({ choices: [{ message: { role: "assistant", content: replies[i++] } }] }) } as any });
    cleanups.push(s.cleanup);
    const got: any[] = [];
    cleanups.push(subscribe(s.campaign.id, (m) => got.push(m)));
    const out = await (await s.app.request(`/api/sessions/${s.session.id}/chat`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ message: "I enter" }) })).json();
    expect(out.assistantText).toBe('Smoke hangs low. "Boots off the table!" A cat watches you.');
    expect(out.segments.map((x: any) => [x.kind, x.voiceId])).toEqual([["narration", "narrator"], ["npc", "male-gruff"], ["narration", "narrator"]]);
    const ev = got.find((m) => m.type === "event" && m.event.kind === "assistant_message").event;
    expect(ev.payload.text).not.toContain("<npc");
    expect(ev.payload.segments[1]).toMatchObject({ npcId: "grimble", name: "Grimble" });

    let audio = await (await s.app.request(`/api/campaigns/${s.campaign.id}/audio`, { headers: H(s.dm.token) })).json();
    expect(audio.npcVoices.grimble).toMatchObject({ voiceId: "male-gruff", source: "auto", traits: "gruff old dwarf innkeeper" });

    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/npc-voices/grimble`, { method: "PUT", headers: H(s.player.token), body: JSON.stringify({ voiceId: "fey" }) })).status).toBe(403);
    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/npc-voices/grimble`, { method: "PUT", headers: H(s.dm.token), body: JSON.stringify({ voiceId: "kazoo" }) })).status).toBe(400);
    const put = await s.app.request(`/api/campaigns/${s.campaign.id}/npc-voices/grimble`, { method: "PUT", headers: H(s.dm.token), body: JSON.stringify({ voiceId: "creature-growl" }) });
    expect(put.status).toBe(200);
    expect(got.some((m) => m.type === "event" && m.event.kind === "npc_voice" && m.event.payload.voiceId === "creature-growl")).toBe(true);
    await s.app.request(`/api/campaigns/${s.campaign.id}/narrator-voice`, { method: "PUT", headers: H(s.dm.token), body: JSON.stringify({ voiceId: "narrator-warm" }) });

    const out2 = await (await s.app.request(`/api/sessions/${s.session.id}/chat`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ message: "I wait" }) })).json();
    expect(out2.segments).toEqual([{ kind: "npc", npcId: "grimble", name: "Grimble", text: '"Still here? The fire hasn\'t gone out."', voiceId: "creature-growl" }]);
    audio = await (await s.app.request(`/api/campaigns/${s.campaign.id}/audio`, { headers: H(s.dm.token) })).json();
    expect(audio).toMatchObject({ narratorVoice: "narrator-warm", npcVoices: { grimble: { source: "dm", voiceId: "creature-growl" } } });

    // Reset to automatic.
    const reset = await (await s.app.request(`/api/campaigns/${s.campaign.id}/npc-voices/grimble`, { method: "PUT", headers: H(s.dm.token), body: JSON.stringify({ voiceId: null }) })).json();
    expect(reset.voice).toMatchObject({ source: "auto", voiceId: "male-gruff" });
  });
});


describe("table mix, overlays, and new sfx", () => {
  it("syncs volume sliders, layers rain, and plays a trap click", async () => {
    const s = await setup();
    const audio = await (await s.app.request(`/api/campaigns/${s.campaign.id}/audio`, { headers: H(s.player.token) })).json();
    expect(audio.mix).toMatchObject({ master: 0.8, music: 0.4, sfx: 0.7 });
    expect(audio.overlay ?? null).toBeNull();

    const mix = await s.app.request(`/api/campaigns/${s.campaign.id}/mix`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ music: 0.2, sfx: 0.9 }) });
    expect(mix.status).toBe(200);
    const mixBody = await mix.json();
    expect(mixBody.mix.music).toBe(0.2);
    expect(mixBody.mix.sfx).toBe(0.9);
    expect(mixBody.mix.master).toBe(0.8);

    expect((await s.app.request(`/api/campaigns/${s.campaign.id}/overlay`, { method: "POST", headers: H(s.player.token), body: JSON.stringify({ overlay: "rain" }) })).status).toBe(403);
    const rain = await s.app.request(`/api/campaigns/${s.campaign.id}/overlay`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ overlay: "rain" }) });
    expect(rain.status).toBe(200);
    expect((await rain.json()).overlay).toBe("rain");
    const again = await (await s.app.request(`/api/campaigns/${s.campaign.id}/audio`, { headers: H(s.player.token) })).json();
    expect(again.overlay).toBe("rain");
    expect(again.mix.music).toBe(0.2);

    const trap = await s.app.request(`/api/campaigns/${s.campaign.id}/sfx`, { method: "POST", headers: H(s.dm.token), body: JSON.stringify({ sfx: "trap" }) });
    expect(trap.status).toBe(200);
    const custom = await s.app.request(`/api/audio/custom/sfx/trap.ogg`);
    expect(custom.status).toBe(404);
    expect((await s.app.request(`/api/audio/custom/sfx/../secret.ogg`)).status).toBe(404);
  });

  it("ignores a sessionId belonging to another campaign when logging sfx, mix, or mood", async () => {
    const s = await setup();
    cleanups.push(s.cleanup);
    const otherDm = await registerUser(s.app, { displayName: "OtherDM" });
    const otherCamp = await createCampaign(s.app, otherDm.token, { catalogId: "dnd.srd521.ccby.v1" });
    const otherSess = await (await s.app.request(`/api/campaigns/${otherCamp.id}/sessions/current`, { method: "POST", headers: H(otherDm.token) })).json();
    const leaked: any[] = [];
    cleanups.push(subscribe(otherCamp.id, (m) => leaked.push(m)));

    const sfxRes = await s.app.request(`/api/campaigns/${s.campaign.id}/sfx`, {
      method: "POST",
      headers: H(s.dm.token),
      body: JSON.stringify({ sfx: "trap", sessionId: otherSess.id }),
    });
    expect(sfxRes.status).toBe(200);
    expect((await sfxRes.json()).event.sessionId).toBe(s.session.id);

    const mixRes = await s.app.request(`/api/campaigns/${s.campaign.id}/mix`, {
      method: "POST",
      headers: H(s.player.token),
      body: JSON.stringify({ music: 0.3, sessionId: otherSess.id }),
    });
    expect(mixRes.status).toBe(200);
    expect((await mixRes.json()).event.sessionId).toBe(s.session.id);

    const moodRes = await s.app.request(`/api/campaigns/${s.campaign.id}/mood`, {
      method: "POST",
      headers: H(s.dm.token),
      body: JSON.stringify({ mood: "tavern", sessionId: otherSess.id }),
    });
    expect(moodRes.status).toBe(200);
    expect((await moodRes.json()).event.sessionId).toBe(s.session.id);

    expect(leaked).toHaveLength(0);
  });
});
