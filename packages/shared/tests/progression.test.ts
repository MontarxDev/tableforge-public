import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  levelForXp,
  xpForLevel,
  multiclassCheck,
  multiclassSlots,
  levelUpPlan,
  validateLevelUp,
  applyLevelUp,
  autoChoices,
  primaryAbilitiesOf,
  recommendLevelUp,
  characterSpellProfile,
  featEligibility,
  validateBaseAbilities,
  pointBuySpent,
  roll4d6DropLowest,
  type PlanInput,
} from "../src/progression";
import { canPick, emptySpellbook } from "../src/spellbook";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
const load = (cat: string, type: string) => JSON.parse(fs.readFileSync(path.join(root, cat, "entities", `${type}.json`), "utf8")) as any[];
const C24 = "dnd.srd521.ccby.v1";
const C14 = "dnd.srd51.ccby.v1";
const data = (cat: string) => {
  const classes = load(cat, "class");
  const subs = load(cat, "subclass");
  const feats = load(cat, "feat");
  const spells = new Map(load(cat, "spell").map((s) => [s.slug, s]));
  return {
    classes,
    feats,
    spells,
    getClass: (s: string) => classes.find((c) => c.slug === s),
    getSubclass: (s: string) => subs.find((c) => c.slug === s),
    subclassesFor: (c: string) => subs.filter((s) => s.data.class === c),
  };
};
const D = { [C24]: data(C24), [C14]: data(C14) };
const plan = (cat: string, sheet: any, classSlug: string) => {
  const d = D[cat];
  const input: PlanInput = { edition: cat === C24 ? "2024" : "2014", sheet, classSlug, getClass: d.getClass, getSubclass: d.getSubclass, subclassesFor: d.subclassesFor };
  return { input, plan: levelUpPlan(input) };
};
const fighter = (lvl: number, extra: any = {}) => ({ classSlug: "fighter", level: lvl, maxHp: 10 + (lvl - 1) * 8, currentHp: 10 + (lvl - 1) * 8, hitDie: 10, abilities: { str: 16, dex: 13, con: 14, int: 10, wis: 12, cha: 8 }, skills: ["Athletics", "Perception"], feats: [], ...extra });

