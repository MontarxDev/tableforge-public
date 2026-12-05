import { describe, it, expect } from "vitest";
import {
  attunedAcBonus,
  channelDivinityMax,
  destroyUndeadCr,
  effectiveMaxHp,
  exhaustionEffects,
  exhaustionSpeed,
  higherTempHp,
  itemGrantsBonus,
  lineageProficiencies,
  abjureOutcome,
  auraWardingFt,
  classLevelOf,
  divineStrikeDice,
  houseFeatureProfiles,
  ignoresNecroticResistance,
  naturesWrathRestrained,
  protectiveSpiritHeal,
  rebukeDamage,
  redemptionBacklash,
  reaperAllows,
  relentlessMoveFt,
  restHouseMarks,
  ruleOfCoolPlan,
  undyingSentinel,
  rechargeResources,
  restExhaustion,
  setItemAttuned,
  smiteDice,
  spendChannelUse,
  spendDivineSense,
  spendLayOnHands,
  syncClassResources,
  tollDamageDice,
  touchOfDeathDamage,
  turnFaithlessOutcome,
  turnUndeadOutcome,
} from "../src/house-2014";

describe("house 2014 rules", () => {
  it("Toll the Dead uses a d8, or a d12 when the target is missing hit points, and scales", () => {
    expect(tollDamageDice(1, false)).toEqual({ count: 1, faces: 8 });
    expect(tollDamageDice(4, true)).toEqual({ count: 1, faces: 12 });
    expect(tollDamageDice(5, true).count).toBe(2);
    expect(tollDamageDice(11, false).count).toBe(3);
    expect(tollDamageDice(17, true)).toEqual({ count: 4, faces: 12 });
  });

  it("Touch of Death is 5 plus twice the cleric level", () => {
    expect(touchOfDeathDamage(2)).toBe(9);
    expect(touchOfDeathDamage(5)).toBe(15);
  });

  it("Divine Smite dice cap at 5d8, add one die against undead or fiends, and double on a crit", () => {
    expect(smiteDice(1).count).toBe(2);
    expect(smiteDice(2).count).toBe(3);
    expect(smiteDice(4).count).toBe(5);
    expect(smiteDice(9).count).toBe(5);
    expect(smiteDice(4, { undeadOrFiend: true }).count).toBe(6);
    expect(smiteDice(1, { crit: true }).count).toBe(4);
    expect(smiteDice(4, { undeadOrFiend: true, crit: true }).count).toBe(12);
    expect(smiteDice(1).type).toBe("radiant");
  });

  it("Channel Divinity recharges on a short rest; Lay on Hands and Divine Sense wait for a long rest", () => {
    expect(channelDivinityMax("cleric", 2)).toBe(1);
    expect(channelDivinityMax("cleric", 6)).toBe(2);
    expect(channelDivinityMax("cleric", 18)).toBe(3);
    expect(channelDivinityMax("paladin", 2)).toBe(0);
    expect(channelDivinityMax("paladin", 3)).toBe(1);
    const paladin = syncClassResources({ classSlug: "paladin", level: 2, abilities: { cha: 16 } });
    expect(paladin.layOnHands).toEqual({ left: 10, max: 10 });
    expect(paladin.divineSense.max).toBe(4);
    expect(paladin.channelDivinity.max).toBe(0);
    const cleric = syncClassResources({ classSlug: "cleric", level: 2, abilities: { cha: 14 } });
    expect(cleric.channelDivinity.max).toBe(1);
    const spent = spendChannelUse(cleric);
    expect(spent.pools.channelDivinity.used).toBe(1);
    const short = rechargeResources(spent.pools, "short");
    expect(short.channelDivinity.used).toBe(0);
    const lay = spendLayOnHands(paladin, 3);
    expect(lay.healed).toBe(3);
    expect(lay.pools.layOnHands.left).toBe(7);
    const cure = spendLayOnHands(lay.pools, 0, true);
    expect(cure.cured).toBe(true);
    expect(cure.pools.layOnHands.left).toBe(2);
    const sensed = spendDivineSense(paladin);
    expect(sensed.pools.divineSense.used).toBe(1);
    const long = rechargeResources({ ...sensed.pools, layOnHands: cure.pools.layOnHands }, "long");
    expect(long.layOnHands.left).toBe(10);
    expect(long.divineSense.used).toBe(0);
    expect(spendLayOnHands(cure.pools, 9).error).toMatch(/Not enough/);
  });

  it("Turn Undead destroys by CR from level 5 and otherwise turns on a failed Wisdom save", () => {
    expect(destroyUndeadCr(4)).toBeNull();
    expect(destroyUndeadCr(5)).toBe(0.5);
    expect(destroyUndeadCr(8)).toBe(1);
    expect(destroyUndeadCr(17)).toBe(4);
    expect(turnUndeadOutcome({ distFt: 35, canPerceive: true, saveTotal: 5, dc: 13, cr: 0.25, clericLevel: 5 })).toBe("out-of-range");
    expect(turnUndeadOutcome({ distFt: 10, canPerceive: false, saveTotal: 5, dc: 13, cr: 0.25, clericLevel: 5 })).toBe("unaware");
    expect(turnUndeadOutcome({ distFt: 10, canPerceive: true, saveTotal: 14, dc: 13, cr: 0.25, clericLevel: 5 })).toBe("saved");
    expect(turnUndeadOutcome({ distFt: 10, canPerceive: true, saveTotal: 8, dc: 13, cr: 0.25, clericLevel: 5 })).toBe("destroyed");
    expect(turnUndeadOutcome({ distFt: 10, canPerceive: true, saveTotal: 8, dc: 13, cr: 1, clericLevel: 5 })).toBe("turned");
    expect(turnUndeadOutcome({ distFt: 10, canPerceive: true, saveTotal: 8, dc: 13, cr: 2, clericLevel: 2 })).toBe("turned");
  });

  it("Oath of the Ancients turns fey and fiends, and Nature's Wrath restrains on a failed save", () => {
    expect(turnFaithlessOutcome({ distFt: 10, canPerceive: true, kind: "fiend", saveTotal: 5, dc: 13 })).toBe("turned");
    expect(turnFaithlessOutcome({ distFt: 10, canPerceive: true, kind: "fey", saveTotal: 18, dc: 13 })).toBe("saved");
    expect(turnFaithlessOutcome({ distFt: 10, canPerceive: true, kind: "humanoid", saveTotal: 5, dc: 13 })).toBe("not-that-kind");
    expect(naturesWrathRestrained(10, 14)).toBe(true);
    expect(naturesWrathRestrained(14, 14)).toBe(false);
  });

  it("Mountain Dwarf adds light and medium armor", () => {
    expect(lineageProficiencies("mountain-dwarf")).toEqual(["light armor", "medium armor"]);
    expect(lineageProficiencies("hill-dwarf")).toEqual([]);
  });

  it("temporary hit points keep the higher pool", () => {
    expect(higherTempHp(4, 7)).toBe(7);
    expect(higherTempHp(9, 3)).toBe(9);
    expect(higherTempHp(0, 0)).toBe(0);
  });

  it("attunement stops at 3 and only attuned items grant a bonus", () => {
    const items = [
      { name: "A", requiresAttunement: true, bonusAc: 1 },
      { name: "B", requiresAttunement: true, bonusAc: 1 },
      { name: "C", requiresAttunement: true, bonusAc: 1 },
      { name: "D", requiresAttunement: true, bonusAc: 1 },
      { name: "Sword", bonusAc: 1 },
    ];
    let next = setItemAttuned(items, 0, true).items;
    next = setItemAttuned(next, 1, true).items;
    next = setItemAttuned(next, 2, true).items;
    expect(setItemAttuned(next, 3, true).error).toMatch(/at most 3/);
    expect(attunedAcBonus(next)).toBe(3);
    expect(itemGrantsBonus(next[3])).toBe(false);
    expect(attunedAcBonus([{ requiresAttunement: true, attuned: false, bonusAc: 2 }])).toBe(0);
  });

  it("exhaustion uses the six 2014 steps and a fed long rest removes one", () => {
    expect(exhaustionEffects(3)).toEqual([
      "Disadvantage on ability checks",
      "Speed halved",
      "Disadvantage on attack rolls and saving throws",
    ]);
    expect(exhaustionSpeed(30, 2)).toBe(15);
    expect(exhaustionSpeed(30, 5)).toBe(0);
    expect(effectiveMaxHp(20, 4)).toBe(10);
    expect(restExhaustion(3, true)).toBe(2);
    expect(restExhaustion(3, false)).toBe(3);
    expect(exhaustionEffects(6).at(-1)).toBe("Death");
  });

  it("resolves Ancients, Death, Vengeance, and Redemption numbers, and a logged rule of cool", () => {
    expect(auraWardingFt(6)).toBe(0);
    expect(auraWardingFt(7)).toBe(10);
    expect(auraWardingFt(18)).toBe(30);
    expect(undyingSentinel({ hpBefore: 8, damage: 10, maxHp: 40, used: false })).toEqual({ hp: 1, triggered: true });
    expect(undyingSentinel({ hpBefore: 8, damage: 10, maxHp: 40, used: true })).toEqual({ hp: 0, triggered: false });
    expect(undyingSentinel({ hpBefore: 8, damage: 48, maxHp: 40, used: false }).hp).toBe(0);
    expect(divineStrikeDice(7)).toBe(0);
    expect(divineStrikeDice(8)).toBe(1);
    expect(divineStrikeDice(14)).toBe(2);
    const death = { classSlug: "cleric", level: 6, subclassSlug: "death-domain" };
    expect(ignoresNecroticResistance(death, "spell")).toBe(true);
    expect(ignoresNecroticResistance(death, "channel")).toBe(true);
    expect(ignoresNecroticResistance(death, "weapon")).toBe(false);
    expect(ignoresNecroticResistance({ ...death, level: 5 }, "spell")).toBe(false);
    expect(reaperAllows("death-domain", { data: { level: 0, school: "necromancy" } }, 2, 0, 2)).toBe(true);
    expect(reaperAllows("death-domain", { data: { level: 1, school: "necromancy" } }, 2, 0, 2)).toBe(false);
    expect(reaperAllows("death-domain", { data: { level: 3, school: "necromancy" } }, 2, 0, 17)).toBe(true);
    expect(abjureOutcome(false)).toBe("frightened");
    expect(abjureOutcome(true)).toBe("slowed");
    expect(rebukeDamage(9, false)).toBe(9);
    expect(rebukeDamage(9, true)).toBe(4);
    expect(protectiveSpiritHeal(10, 40, 15, 4)).toBe(11);
    expect(protectiveSpiritHeal(30, 40, 15, 4)).toBe(0);
    expect(redemptionBacklash(7)).toBe(3);
    expect(relentlessMoveFt(30)).toBe(15);
    expect(classLevelOf({ classes: [{ slug: "paladin", level: 7 }] }, "paladin")).toBe(7);
    const cool = ruleOfCoolPlan({ op: "stunt", who: "Durek", ability: "dex", dc: 15, note: "swing" });
    expect(cool.ok && cool.line.startsWith("Rule of cool:")).toBe(true);
    expect(ruleOfCoolPlan({ op: "stunt", who: "Durek", ability: "dex", dc: 12 }).ok).toBe(false);
    expect(ruleOfCoolPlan({ op: "advantage", who: "Durek" }).ok).toBe(true);
    expect("hp" in (ruleOfCoolPlan({ op: "inspiration", who: "Maren" }) as object)).toBe(false);
    expect(restHouseMarks({ undyingUsed: true, elderRounds: 3, vowRounds: 2 }, "long").undyingUsed).toBe(false);
    const dock = houseFeatureProfiles({ classSlug: "paladin", level: 3, subclassSlug: "oath-of-the-ancients" });
    expect(dock.map((p) => p.slug)).toEqual(expect.arrayContaining(["natures-wrath", "turn-the-faithless"]));
  });
});
