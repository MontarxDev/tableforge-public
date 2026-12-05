import { describe, it, expect } from "vitest";
import { shove, shovePushCell, shoveSaveDc, helpDowned, DEFAULT_HOUSE_RULES } from "../src/tactical-rules";

describe("shove and help rules", () => {
  it("2014 contest: ties go to the defender; a target more than one size larger can't be shoved", () => {
    expect(shove({ attackerSize: "medium", targetSize: "large", attackerTotal: 16, targetTotal: 15, choice: "prone" })).toEqual({ ok: true, success: true, effect: "prone" });
    expect(shove({ attackerSize: "medium", targetSize: "large", attackerTotal: 15, targetTotal: 15, choice: "push" })).toEqual({ ok: true, success: false, effect: "resisted" });
    expect(shove({ attackerSize: "medium", targetSize: "huge", attackerTotal: 30, targetTotal: 1, choice: "push" }).ok).toBe(false);
  });
  it("2024 save DC is 8 + Strength modifier + proficiency bonus, and the push is 5 ft away", () => {
    expect(shoveSaveDc(3, 2)).toBe(13);
    expect(shovePushCell({ x: 2, y: 2 }, { x: 3, y: 2 })).toEqual({ x: 4, y: 2 });
    expect(shovePushCell({ x: 5, y: 5 }, { x: 4, y: 4 })).toEqual({ x: 3, y: 3 });
  });
  it("Help on a downed ally: RAW needs a Medicine check or a healer's kit; the house rule gets them up at 1 HP", () => {
    const raw = { helpRevives: false };
    expect(helpDowned(raw, { targetHp: 0, medicineTotal: 10 }).ok).toBe(true);
    expect(helpDowned(raw, { targetHp: 0, medicineTotal: 9 }).ok).toBe(false);
    expect(helpDowned(raw, { targetHp: 0, healersKit: true })).toMatchObject({ ok: true, hp: 0, stable: true });
    expect(helpDowned({ helpRevives: true }, { targetHp: 0 })).toMatchObject({ ok: true, hp: 1, resetDeathSaves: true });
    expect(helpDowned(DEFAULT_HOUSE_RULES, { targetHp: 8 }).ok).toBe(false);
  });
});

import { helpMarkEffects, helpMarksConsumed, HELP_ALLY_MARK, HELP_FOE_MARK } from "../src/tactical-rules";
import { conditionRollEffects, rollMathFor, combineModes } from "../src/checks";
import { clearCombatConditions } from "../src/utility";

describe("Help marks expire after the roll they apply to", () => {
  it("gives Advantage on the next attack or check, and on the next attack against a distracted foe", () => {
    expect(helpMarkEffects({ kind: "attack", actorConditions: [HELP_ALLY_MARK] }).adv).toHaveLength(1);
    expect(helpMarkEffects({ kind: "check", actorConditions: ["helped"] }).adv).toHaveLength(1);
    expect(helpMarkEffects({ kind: "save", actorConditions: ["helped"] }).adv).toHaveLength(0);
    expect(helpMarkEffects({ kind: "attack", targetConditions: [HELP_FOE_MARK] }).adv).toHaveLength(1);
    expect(helpMarkEffects({ kind: "check", targetConditions: ["distracted"] }).adv).toHaveLength(0);
    expect(conditionRollEffects({ conditions: ["helped"] }, "attack", null).adv.join(" ")).toMatch(/Helped/);
    expect(conditionRollEffects({ conditions: ["helped"] }, "check", "wis").adv.join(" ")).toMatch(/Helped/);
    expect(conditionRollEffects({ conditions: ["helped"] }, "save", "wis").adv).toHaveLength(0);
    const math = rollMathFor({ abilities: { wis: 10 }, conditions: ["helped"], level: 1 }, { type: "skill", ability: "wis", skill: "Perception" });
    expect(math.mode).toBe("advantage");
    expect(combineModes("disadvantage", helpMarkEffects({ kind: "check", actorConditions: ["helped"] }).adv.length, 0)).toBe("normal");
  });
  it("consumes the ally mark on an attack or check, the foe mark only on an attack, and never on a save", () => {
    expect(helpMarksConsumed({ kind: "attack", actorId: "ava", targetId: "ogre", actorConditions: ["helped"], targetConditions: ["distracted"] })).toEqual([
      { id: "ava", condition: "helped" },
      { id: "ogre", condition: "distracted" },
    ]);
    expect(helpMarksConsumed({ kind: "check", actorId: "ava", targetId: "ogre", actorConditions: ["helped"], targetConditions: ["distracted"] })).toEqual([
      { id: "ava", condition: "helped" },
    ]);
    expect(helpMarksConsumed({ kind: "save", actorId: "ava", actorConditions: ["helped"], targetConditions: ["distracted"] })).toEqual([]);
    expect(helpMarksConsumed({ kind: "attack", actorId: "ava", actorConditions: [] })).toEqual([]);
  });
  it("clears a leftover helped mark when the fight ends", () => {
    expect(clearCombatConditions(["helped", "poisoned", "prone"])).toEqual({ kept: ["poisoned"], cleared: ["helped", "prone"] });
  });
});
