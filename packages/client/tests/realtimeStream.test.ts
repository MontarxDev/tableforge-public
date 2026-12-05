import { describe, it, expect, vi } from "vitest";
import { sseParser, dispatchFrame } from "../src/realtime";

describe("table stream parser (fetch-based SSE)", () => {
  it("splits frames across arbitrary chunk boundaries and ignores comments", () => {
    const frames: Array<[string, string]> = [];
    const feed = sseParser((e, d) => frames.push([e, d]));
    feed(": open\n\nevent: hel");
    feed('lo\ndata: {"type":"hello"}\n');
    feed("\nevent: event\r\ndata: {\"event\":{\"kind\":\"chat\"}}\r\n\r\n");
    feed("event: ping\ndata: {}\n\nevent: partial\ndata: x");
    expect(frames).toEqual([
      ["hello", '{"type":"hello"}'],
      ["event", '{"event":{"kind":"chat"}}'],
      ["ping", "{}"],
    ]);
  });

  it("joins multi-line data", () => {
    const frames: string[] = [];
    sseParser((_e, d) => frames.push(d))("data: a\ndata: b\n\n");
    expect(frames).toEqual(["a\nb"]);
  });

  it("routes frames to the matching handler", () => {
    const onEvent = vi.fn();
    const onCombat = vi.fn();
    const onRecap = vi.fn();
    const onScene = vi.fn();
    dispatchFrame("event", { event: { id: "e1" } }, { onEvent });
    dispatchFrame("combat", { state: { round: 2 } }, { onCombat });
    dispatchFrame("recap", { sessionId: "s", recap: null }, { onRecap });
    dispatchFrame("scene", { scene: null }, { onScene });
    expect(onEvent).toHaveBeenCalledWith({ id: "e1" });
    expect(onCombat).toHaveBeenCalledWith({ round: 2 });
    expect(onRecap).toHaveBeenCalledWith({ sessionId: "s", recap: null });
    expect(onScene).toHaveBeenCalledWith({ scene: null, pending: false });
  });
});
