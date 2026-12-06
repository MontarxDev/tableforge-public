import { describe, it, expect } from "vitest";
import * as R from "../src/tactical-rules";

describe("tactical-mode features on 5e 2014 RAW", () => {
  it("reaction prefs: ask/always/never, skip without a reaction or slot", () => {
    expect(R.resolveReaction({}, "shield", { reactionAvailable: true })).toBe("prompt");
    expect(R.resolveReaction({ shield: "always" }, "shield", { reactionAvailable: true })).toBe("auto");
    expect(R.resolveReaction({ shield: "never" }, "shield", { reactionAvailable: true })).toBe("skip");
    expect(R.resolveReaction({ shield: "always" }, "shield", { reactionAvailable: true, slotAvailable: false })).toBe("skip");
    expect(R.resolveReaction({}, "opportunity-attack", { reactionAvailable: false })).toBe("skip");
  });
  it("movement bar with dash", () => {
    expect(R.movementBar(25, 10)).toEqual({ totalFt: 25, leftFt: 15, pct: 60, squares: 3 });
    expect(R.movementBar(30, 40, 30).leftFt).toBe(20);
  });
  it("advantage sources cancel regardless of count", () => {
    const s = R.advantageSummary([{ label: "Bless? no — Reckless", kind: "adv" }, { label: "Help", kind: "adv" }, { label: "Poisoned", kind: "dis" }]);
    expect(s.mode).toBe("normal");
    expect(s.cancelled).toBe(true);
    expect(R.advantageSummary([{ label: "Prone target", kind: "adv" }]).mode).toBe("advantage");
  });
  it("roll moment keeps the right die, hides DC, flags nat 20", () => {
    const m = R.checkRollMoment({ d20s: [4, 20], mode: "advantage", parts: [{ label: "STR", value: 5 }, { label: "prof", value: 2 }], dc: 15, showDc: false });
    expect([m.kept, m.dropped, m.total, m.success, m.nat, m.dcLabel]).toEqual([20, 4, 27, true, 20, "DC ?"]);
    expect(m.breakdown).toBe("d20 20 +5 STR +2 prof");
    expect(R.checkRollMoment({ d20s: [4, 20], mode: "disadvantage", parts: [], dc: 5, showDc: true }).success).toBe(false);
  });
  it("surprise is per creature; Alert never surprised", () => {
    const r = R.surpriseFor([{ id: "a", name: "Durek", passivePerception: 12 }, { id: "b", name: "Maren", passivePerception: 14 }, { id: "c", name: "Scout", passivePerception: 8, alert: true }], [13, 17]);
    expect(r.map((x) => x.surprised)).toEqual([true, false, false]);
  });
  it("short rest spends hit dice (+CON, min 0 each); long rest 24h and half HD", () => {
    expect(R.shortRestSpend({ hitDiceLeft: 2, hitDie: 10, conMod: 4, rolls: [3, 6, 9], hp: 5, maxHp: 24 })).toEqual({ spent: 2, hitDiceLeft: 0, healed: 17, hp: 22 });
    expect(R.shortRestSpend({ hitDiceLeft: 1, hitDie: 8, conMod: -3, rolls: [1], hp: 5, maxHp: 9 }).healed).toBe(0);
    expect(R.longRestCheck(0, 20 * 3_600_000)).toEqual({ ok: false, waitHours: 4 });
    expect(R.longRestCheck(0, 24 * 3_600_000).ok).toBe(true);
    expect(R.longRestHitDice(5, 0)).toBe(2);
    expect(R.longRestHitDice(1, 0)).toBe(1);
    expect(R.longRestHitDice(4, 3)).toBe(4);
  });
  it("shove size limit, ties to defender; jumps from STR", () => {
    expect(R.shove({ attackerSize: "medium", targetSize: "huge", attackerTotal: 20, targetTotal: 1, choice: "prone" }).ok).toBe(false);
    expect(R.shove({ attackerSize: "medium", targetSize: "large", attackerTotal: 12, targetTotal: 12, choice: "push" })).toMatchObject({ success: false });
    expect(R.shove({ attackerSize: "small", targetSize: "medium", attackerTotal: 15, targetTotal: 9, choice: "prone" })).toMatchObject({ success: true, effect: "prone" });
    expect(R.jumpDistance(20, { running: true })).toMatchObject({ longFt: 20, highFt: 8 });
    expect(R.jumpDistance(15, { running: false })).toMatchObject({ longFt: 7, highFt: 2 });
    expect(R.jumpDistance(15, { running: true, rules: { jumpBonusAction: true } }).cost).toMatch(/bonus action/);
  });
  it("surfaces cost double, high ground only as house rule", () => {
    expect(R.moveCostFt(10, R.SURFACES.grease.difficult)).toBe(20);
    expect(R.highGroundMod(15, 0, { highGroundBonus: false })).toBe(0);
    expect(R.highGroundMod(15, 0, { highGroundBonus: true })).toBe(2);
    expect(R.highGroundMod(0, 15, { highGroundBonus: true })).toBe(-2);
    expect(R.highGroundMod(8, 0, { highGroundBonus: true })).toBe(2);
    expect(R.highGroundMod(5, 0, { highGroundBonus: true })).toBe(0);
    expect(R.normalizeHouseRules({})).toEqual(R.DEFAULT_HOUSE_RULES);
  });
  it("verified tactical house rules: nat 1/20 on checks, DC labels, inspiration cap", () => {
    expect(R.natOutcome("check", 20, { natExtremesOnChecks: false })).toBeNull();
    expect(R.natOutcome("check", 1, { natExtremesOnChecks: true })).toBe("auto-fail");
    expect(R.natOutcome("attack", 20, { natExtremesOnChecks: false })).toBe("auto-success");
    expect(R.natOutcome("save", 20, { natExtremesOnChecks: true })).toBeNull();
    expect([R.dcDifficulty(15), R.dcDifficulty(20), R.dcDifficulty(10)]).toEqual(["Medium", "Hard", "Easy"]);
    expect(R.addInspiration(4)).toBe(4);
    expect(R.addInspiration(2, 5)).toBe(4);
    expect(R.SURFACES.grease.source).toMatch(/not flammable/);
  });
  it("carry STR x15 with size; unidentified until short rest or Identify", () => {
    expect(R.carryCapacity(20)).toBe(300);
    expect(R.carryCapacity(10, "large")).toBe(300);
    expect(R.carryState(200, 12).over).toBe(true);
    expect(R.identifyItem({ magic: true }, null).identified).toBe(false);
    expect(R.identifyItem({ magic: true }, "short-rest").identified).toBe(true);
    expect(R.identifyItem({ magic: false }, null).identified).toBe(true);
  });
});
