import { describe, expect, it } from "vitest";
import { summarizeChecks, undoNote } from "./ruleText";

describe("rule text", () => {
  it("summarizes a test run over every rule", () => {
    expect(summarizeChecks([])).toBe("Test run: this map has no rules yet.");
    const s = summarizeChecks([
      { id: "a", name: "Trap", enabled: true, thenFires: true, elseFires: true, problems: [] },
      { id: "b", name: "Bell", enabled: true, thenFires: true, elseFires: false, problems: [] },
      { id: "c", name: "Old", enabled: true, thenFires: false, elseFires: false, problems: ["It watches a token that is no longer on the map"] },
    ]);
    expect(s).toBe("Test run: 3 rules checked, 2 would fire, 1 needs a look. The table was not changed.");
  });
  it("says exactly what an undo put back and what it kept", () => {
    expect(undoNote("Trap", { reverts: ["Removes Goblin ×3"], keeps: ["weather (changed again later)"] })).toBe(
      "Undid Trap: Removes Goblin ×3. Kept later changes: weather (changed again later).",
    );
    expect(undoNote("Trap")).toBe("Undid Trap.");
  });
});