describe("advancement", () => {
  it("XP thresholds follow the Character Advancement table", () => {
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(299)).toBe(1);
    expect(levelForXp(300)).toBe(2);
    expect(levelForXp(6500)).toBe(5);
    expect(levelForXp(355000)).toBe(20);
    expect(xpForLevel(11)).toBe(85000);
  });

  it("plans a fighter's level 4: ASI, fixed HP, PB stays +2", () => {
    const { plan: p } = plan(C24, fighter(3, { subclassSlug: "champion" }), "fighter");
    expect(p.toLevel).toBe(4);
    expect(p.hpAverage).toBe(6 + 2); // d10 → 6 + CON +2
    expect(p.asi?.kind).toBe("asi");
    expect(p.proficiencyBonusUp).toBe(false);
    expect(p.subclass.required).toBe(false);
  });

  it("requires the subclass at level 3 (2024) and level 1/2 for 2014 casters", () => {
    expect(plan(C24, fighter(2), "fighter").plan.subclass.required).toBe(true);
    expect(plan(C24, fighter(2), "fighter").plan.subclass.options.map((o) => o.slug)).toEqual(["champion"]);
    const wiz14 = { classSlug: "wizard", level: 1, maxHp: 7, currentHp: 7, hitDie: 6, abilities: { str: 8, dex: 14, con: 13, int: 16, wis: 12, cha: 10 } };
    const p14 = plan(C14, wiz14, "wizard").plan;
    expect(p14.subclass.required).toBe(true);
    expect(p14.subclass.options[0].slug).toBe("evocation");
  });

  it("validates choices and applies HP, ASI, PB and history", () => {
    const sheet = fighter(4, { subclassSlug: "champion" });
    const { input, plan: p } = plan(C24, sheet, "fighter");
    expect(p.proficiencyBonusUp).toBe(true); // level 5 → +3
    expect(validateLevelUp(input, p, { classSlug: "fighter", hp: { method: "roll", roll: 11 } }, D[C24].feats)[0]).toMatch(/1–10/);
    const ok = { classSlug: "fighter", hp: { method: "roll" as const, roll: 7 } };
    expect(validateLevelUp(input, p, ok, D[C24].feats)).toEqual([]);
    const next = applyLevelUp(sheet as any, p, ok, D[C24].feats);
    expect(next.level).toBe(5);
    expect(next.maxHp).toBe(sheet.maxHp + 9);
    expect(next.proficiencyBonus).toBe(3);
    expect(next.classes).toEqual([{ slug: "fighter", level: 5, hitDie: 10, subclassSlug: "champion" }]);
    expect(next.levelHistory?.[0]).toMatchObject({ level: 5, hp: 9, method: "roll", roll: 7 });
  });

  it("ASI: +2/+1+1 limits, 20 cap and retroactive CON hit points", () => {
    const sheet = fighter(3, { subclassSlug: "champion", abilities: { str: 19, dex: 13, con: 15, int: 10, wis: 12, cha: 8 } });
    const { input, plan: p } = plan(C24, sheet, "fighter");
    const bad = validateLevelUp(input, p, { classSlug: "fighter", hp: { method: "average" }, asi: { mode: "asi", plus: { str: 2 } } }, D[C24].feats);
    expect(bad.join()).toMatch(/above 20/);
    expect(validateLevelUp(input, p, { classSlug: "fighter", hp: { method: "average" }, asi: { mode: "asi", plus: { str: 1, con: 2 } } }, D[C24].feats).join()).toMatch(/\+2 to one/);
    const c = { classSlug: "fighter", hp: { method: "average" as const }, asi: { mode: "asi" as const, plus: { str: 1, con: 1 } } };
    expect(validateLevelUp(input, p, c, D[C24].feats)).toEqual([]);
    const next = applyLevelUp(sheet as any, p, c, D[C24].feats);
    expect(next.abilities.str).toBe(20);
    // CON 15→16: +1 mod → +1 HP per level (4) on top of 6+2
    expect(next.maxHp - sheet.maxHp).toBe(6 + 2 + 4);
  });

  it("feats in place of an ASI respect prerequisites and ability choices", () => {
    const grappler = D[C24].feats.find((f) => f.slug === "grappler");
    expect(featEligibility("2024", grappler, { totalLevel: 4, abilities: { str: 12, dex: 12 }, feats: [], slot: "asi" }).ok).toBe(false);
    const info = featEligibility("2024", grappler, { totalLevel: 4, abilities: { str: 14, dex: 12 }, feats: [], slot: "asi" });
    expect(info.ok).toBe(true);
    expect(info.abilityOptions).toEqual(["str", "dex"]);
    const boon = D[C24].feats.find((f) => f.slug === "boon-of-fate");
    expect(featEligibility("2024", boon, { totalLevel: 12, abilities: {}, feats: [], slot: "asi" }).reason).toMatch(/19/);
    const sheet = fighter(3, { subclassSlug: "champion" });
    const { input, plan: p } = plan(C24, sheet, "fighter");
    expect(validateLevelUp(input, p, { classSlug: "fighter", hp: { method: "average" }, asi: { mode: "feat", feat: "grappler" } }, D[C24].feats).join()).toMatch(/choose which ability/);
    const c = { classSlug: "fighter", hp: { method: "average" as const }, asi: { mode: "feat" as const, feat: "grappler", ability: "str" as const } };
    expect(validateLevelUp(input, p, c, D[C24].feats)).toEqual([]);
    const next = applyLevelUp(sheet as any, p, c, D[C24].feats);
    expect(next.feats).toContain("grappler");
    expect(next.abilities.str).toBe(17);
  });

  it("Fighting Style: 2024 feats, 2014 options from the class features", () => {
    const pal = { classSlug: "paladin", level: 1, maxHp: 12, currentHp: 12, hitDie: 10, abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 14 } };
    const p24 = plan(C24, pal, "paladin");
    expect(p24.plan.fightingStyle).not.toBeNull();
    expect(validateLevelUp(p24.input, p24.plan, { classSlug: "paladin", hp: { method: "average" }, fightingStyle: "defense" }, D[C24].feats)).toEqual([]);
    const p14 = plan(C14, pal, "paladin");
    expect(p14.plan.fightingStyle!.options.map((o) => o.slug)).toContain("defense");
    expect(applyLevelUp(pal as any, p14.plan, { classSlug: "paladin", hp: { method: "average" }, fightingStyle: "defense" }, D[C14].feats).fightingStyles).toEqual(["defense"]);
  });

  it("Expertise picks come from proficient skills", () => {
    const rogue = { classSlug: "rogue", level: 5, maxHp: 30, currentHp: 30, hitDie: 8, subclassSlug: "thief", abilities: { str: 8, dex: 17, con: 12, int: 12, wis: 12, cha: 12 }, skills: ["Stealth", "Perception", "Acrobatics"], expertise: ["Stealth", "Perception"] };
    const { input, plan: p } = plan(C24, rogue, "rogue");
    expect(p.expertise).toEqual({ count: 2, options: ["Acrobatics"] });
    expect(validateLevelUp(input, p, { classSlug: "rogue", hp: { method: "average" }, expertise: ["Acrobatics"] }, D[C24].feats)).toEqual([]);
  });

  it("autoChoices produce a valid quick level-up", () => {
    const sheet = fighter(3);
    const { input, plan: p } = plan(C24, { ...sheet, subclassSlug: "champion" }, "fighter");
    const c = autoChoices(p, input.sheet, ["str"]);
    expect(validateLevelUp(input, p, c, D[C24].feats)).toEqual([]);
  });

  it("parses primary abilities from text when the list is empty (2024 Fighter)", () => {
    expect(primaryAbilitiesOf({ primaryAbility: [], primaryAbilityText: "Strength or Dexterity" })).toEqual(["str", "dex"]);
    expect(primaryAbilitiesOf({ primaryAbility: ["int"] })).toEqual(["int"]);
    expect(primaryAbilitiesOf({})).toEqual([]);
  });

  it("recommendLevelUp flags average HP, a subclass, and +2 to the primary ability", () => {
    const sheet = fighter(3, { subclassSlug: "champion", abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 8 } });
    const { input, plan: p } = plan(C24, sheet, "fighter");
    const rec = recommendLevelUp(p, input.sheet, primaryAbilitiesOf({ primaryAbility: [], primaryAbilityText: "Strength or Dexterity" }));
    expect(rec.choices.hp.method).toBe("average");
    expect(rec.reasons.hp).toMatch(/average/);
    if (p.asi) {
      expect(rec.choices.asi).toMatchObject({ mode: "asi", plus: { str: 2 } });
      expect(rec.reasons.asi).toMatch(/Strength \+2/);
    }
    expect(validateLevelUp(input, p, rec.choices, D[C24].feats)).toEqual([]);
    const atSubclass = plan(C24, fighter(2), "fighter");
    const rec2 = recommendLevelUp(atSubclass.plan, atSubclass.input.sheet, ["str"]);
    expect(atSubclass.plan.subclass.required).toBe(true);
    expect(rec2.choices.subclassSlug).toBeTruthy();
    expect(rec2.reasons.subclass).toMatch(/first subclass|solid first/i);
  });
});

