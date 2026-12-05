import { describe, it, expect } from "vitest";
import { turnWait } from "../src/components/referee/turnWait";
import { explainRuling } from "../src/components/referee/rulingHelp";

describe("playtest round 3: waiting for your turn", () => {
  it("an off-turn card says whose turn it is and that it unlocks on its own", () => {
    const w = turnWait({ slot: "action", ok: false, waitTurn: true, nowUp: "Giant Rat 2", turnsAway: 2 }, { mine: true, name: "Tamsin" })!;
    expect(w.tag).toBe("Not your turn yet");
    expect(w.line).toMatch(/Giant Rat 2 is up\. This card unlocks on your turn \(after 2 more turns\)/);
    expect(w.button).toBe("Waits for your turn");
    expect(turnWait({ slot: "action", ok: false, waitTurn: true, nowUp: "Bram", turnsAway: 0 }, { mine: false, name: "Tamsin" })!.line).toMatch(/Tamsin's turn \(next\)/);
  });
  it("a spent slot is still 'waiting on the DM', not a turn wait", () => {
    expect(turnWait({ slot: "action", ok: false, reason: "Bram has already used their action this turn" }, { mine: true, name: "Bram" })).toBeNull();
    expect(turnWait({ slot: "action", ok: true }, { mine: true, name: "Bram" })).toBeNull();
  });
  it("beginner help explains initiative order instead of 'used up'", () => {
    const r: any = { ruling: { verdict: "check", check: { type: "skill", ability: "wis", skill: "Insight", dc: 12 }, summary: "x", onSuccess: "", onFailure: "" }, economy: { slot: "action", ok: false, waitTurn: true, nowUp: "Giant Rat 1", turnsAway: 1 } };
    const tips = explainRuling(r, { mine: true });
    expect(tips.some((t: any) => t.title === "Wait for your turn" && /Giant Rat 1 is up/.test(t.text))).toBe(true);
    expect(tips.some((t: any) => t.title === "Used up")).toBe(false);
  });
});
