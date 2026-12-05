import { describe, it, expect } from "vitest";
import { groupTurnOrder, letterLabels } from "../src/components/combat/turnOrderModel";

const c = (id: string, name: string, initiative: number, extra: any = {}) => ({ id, name, initiative, hp: 7, maxHp: 7, conditions: [], isPc: false, ...extra });

describe("turn order bar model", () => {
  it("labels identical foes A/B/C and groups same-initiative foes", () => {
    const cs = [c("p", "Durek", 18, { isPc: true }), c("g1", "Goblin", 12), c("g2", "Goblin", 12), c("g3", "Goblin", 12), c("o", "Ogre", 5)];
    expect(Object.values(letterLabels(cs))).toContain("Goblin C");
    const v = groupTurnOrder({ combatants: cs, turnIndex: 0, round: 1 });
    const g = v.items.find((i: any) => i.group === "Goblin") as any;
    expect(g.count).toBe(3);
    expect(v.currentLabel).toBe("Durek");
    expect(v.nextLabel).toBe("Goblin");
    const ex = groupTurnOrder({ combatants: cs, turnIndex: 0 }, { expanded: "Goblin" });
    expect(ex.items.filter((i: any) => i.group === "Goblin").length).toBe(3);
  });
  it("dims finished turns, shows ? on a hidden turn, brackets party blocks", () => {
    const cs = [c("a", "Durek", 15, { isPc: true }), c("b", "Maren", 15, { isPc: true }), c("o", "Ogre", 5)];
    const v = groupTurnOrder({ combatants: cs, turnIndex: 2 }, { partyBlock: true });
    const toks = v.items.filter((i: any) => i.kind === "tok") as any[];
    expect(toks[0].done && toks[1].done).toBe(true);
    expect([toks[0].block, toks[1].block]).toEqual(["start", "end"]);
    const h = groupTurnOrder({ combatants: cs.slice(0, 2), turnIndex: -1, hiddenTurn: true });
    expect(h.currentLabel).toBe("?");
  });
});

describe("playtest round 3: the turn bar says what the fight feed says", () => {
  it("numbered foes keep their names (Giant Rat 1, not Giant Rat A)", async () => {
    const { letterLabels } = await import("../src/components/combat/turnOrderModel");
    const labels = letterLabels([{ id: "a", name: "Giant Rat 1" }, { id: "b", name: "Giant Rat 2" }]);
    expect(labels).toEqual({ a: "Giant Rat 1", b: "Giant Rat 2" });
  });
});