describe("multiclassing", () => {
  it("checks prerequisites of the current classes and the new one", () => {
    const d = D[C24];
    const low = { str: 16, dex: 10, con: 14, int: 12, wis: 10, cha: 8 };
    const r = multiclassCheck([d.getClass("fighter")], d.getClass("wizard"), low);
    expect(r.ok).toBe(false);
    expect(r.missing[0]).toMatch(/Wizard: Intelligence 13/);
    expect(multiclassCheck([d.getClass("paladin")], d.getClass("fighter"), { str: 16, cha: 10 }).missing[0]).toMatch(/Paladin: Charisma 13/);
    expect(multiclassCheck([d.getClass("fighter")], d.getClass("wizard"), { ...low, int: 13 }).ok).toBe(true);
    const { plan: p } = plan(C24, fighter(3, { subclassSlug: "champion" }), "wizard");
    expect(p.isNewClass).toBe(true);
    expect(p.prereqs.ok).toBe(false);
  });

  it("adds a class level and its multiclass proficiencies", () => {
    const sheet = fighter(3, { subclassSlug: "champion", abilities: { str: 16, dex: 13, con: 14, int: 14, wis: 12, cha: 8 } });
    const { input, plan: p } = plan(C24, sheet, "rogue");
    expect(p.classLevel).toBe(1);
    expect(p.multiclassGains).toContain("Light armor");
    expect(p.multiclassSkill?.options).toContain("Stealth");
    expect(p.expertise).not.toBeNull();
    const c = { classSlug: "rogue", hp: { method: "average" as const }, skill: "Stealth", expertise: ["Athletics", "Perception"] };
    expect(validateLevelUp(input, p, c, D[C24].feats)).toEqual([]);
    const next = applyLevelUp(sheet as any, p, c, D[C24].feats);
    expect(next.classes!.map((x) => `${x.slug}${x.level}`)).toEqual(["fighter3", "rogue1"]);
    expect(next.level).toBe(4);
    expect(next.classSlug).toBe("fighter");
    expect(next.skills).toContain("Stealth");
    expect(next.maxHp - sheet.maxHp).toBe(5 + 2);
  });

  it("multiclass spell slot table: 2024 rounds half-casters up, 2014 down", () => {
    const d24 = D[C24];
    const d14 = D[C14];
    const pw = [{ slug: "paladin", level: 3 }, { slug: "wizard", level: 2 }];
    expect(multiclassSlots("2024", pw, d24.getClass)).toEqual({ casterLevel: 4, slots: { "1": 4, "2": 3 } });
    expect(multiclassSlots("2014", pw, d14.getClass)).toEqual({ casterLevel: 3, slots: { "1": 4, "2": 2 } });
    // 2014 paladin 1 has no Spellcasting yet → wizard's own table applies
    expect(multiclassSlots("2014", [{ slug: "paladin", level: 1 }, { slug: "wizard", level: 1 }], d14.getClass)).toBeNull();
    expect(multiclassSlots("2024", [{ slug: "cleric", level: 5 }, { slug: "druid", level: 5 }], d24.getClass)?.slots).toEqual({ "1": 4, "2": 3, "3": 3, "4": 3, "5": 2 });
  });

  it("spell profile: secondary class lists as pools, combined slots, pact separate", () => {
    const d = D[C24];
    const sheet = { classSlug: "cleric", level: 4, abilities: { str: 10, dex: 10, con: 14, int: 14, wis: 16, cha: 14 }, classes: [{ slug: "cleric", level: 3, subclassSlug: "life-domain" }, { slug: "wizard", level: 1 }] };
    const p = characterSpellProfile({ edition: "2024", sheet, getClass: d.getClass });
    expect(p.slots).toEqual({ "1": 4, "2": 3 });
    expect(p.maxSpellLevel).toBe(2); // cleric 3's own max for its prepared list
    const pool = p.pools.find((x) => x.key === "mc:wizard:spells")!;
    expect(pool).toMatchObject({ list: "wizard", count: 4, minLevel: 1, maxLevel: 1 });
    expect(p.pools.find((x) => x.key === "mc:wizard:cantrips")?.count).toBe(3);
    const state = emptySpellbook();
    expect(canPick(p, state, d.spells.get("magic-missile"), "mc:wizard:spells", d.spells).ok).toBe(true);
    expect(canPick(p, state, d.spells.get("misty-step"), "mc:wizard:spells", d.spells).reason).toMatch(/level 1–1/);
    expect(canPick(p, state, d.spells.get("cure-wounds"), "mc:wizard:spells", d.spells).ok).toBe(false);
    const fw = { classSlug: "fighter", level: 4, abilities: { str: 16, dex: 10, con: 14, int: 14, wis: 10, cha: 14 }, classes: [{ slug: "fighter", level: 2 }, { slug: "warlock", level: 2 }] };
    const pf = characterSpellProfile({ edition: "2024", sheet: fw, getClass: d.getClass });
    expect(pf.pact).toEqual({ level: 1, count: 2 });
    expect(pf.slots).toEqual({});
    expect(pf.saveDC).toBe(8 + 2 + 2);
  });
});

