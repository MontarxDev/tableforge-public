/** @vitest-environment jsdom */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useTableAudio, type TableAudio } from "../src/audio/useTableAudio";

const playing: { url: string; loop: boolean }[] = [];
const buffers = new WeakMap<ArrayBuffer, string>();

class Param {
  value = 1;
  setTargetAtTime() {}
  linearRampToValueAtTime() {}
  cancelScheduledValues() {}
  setValueAtTime(v: number) {
    this.value = v;
  }
  exponentialRampToValueAtTime() {}
}
class Node {
  gain = new Param();
  connect(n?: Node) {
    return n ?? this;
  }
}
class Source {
  loop = false;
  buffer: { url?: string; duration?: number } | null = null;
  playbackRate = { value: 1 };
  connect(n: Node) {
    return n;
  }
  start() {
    playing.push({ url: String(this.buffer?.url ?? ""), loop: this.loop });
  }
  stop() {}
}
class FakeCtx {
  state = "suspended";
  currentTime = 0;
  destination = {};
  createGain() {
    return new Node();
  }
  createBufferSource() {
    return new Source();
  }
  createOscillator() {
    return new Source();
  }
  resume() {
    this.state = "running";
    return Promise.resolve();
  }
  decodeAudioData(ab: ArrayBuffer) {
    return Promise.resolve({ url: buffers.get(ab) ?? "", duration: 8 });
  }
}

function json(data: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => data, arrayBuffer: async () => new ArrayBuffer(0) };
}

let mood = "tavern";
const realFetch = globalThis.fetch;

function Probe() {
  const ta = useTableAudio({ campaignId: "demo", view: "player", isDm: false, sessionId: "s1" });
  useEffect(() => {
    (window as unknown as { __ta?: TableAudio }).__ta = ta;
  });
  return createElement("button", { "data-sound": ta.device.ambience ? "on" : "off" }, ta.device.ambience ? "Sound on" : "Sound off");
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

describe("demo audio actually plays", () => {
  let root: Root;
  let el: HTMLDivElement;

  beforeEach(() => {
    playing.length = 0;
    mood = "tavern";
    localStorage.clear();
    Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 Tableforge Electron/31.0.0", configurable: true });
    (window as unknown as { AudioContext: unknown }).AudioContext = FakeCtx;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes(".ogg")) {
        const buf = new ArrayBuffer(16);
        buffers.set(buf, u);
        return { ok: true, status: 200, arrayBuffer: async () => buf, json: async () => ({}) } as Response;
      }
      if (u.includes("/audio")) return json({ mood, moodBy: "ai", narratorVoice: "narrator", npcVoices: {}, mix: { master: 0.8, ambience: 0.55, music: 0.4, voice: 1, sfx: 0.7 }, overlay: null }) as Response;
      return json({ tts: { active: "off" }, stt: { active: "off" } }) as Response;
    }) as typeof fetch;
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
  });

  afterEach(() => {
    act(() => root.unmount());
    el.remove();
    globalThis.fetch = realFetch;
  });

  it("plays the tavern bed after the demo opens, then the combat bed when the fight starts", async () => {
    await act(async () => {
      root.render(createElement(Probe));
    });
    await flush();
    const ta = () => (window as unknown as { __ta: TableAudio }).__ta;
    expect(ta().device.ambience).toBe(true);
    expect(ta().audio.mood).toBe("tavern");
    expect(el.textContent).toBe("Sound on");
    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
    });
    await flush();
    expect(playing.some((s) => s.loop && s.url.includes("/audio/music/tavern.ogg"))).toBe(true);
    expect(ta().unlocked).toBe(true);

    mood = "combat";
    await act(async () => {
      ta().handleEvent({ kind: "scene_mood", payload: { mood: "combat", by: "ai" } });
    });
    await flush();
    expect(playing.some((s) => s.loop && s.url.includes("/audio/music/combat.ogg"))).toBe(true);
    expect(ta().audio.mood).toBe("combat");
    expect(ta().engineMood).toBe("combat");
  });
});
