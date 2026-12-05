import { describe, expect, it } from "vitest";
import { validateEffect } from "../src/referee";

describe("round 4 (4): healing and rest are never conditions", () => {
  it("drops 'rested' / 'healed' condition effects with a note, keeps real conditions", () => {
    for (const c of ["rested", "healed", "Healed", "restored", "calm"]) {
      const notes: string[] = [];
      expect(validateEffect({ type: "condition", target: { token: "Bram Oakhand" }, condition: c }, notes), c).toBeNull();
      expect(notes.join(" ")).toMatch(/not a condition/);
    }
    expect(validateEffect({ type: "condition", target: { token: "Giant Rat 1" }, condition: "prone" }, [])).toMatchObject({ condition: "prone" });
  });
});