describe("ability score generation", () => {
  it("standard array, 27-point buy and 4d6-drop-lowest", () => {
    expect(validateBaseAbilities("standard", { str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 })).toEqual([]);
    expect(validateBaseAbilities("standard", { str: 15, dex: 15, con: 13, int: 12, wis: 10, cha: 8 })).toHaveLength(1);
    const pb = { str: 15, dex: 15, con: 15, int: 8, wis: 8, cha: 8 };
    expect(pointBuySpent(pb)).toBe(27);
    expect(validateBaseAbilities("pointbuy", pb)).toEqual([]);
    expect(validateBaseAbilities("pointbuy", { ...pb, int: 9 })[0]).toMatch(/28\/27/);
    expect(validateBaseAbilities("pointbuy", { ...pb, str: 16 })[0]).toMatch(/8–15/);
    expect(validateBaseAbilities("roll", { str: 17, dex: 9, con: 12, int: 11, wis: 14, cha: 6 }, [6, 9, 11, 12, 14, 17])).toEqual([]);
    expect(validateBaseAbilities("roll", { str: 18, dex: 9, con: 12, int: 11, wis: 14, cha: 6 }, [6, 9, 11, 12, 14, 17])).toHaveLength(1);
    let i = 0;
    const seq = [0.99, 0.0, 0.5, 0.7];
    const r = roll4d6DropLowest(() => seq[i++ % 4]);
    expect(r.dice).toEqual([6, 1, 4, 5]);
    expect(r.total).toBe(15);
  });
});
