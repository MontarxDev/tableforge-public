import { describe, it, expect } from "vitest";
import { sortByInitiative, rollInitiative, setInitiative, prevTurn, advanceTurn, removeCombatant, setHidden, delayTurn, setReadied, turnOrderView, turnLine, type CombatState, type Combatant } from "../src/combat";
import { publicCombat } from "../src/privacy";

const c = (id: string, initiative: number, extra: Partial<Combatant> = {}): Combatant => ({ id, name: id, initiative, hp: 10, maxHp: 10, conditions: [], isPc: false, ...extra });
const fight = (cs: Combatant[]): CombatState => ({ id: "f", sessionId: "s", round: 1, turnIndex: 0, status: "active", combatants: sortByInitiative(cs) });

describe("initiative tracker", () => {
  it("sorts by total, then DEX, then roll-off", () => {
    const s = sortByInitiative([c("A", 15, { dexMod: 1 }), c("B", 15, { dexMod: 3 }), c("C", 15, { dexMod: 3, tiebreak: 18 }), c("D", 20)]);
    expect(s.map((x) => x.id)).toEqual(["D", "C", "B", "A"]);
  });
  it("rolls d20 + DEX", () => {
    const r = rollInitiative(2, () => 0.5);
    expect(r.roll).toBe(11);
    expect(r.total).toBe(13);
  });
  it("re-sorting keeps whose turn it is", () => {
    let s = advanceTurn(fight([c("A", 20), c("B", 10), c("C", 5)])); // B up
    s = setInitiative(s, "C", 25);
    expect(s.combatants[s.turnIndex].id).toBe("B");
    expect(s.combatants[0].id).toBe("C");
  });
  it("next/prev wrap rounds", () => {
    let s = fight([c("A", 20), c("B", 10)]);
    s = advanceTurn(advanceTurn(s));
    expect(s.round).toBe(2);
    s = prevTurn(s);
    expect([s.round, s.combatants[s.turnIndex].id]).toEqual([1, "B"]);
    expect(prevTurn(prevTurn(s)).turnIndex).toBe(0);
  });
  it("removing an earlier combatant keeps the active one", () => {
    const s = removeCombatant(advanceTurn(advanceTurn(fight([c("A", 20), c("B", 10), c("C", 5)]))), "A");
    expect(s.combatants[s.turnIndex].id).toBe("C");
  });
  it("delay drops the actor behind the next one; ready clears at its next turn", () => {
    let s = setReadied(fight([c("A", 20), c("B", 10), c("C", 5)]), "C", "attack when the door opens");
    s = delayTurn(s);
    expect(s.combatants.map((x) => x.id)).toEqual(["B", "A", "C"]);
    expect(s.combatants[s.turnIndex].id).toBe("B");
    expect(sortByInitiative(s.combatants).map((x) => x.id)).toEqual(["B", "A", "C"]);
    s = advanceTurn(advanceTurn(s));
    expect(s.combatants[s.turnIndex].readied).toBeNull();
  });
  it("hidden foes never reach players; DM line names current and next", () => {
    let s = setHidden(fight([c("Durek", 18, { isPc: true }), c("Assassin", 15), c("Maren", 12, { isPc: true })]), "Assassin", true);
    expect(turnOrderView(s, { forPlayers: true })!.order.map((o) => o.id)).toEqual(["Durek", "Maren"]);
    expect(turnOrderView(s, { forPlayers: true })!.next!.id).toBe("Maren");
    expect(turnLine(s)).toBe("Round 1. It is Durek's turn. Next up: Assassin.");
    s = advanceTurn(s);
    const pub: any = publicCombat(s);
    expect(pub.combatants.map((x: any) => x.id)).toEqual(["Durek", "Maren"]);
    expect(pub.turnIndex).toBe(-1);
  });
});
