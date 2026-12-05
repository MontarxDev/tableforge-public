import { describe, it, expect } from "vitest";
import { advanceTurn, canSpend, economyOf, restoreEconomy, slotForCost, spendEconomy, type CombatState } from "../src/combat";
import { publicCombat } from "../src/privacy";

const fight = (): CombatState => ({
  id: "c1",
  sessionId: "s1",
  round: 1,
  turnIndex: 0,
  status: "active",
  combatants: [
    { id: "ada", name: "Ada", initiative: 15, hp: 10, maxHp: 10, conditions: [], isPc: true },
    { id: "gob", name: "Goblin", initiative: 12, hp: 7, maxHp: 7, conditions: [], isPc: false },
  ],
});

describe("action economy (SRD: one action, one bonus action per turn; one reaction per round)", () => {
  it("maps referee time costs onto slots", () => {
    expect(slotForCost("action")).toBe("action");
    expect(slotForCost("bonus_action")).toBe("bonus");
    expect(slotForCost("Bonus Action")).toBe("bonus");
    expect(slotForCost("reaction")).toBe("reaction");
    expect(slotForCost("free")).toBeNull();
    expect(slotForCost("minute")).toBeNull();
    expect(slotForCost(undefined)).toBeNull();
  });

  it("one action and one bonus action on your turn; the second is refused with a reason", () => {
    let s = fight();
    expect(canSpend(s, "ada", "action").ok).toBe(true);
    s = spendEconomy(s, "ada", "action", "Attack");
    const again = canSpend(s, "ada", "action");
    expect(again.ok).toBe(false);
    expect(again.ok === false && again.reason).toMatch(/already used their action/);
    expect(canSpend(s, "ada", "bonus").ok).toBe(true); // separate slot
    s = spendEconomy(s, "ada", "bonus");
    expect(canSpend(s, "ada", "bonus").ok).toBe(false);
    expect(economyOf(s, "ada")).toMatchObject({ isTurn: true, action: { used: 1, max: 1, left: 0 }, bonus: { left: 0 }, reaction: { left: 1 } });
    expect(s.combatants[0].used?.notes).toEqual(["Attack"]);
  });

  it("actions only on your own turn; a reaction any time, once per round, back at the start of your turn", () => {
    let s = fight();
    const offTurn = canSpend(s, "gob", "action");
    expect(offTurn.ok).toBe(false);
    expect(offTurn.ok === false && offTurn.reason).toMatch(/isn't Goblin's turn/);
    expect(canSpend(s, "gob", "bonus").ok).toBe(false);
    expect(canSpend(s, "gob", "reaction").ok).toBe(true);
    s = spendEconomy(s, "gob", "reaction", "Opportunity attack");
    expect(canSpend(s, "gob", "reaction").ok).toBe(false);
    s = spendEconomy(s, "ada", "action");
    s = advanceTurn(s); // Goblin's turn: its slate is clean (reaction regained)
    expect(canSpend(s, "gob", "reaction").ok).toBe(true);
    expect(canSpend(s, "gob", "action").ok).toBe(true);
    // Ada's use stays on the tracker until her own next turn, and she can't act now.
    expect(canSpend(s, "ada", "action").ok).toBe(false);
    s = advanceTurn(s); // round 2, Ada again
    expect(s.round).toBe(2);
    expect(canSpend(s, "ada", "action").ok).toBe(true);
  });

  it("DM override: restore gives a slot back, grant adds an extra one this turn (Action Surge)", () => {
    let s = spendEconomy(fight(), "ada", "action");
    s = restoreEconomy(s, "ada", "action");
    expect(economyOf(s, "ada")!.action.left).toBe(1);
    s = spendEconomy(s, "ada", "action");
    s = restoreEconomy(s, "ada", "action", { extra: true });
    expect(economyOf(s, "ada")!.action).toEqual({ used: 1, max: 2, left: 1 });
    expect(canSpend(s, "ada", "action").ok).toBe(true);
    s = advanceTurn(advanceTurn(s));
    expect(economyOf(s, "ada")!.action.max).toBe(1); // the extra is for that turn only
  });

  it("outside a fight, or for someone not in it, nothing is gated", () => {
    expect(canSpend(null, "ada", "action").ok).toBe(true);
    expect(canSpend({ ...fight(), status: "ended" }, "ada", "action").ok).toBe(true);
    expect(canSpend(fight(), "stranger", "action").ok).toBe(true);
  });

  it("players see the tracker's spent slots (it's table-visible info)", () => {
    const s = spendEconomy(fight(), "gob", "reaction");
    const pub = publicCombat(s as any);
    expect(pub.combatants.find((c: any) => c.id === "gob")?.used).toMatchObject({ reaction: 1 });
  });
});
