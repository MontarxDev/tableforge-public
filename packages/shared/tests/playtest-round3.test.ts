import { describe, it, expect } from "vitest";
import { assignLetterLabels } from "../src/index";

describe("playtest round 3 (shared): one name per foe", () => {
  it("numbered foes keep their names as labels; reinforcements continue the count", () => {
    const out = assignLetterLabels([
      { id: "1", name: "Giant Rat 1" },
      { id: "2", name: "Giant Rat 2" },
      { id: "p", name: "Bram", isPc: true },
    ] as any);
    expect(out.filter((c: any) => !c.isPc).map((c: any) => c.label)).toEqual(["Giant Rat 1", "Giant Rat 2"]);
    const more = assignLetterLabels([...out, { id: "3", name: "Giant Rat" }] as any);
    expect(more.find((c: any) => c.id === "3")!.label).toBe("Giant Rat 3");
  });
  it("identical unnumbered foes still get letters", () => {
    const out = assignLetterLabels([{ id: "1", name: "Goblin" }, { id: "2", name: "Goblin" }] as any);
    expect(out.map((c: any) => c.label)).toEqual(["Goblin A", "Goblin B"]);
  });
});
