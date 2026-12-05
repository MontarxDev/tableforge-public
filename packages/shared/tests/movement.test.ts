import { describe, it, expect } from "vitest";
import { advanceTurn, grantDash, movementOf, restoreEconomy, spendEconomy, spendMovement, turnLeftLine, type CombatState } from "../src/combat";
import { publicCombat } from "../src/privacy";

const fight = (): CombatState => ({
  id: "c1",
  sessionId: "s1",
  round: 1,
  turnIndex: 0,
  status: "active",
  combatants: [
    { id: "ada", name: "Ada", initiative: 15, hp: 10, maxHp: 10, conditions: [], isPc: true, speedFt: 25 },
    { id: "gob", name: "Goblin", initiative: 12, hp: 7, maxHp: 7, conditions: [], isPc: false },
  ],
});

describe("movement without a battle map", () => {
  it("tracks feet from speed (30 ft when the stats don't say), spends and gives back, clamped", () => {
    let s = fight();
    expect(movementOf(s, "ada")).toEqual({ speedFt: 25, movedFt: 0, leftFt: 25, onMap: false });
    expect(movementOf(s, "gob")!.speedFt).toBe(30);
    s = spendMovement(s, "ada", 10);
    expect(movementOf(s, "ada")!.leftFt).toBe(15);
    s = spendMovement(s, "ada", 40);
    expect(movementOf(s, "ada")).toMatchObject({ movedFt: 25, leftFt: 0 });
    s = spendMovement(s, "ada", -5);
    expect(movementOf(s, "ada")!.leftFt).toBe(5);
    s = spendMovement(s, "ada", -100);
    expect(movementOf(s, "ada")!.movedFt).toBe(0);
    expect(movementOf(s, "nobody")).toBeNull();
  });

  it("Dash adds the creature's speed; a new turn resets movement", () => {
    let s = spendMovement(grantDash(fight(), "ada"), "ada", 30);
    expect(movementOf(s, "ada")).toMatchObject({ speedFt: 50, movedFt: 30, leftFt: 20 });
    s = advanceTurn(advanceTurn(s));
    expect(movementOf(s, "ada")).toMatchObject({ speedFt: 25, movedFt: 0, leftFt: 25 });
  });

  it("a map token is the truth when there is one", () => {
    const s = spendMovement(fight(), "ada", 10);
    expect(movementOf(s, "ada", { speedFt: 30, movedFt: 20 })).toEqual({ speedFt: 30, movedFt: 20, leftFt: 10, onMap: true });
  });

  it("players see feet moved (it happens in plain sight)", () => {
    const pub: any = publicCombat(spendMovement(fight(), "gob", 15));
    expect(pub.combatants[1].used.moveFt).toBe(15);
    expect(pub.combatants[0].speedFt).toBe(25);
    expect(movementOf(pub, "gob")!.leftFt).toBe(15);
  });

  it("sums up the turn in one line for the AI DM", () => {
    let s = spendMovement(spendEconomy(fight(), "ada", "bonus"), "ada", 5);
    expect(turnLeftLine(s)).toBe("Ada has left this turn: action ✓, bonus action ✗, reaction ✓, movement 20/25 ft.");
    s = restoreEconomy(s, "ada", "action", { extra: true });
    expect(turnLeftLine(s)).toContain("action 2/2");
    expect(turnLeftLine(s, { speedFt: 30, movedFt: 30 })).toContain("movement 0/30 ft.");
    expect(turnLeftLine({ ...s, status: "ended" })).toBe("");
  });
});
