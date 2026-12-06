/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it } from "vitest";
import { AudioEngine } from "../src/audio/engine";

const sources: FakeSource[] = [];
const pending = new Map<string, () => void>();
let holdLoads = false;

class Param {
  value = 1;
  setTargetAtTime(v: number) {
    this.value = v;
  }
  linearRampToValueAtTime() {}
  cancelScheduledValues() {}
  setValueAtTime(v: number) {
    this.value = v;
  }
}
class FakeGain {
  gain = new Param();
  connect(n: unknown) {
    return n;
  }
  disconnect() {}
}
class FakeSource {
  loop = false;
  buffer: { url: string; duration: number } | null = null;
  started = false;
  stopped = false;
  onended: (() => void) | null = null;
  connect(n: unknown) {
    return n;
  }
  disconnect() {}
  start() {
    this.started = true;
    sources.push(this);
  }
  stop() {
    this.stopped = true;
  }
}
class FakeCtx {
  state = "suspended";
  currentTime = 0;
  destination = {};
  createGain() {
    return new FakeGain();
  }
  createBufferSource() {
    return new FakeSource();
  }
  resume() {
    this.state = "running";
    return Promise.resolve();
  }
  decodeAudioData(ab: ArrayBuffer) {
    return Promise.resolve({ url: new TextDecoder().decode(ab), duration: 30 });
  }
}

const live = (match: string) => sources.filter((s) => s.started && !s.stopped && s.buffer?.url.includes(match));
const flush = () => new Promise((r) => setTimeout(r, 0));
const releaseAll = async () => {
  for (const f of [...pending.values()]) f();
  pending.clear();
  holdLoads = false;
  await flush();
};

beforeEach(() => {
  sources.length = 0;
  pending.clear();
  holdLoads = false;
  localStorage.clear();
  (window as any).AudioContext = FakeCtx;
  (globalThis as any).fetch = (url: string) =>
    new Promise((resolve) => {
      const done = () => resolve({ ok: true, arrayBuffer: async () => new TextEncoder().encode(url).buffer });
      if (holdLoads) pending.set(url, done);
      else done();
    });
});

async function unlocked() {
  const e = new AudioEngine();
  await e.unlock();
  return e;
}

describe("audio engine: beds", () => {
  it("starting the same mood twice at once (unlock + page load) leaves one music and one ambience source", async () => {
    const e = await unlocked();
    await Promise.all([e.setMood("combat"), e.setMood("combat"), e.setMood("combat")]);
    expect(live("music/combat")).toHaveLength(1);
    expect(live("ambience/combat")).toHaveLength(1);
  });

  it("picking another track while the first is still loading leaves exactly one music source", async () => {
    const e = await unlocked();
    holdLoads = true;
    const a = e.setMood("combat");
    const b = e.setMood("tavern");
    await flush();
    await releaseAll();
    await Promise.all([a, b]);
    expect(live("music/")).toHaveLength(1);
    expect(live("music/tavern")).toHaveLength(1);
    expect(live("music/combat")).toHaveLength(0);
  });

  it("an uploaded track replaces the stock music for that mood", async () => {
    const e = await unlocked();
    e.setLibraryBeds({ music: "/api/library-file/c/tavern-band" });
    await e.setMood("tavern");
    expect(live("/api/library-file/c/tavern-band")).toHaveLength(1);
    expect(live("music/tavern")).toHaveLength(0);
    expect(live("ambience/tavern")).toHaveLength(1);
  });

  it("switching track after it is playing stops the old one", async () => {
    const e = await unlocked();
    await e.setMood("combat");
    await e.setMood("rest");
    expect(live("music/")).toHaveLength(1);
    expect(live("music/rest")).toHaveLength(1);
  });

  it("turning sound off while a track is still loading does not let it start afterwards", async () => {
    const e = await unlocked();
    holdLoads = true;
    const on = e.setMood("combat");
    await flush();
    const off = e.setMood(null);
    await releaseAll();
    await Promise.all([on, off]);
    expect(live("")).toHaveLength(0);
  });

  it("turning sound off stops every bed, including the ambience overlay", async () => {
    const e = await unlocked();
    await e.setMood("cave");
    await e.setOverlay("/audio/ambience/cave.ogg");
    expect(live("")).toHaveLength(3);
    await Promise.all([e.setMood(null), e.setOverlay(null)]);
    expect(live("")).toHaveLength(0);
    expect(e.debug().loops).toEqual({ ambience: null, music: null, overlay: null });
  });
});

describe("audio engine: ambience loops and volume", () => {
  it("an ambience overlay starts as a looping source and stops when cleared", async () => {
    const e = await unlocked();
    await e.setOverlay("/audio/ambience/cave.ogg");
    const [loop] = live("ambience/cave");
    expect(loop?.loop).toBe(true);
    await e.setOverlay(null);
    expect(live("ambience/cave")).toHaveLength(0);
  });

  it("volume changes reach the real gain nodes, and mute silences the master", async () => {
    const e = await unlocked();
    e.setMix({ music: 0.1, ambience: 0.2, sfx: 0.3, master: 0.5 });
    expect(e.debug().gains).toMatchObject({ music: 0.1, ambience: 0.2, sfx: 0.3, master: 0.5 });
    e.setMix({ muted: true });
    expect(e.debug().gains.master).toBe(0);
    e.setMix({ muted: false });
    expect(e.debug().gains.master).toBe(0.5);
  });

  it("the saved volume survives a reload", async () => {
    const e = await unlocked();
    e.setMix({ music: 0.05, muted: true });
    const again = new AudioEngine();
    expect(again.mix).toMatchObject({ music: 0.05, muted: true });
  });
});
