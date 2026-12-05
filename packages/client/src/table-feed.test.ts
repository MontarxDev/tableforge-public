import { describe, expect, it } from "vitest";
import { lastRollView, momentText } from "./table-feed";

describe("table feed helpers", () => {
  it("seeds the dice bar from the latest roll in the history", () => {
    const evs = [
      { kind: "roll", payload: { label: "Perception", dice: [12], total: 15 } },
      { kind: "assistant_message", payload: { text: "…" } },
      { kind: "roll", payload: { expr: "5d8", rolls: [3, 4, 5, 6, 7], total: 25 } },
      { kind: "hp_change", payload: {} },
    ];
    expect(lastRollView(evs)).toEqual({ expr: "5d8", rolls: [3, 4, 5, 6, 7], total: 25 });
    expect(lastRollView([{ kind: "assistant_message", payload: {} }])).toBeNull();
  });

  it("does not repeat the moment label as its title", () => {
    expect(momentText({ kind: "killing-blow", title: "Killing Blow", line: "Bram fells the rat." })).toBe("Killing blow — Bram fells the rat.");
    expect(momentText({ kind: "npc-intro", title: "Fennick", line: "a nervous kobold" })).toBe("A new face: Fennick — a nervous kobold");
    expect(momentText({ kind: "crit" })).toBe("Critical hit");
  });
});
