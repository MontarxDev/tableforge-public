import { describe, it, expect } from "vitest";
import { sortByInitiative, advanceTurn, applyCondition, setCombatantHp, type CombatState } from "../src/combat";

const base: CombatState = {
  id: "c1",
  sessionId: "s1",
  round: 1,
  turnIndex: 0,
  status: "active",
  combatants: [
    { id: "a", name: "Ada", initiative: 15, hp: 10, maxHp: 10, conditions: [], isPc: true },
    { id: "b", name: "Goblin", initiative: 12, hp: 7, maxHp: 7, conditions: [], isPc: false },
  ],
};

describe("combat", () => {
  it("sorts by initiative desc", () => {
    const s = sortByInitiative(base.combatants);
    expect(s[0].name).toBe("Ada");
  });
  it("advances turn and round", () => {
    let s = advanceTurn(base);
    expect(s.turnIndex).toBe(1);
    s = advanceTurn(s);
    expect(s.turnIndex).toBe(0);
    expect(s.round).toBe(2);
  });
  it("applies condition and clamps hp", () => {
    let s = applyCondition(base, "b", "prone");
    expect(s.combatants[1].conditions).toContain("prone");
    s = setCombatantHp(s, "b", -5);
    expect(s.combatants[1].hp).toBe(0);
  });
});
