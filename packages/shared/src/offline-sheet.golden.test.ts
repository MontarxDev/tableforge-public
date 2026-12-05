/**
 * Golden tests: SRD 5.1 class tables typed independently from the SRD 5.1 PDF, checked against the
 * bundled data AND against a character built level by level 1→20 through the real level-up path.
 */
import { describe, expect, it } from "vitest";
import { offlineSheet as O } from "./index";

const HD: Record<string, number> = { barbarian: 12, bard: 8, cleric: 8, druid: 8, fighter: 10, monk: 8, paladin: 10, ranger: 10, rogue: 8, sorcerer: 6, warlock: 8, wizard: 6 };
const PB = [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 6];
const ASI: Record<string, number[]> = Object.fromEntries(Object.keys(HD).map((c) => [c, [4, 8, 12, 16, 19]]));
ASI.fighter = [4, 6, 8, 12, 14, 16, 19];
ASI.rogue = [4, 8, 10, 12, 16, 19];
const FULL: number[][] = [
  [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1],
];
const HALF: number[][] = [
  [], [2], [3], [3], [4, 2], [4, 2], [4, 3], [4, 3], [4, 3, 2], [4, 3, 2], [4, 3, 3], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 1],
  [4, 3, 3, 2], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2], [4, 3, 3, 3, 2],
];
const WARLOCK_SLOTS = [1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4];
const WARLOCK_SLOT_LEVEL = [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5];
const tier = (l: number, a: number, b: number, c: number) => (l >= 10 ? c : l >= 4 ? b : a);
const CANTRIPS: Record<string, (l: number) => number> = {
  bard: (l) => tier(l, 2, 3, 4), cleric: (l) => tier(l, 3, 4, 5), druid: (l) => tier(l, 2, 3, 4),
  sorcerer: (l) => tier(l, 4, 5, 6), warlock: (l) => tier(l, 2, 3, 4), wizard: (l) => tier(l, 3, 4, 5),
};
const KNOWN: Record<string, number[]> = {
  bard: [4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 15, 16, 18, 19, 19, 20, 22, 22, 22],
  ranger: [0, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11],
  sorcerer: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 13, 13, 14, 14, 15, 15, 15, 15],
  warlock: [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15],
};
const INVOCATIONS = [0, 2, 2, 2, 3, 3, 4, 4, 5, 5, 5, 6, 6, 6, 7, 7, 7, 8, 8, 8];
/** Signature features by level (SRD class tables). */
const FEATURES: Record<string, [number, string][]> = {
  barbarian: [[1, "Rage"], [1, "Unarmored Defense"], [2, "Reckless Attack"], [2, "Danger Sense"], [3, "Primal Path"], [5, "Extra Attack"], [5, "Fast Movement"], [7, "Feral Instinct"], [9, "Brutal Critical"], [11, "Relentless Rage"], [15, "Persistent Rage"], [18, "Indomitable Might"], [20, "Primal Champion"]],
  bard: [[1, "Bardic Inspiration"], [2, "Jack of All Trades"], [2, "Song of Rest"], [3, "Expertise"], [5, "Font of Inspiration"], [6, "Countercharm"], [10, "Magical Secrets"], [20, "Superior Inspiration"]],
  cleric: [[1, "Spellcasting"], [2, "Channel Divinity"], [5, "Destroy Undead"], [10, "Divine Intervention"]],
  druid: [[1, "Druidic"], [2, "Wild Shape"], [18, "Timeless Body"], [20, "Archdruid"]],
  fighter: [[1, "Fighting Style"], [1, "Second Wind"], [2, "Action Surge"], [3, "Martial Archetype"], [5, "Extra Attack"], [9, "Indomitable"], [11, "Extra Attack"], [20, "Extra Attack"]],
  monk: [[1, "Martial Arts"], [2, "Ki"], [3, "Deflect Missiles"], [4, "Slow Fall"], [5, "Extra Attack"], [5, "Stunning Strike"], [7, "Evasion"], [14, "Diamond Soul"], [18, "Empty Body"], [20, "Perfect Self"]],
  paladin: [[1, "Divine Sense"], [1, "Lay on Hands"], [2, "Divine Smite"], [3, "Divine Health"], [5, "Extra Attack"], [6, "Aura of Protection"], [10, "Aura of Courage"], [11, "Improved Divine Smite"], [14, "Cleansing Touch"]],
  ranger: [[1, "Favored Enemy"], [1, "Natural Explorer"], [2, "Fighting Style"], [3, "Primeval Awareness"], [5, "Extra Attack"], [8, "Land's Stride"], [10, "Hide in Plain Sight"], [14, "Vanish"], [18, "Feral Senses"], [20, "Foe Slayer"]],
  rogue: [[1, "Expertise"], [1, "Sneak Attack"], [1, "Thieves' Cant"], [2, "Cunning Action"], [5, "Uncanny Dodge"], [7, "Evasion"], [11, "Reliable Talent"], [14, "Blindsense"], [15, "Slippery Mind"], [18, "Elusive"], [20, "Stroke of Luck"]],
  sorcerer: [[1, "Spellcasting"], [2, "Font of Magic"], [3, "Metamagic"], [20, "Sorcerous Restoration"]],
  warlock: [[1, "Pact Magic"], [2, "Eldritch Invocations"], [3, "Pact Boon"], [11, "Mystic Arcanum"], [20, "Eldritch Master"]],
  wizard: [[1, "Arcane Recovery"], [18, "Spell Mastery"], [20, "Signature Spell"]],
};
const SUB_FEATURES: Record<string, [number, string][]> = {
  barbarian: [[3, "Frenzy"], [6, "Mindless Rage"], [10, "Intimidating Presence"], [14, "Retaliation"]],
  bard: [[3, "Cutting Words"], [6, "Additional Magical Secrets"], [14, "Peerless Skill"]],
  cleric: [[1, "Disciple of Life"], [6, "Blessed Healer"], [17, "Supreme Healing"]],
  druid: [[2, "Natural Recovery"], [6, "Land's Stride"], [14, "Nature's Sanctuary"]],
  fighter: [[3, "Improved Critical"], [7, "Remarkable Athlete"], [15, "Superior Critical"], [18, "Survivor"]],
  monk: [[3, "Open Hand Technique"], [6, "Wholeness of Body"], [17, "Quivering Palm"]],
  paladin: [[3, "Sacred Weapon"], [7, "Aura of Devotion"], [20, "Holy Nimbus"]],
  ranger: [[3, "Hunter's Prey"], [7, "Defensive Tactics"], [15, "Superior Hunter's Defense"]],
  rogue: [[3, "Fast Hands"], [9, "Supreme Sneak"], [17, "Thief's Reflexes"]],
  sorcerer: [[1, "Draconic Resilience"], [6, "Elemental Affinity"], [18, "Draconic Presence"]],
  warlock: [[1, "Dark One's Blessing"], [6, "Dark One's Own Luck"], [14, "Hurl Through Hell"]],
  wizard: [[2, "Evocation Savant"], [10, "Empowered Evocation"], [14, "Overchannel"]],
};
const SUBCLASS_AT: Record<string, number> = { cleric: 1, sorcerer: 1, warlock: 1, druid: 2, wizard: 2, barbarian: 3, bard: 3, fighter: 3, monk: 3, paladin: 3, ranger: 3, rogue: 3 };

describe("bundled SRD 5.1 tables match the SRD (independently typed)", () => {
  for (const cls of Object.keys(HD)) {
    it(`${cls}: hit die, ASI levels, subclass level`, () => {
      expect(O.srd.classes[cls].hitDie).toBe(HD[cls]);
      expect(O.asiLevels(cls)).toEqual(ASI[cls]);
      expect(O.subclassLevel(cls)).toBe(SUBCLASS_AT[cls]);
    });
  }
});

function walk(cls: string, base?: Record<string, number>) {
  let c = O.suggestNewCharacter(cls, base ? { base: base as any } : {});
  expect(O.validateCharacter(c)).toEqual([]);
  const out = [c];
  for (let l = 2; l <= 20; l++) {
    c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, cls));
    out.push(c);
  }
  return out;
}

describe("every class 1→20 through the real level-up path", () => {
  for (const cls of Object.keys(HD)) {
    it(`${cls} 1→20: HP, PB, slots, cantrips, spells, ASIs, features, audit`, () => {
      // Fixed CON 14 throughout (base 14 with no CON ASI possible before primary hits 20? we read CON from the sheet each level)
      const chars = walk(cls);
      chars.forEach((c, i) => {
        const L = i + 1;
        const d = O.deriveSheet(c);
        expect(d.totalLevel).toBe(L);
        expect(d.pb).toBe(PB[i]);
        // HP: max die at 1, SRD fixed average after; CON read from the final sheet (CON increases are retroactive)
        const con = d.mods.con;
        let hp = HD[cls] + con + (L - 1) * (HD[cls] / 2 + 1 + con);
        if (cls === "sorcerer") hp += L; // Draconic Resilience (SRD subclass)
        expect(d.maxHp, `${cls} ${L} HP`).toBe(hp);
        expect(d.hitDice[HD[cls]]).toBe(L);
        // Slots
        const slots = d.slots.filter((n) => n > 0);
        if (["bard", "cleric", "druid", "sorcerer", "wizard"].includes(cls)) expect(slots, `${cls} ${L} slots`).toEqual(FULL[i]);
        else if (["paladin", "ranger"].includes(cls)) expect(slots, `${cls} ${L} slots`).toEqual(HALF[i]);
        else expect(slots).toEqual([]);
        if (cls === "warlock") expect(d.pact).toEqual({ slots: WARLOCK_SLOTS[i], level: WARLOCK_SLOT_LEVEL[i] });
        const sc = d.spellcasting[0];
        if (CANTRIPS[cls]) expect(sc.cantrips, `${cls} ${L} cantrips`).toBe(CANTRIPS[cls](L));
        if (KNOWN[cls] && KNOWN[cls][i]) expect(sc.known, `${cls} ${L} known`).toBe(KNOWN[cls][i]);
        if (KNOWN[cls] && KNOWN[cls][i]) expect(c.classes[0].spells!.length).toBe(KNOWN[cls][i]);
        if (cls === "wizard") expect(c.classes[0].spells!.length).toBe(6 + 2 * (L - 1));
        if (cls === "warlock") expect((c.classes[0].featureChoices?.["eldritch-invocations"] ?? []).length).toBe(INVOCATIONS[i]);
        const ab = ({ bard: "cha", cleric: "wis", druid: "wis", paladin: "cha", ranger: "wis", sorcerer: "cha", warlock: "cha", wizard: "int" } as any)[cls];
        if (sc) {
          expect(sc.saveDc).toBe(8 + PB[i] + d.mods[ab as "cha"]);
          expect(sc.attack).toBe(PB[i] + d.mods[ab as "cha"]);
          if (["cleric", "druid", "wizard"].includes(cls)) expect(sc.prepared).toBe(Math.max(1, d.mods[ab as "cha"] + L));
          if (cls === "paladin") expect(sc.prepared).toBe(Math.max(1, d.mods.cha + Math.floor(L / 2)));
        }
        // ASIs taken exactly at the class's ASI levels
        expect(c.asi.map((a) => Number(a.at.split(":")[1]))).toEqual(ASI[cls].filter((x) => x <= L));
        // Saves: proficient ones get PB
        for (const s of O.srd.classes[cls].saves) expect(d.saves[s as "str"].bonus).toBe(d.mods[s as "str"] + PB[i]);
        expect(d.passivePerception).toBe(10 + d.skills.perception.bonus);
        expect(O.auditDerived(c).ok).toBe(true);
      });
      const last = O.deriveSheet(chars[19]);
      const names = (lvl: number) => last.features.filter((f) => f.level === lvl).map((f) => f.name);
      for (const [lvl, n] of FEATURES[cls]) expect(names(lvl).some((x) => x.includes(n)), `${cls} ${lvl} ${n} in ${names(lvl)}`).toBe(true);
      for (const [lvl, n] of SUB_FEATURES[cls]) expect(names(lvl).some((x) => x.includes(n)), `${cls} ${lvl} ${n} in ${names(lvl)}`).toBe(true);
      expect(chars[SUBCLASS_AT[cls] - 2]?.classes[0].subclass ?? null).toBeNull();
      expect(chars[SUBCLASS_AT[cls] - 1].classes[0].subclass).toBe(O.srd.classes[cls].subclass.slug);
    });
  }
});

describe("ability score methods", () => {
  const base = (s: number[]) => Object.fromEntries(O.ABS.map((a, i) => [a, s[i]])) as any;
  it("point buy: exactly 27 is fine, 28 is not, 8–15 only", () => {
    const c = O.suggestNewCharacter("fighter");
    expect(O.validateBase({ ...c, abilityMethod: "pointbuy", base: base([15, 15, 15, 8, 8, 8]) })).toEqual([]); // 27
    expect(O.validateBase({ ...c, abilityMethod: "pointbuy", base: base([15, 15, 15, 9, 8, 8]) })[0]).toMatch(/28\/27/);
    expect(O.validateBase({ ...c, abilityMethod: "pointbuy", base: base([16, 8, 8, 8, 8, 8]) })[0]).toMatch(/8–15/);
    expect(O.validateBase({ ...c, abilityMethod: "pointbuy", base: base([13, 13, 13, 13, 13, 12]) })[0]).toMatch(/29\/27/);
  });
  it("point buy costs follow the SRD table", () => {
    expect(O.POINT_BUY_COST).toEqual({ 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 });
    expect(O.pointBuySpent(base([14, 14, 14, 10, 10, 10]))).toBe(27);
  });
  it("standard array must be used once each", () => {
    const c = O.suggestNewCharacter("wizard");
    expect(O.validateBase({ ...c, abilityMethod: "standard", base: base([15, 15, 13, 12, 10, 8]) })[0]).toMatch(/Standard array/);
  });
  it("manual (rolled at the table) 3–18", () => {
    const c = O.suggestNewCharacter("wizard");
    expect(O.validateBase({ ...c, abilityMethod: "manual", base: base([18, 3, 12, 11, 10, 9]) })).toEqual([]);
    expect(O.validateBase({ ...c, abilityMethod: "manual", base: base([19, 3, 12, 11, 10, 9]) })[0]).toMatch(/3 and 18/);
  });
  it("racial bonuses: hill dwarf +2 CON +1 WIS and +1 HP per level; half-elf choices validated; cap 20", () => {
    const c = O.suggestNewCharacter("cleric", { race: "dwarf", subrace: "hill-dwarf" });
    const d = O.deriveSheet(c);
    expect(d.abilities.con).toBe(c.base.con + 2);
    expect(d.abilities.wis).toBe(c.base.wis + 1);
    expect(d.maxHp).toBe(8 + d.mods.con + 1);
    expect(O.validateCharacter(c)).toEqual([]);
    const he = O.suggestNewCharacter("bard", { race: "half-elf", raceAbilityChoices: ["cha" as any, "dex"], raceSkillChoices: ["perception", "stealth"] });
    expect(O.validateCharacter(he).join()).toMatch(/Half-Elf: pick 2 different/);
    const ok = O.suggestNewCharacter("bard", { race: "half-elf", raceAbilityChoices: ["con", "dex"], raceSkillChoices: ["perception", "stealth"] });
    expect(O.validateCharacter(ok)).toEqual([]);
  });
  it("an ASI past 20 is rejected", () => {
    let c = O.suggestNewCharacter("fighter", { base: base([15, 14, 13, 12, 10, 8]), race: "human" }); // STR 16
    for (let l = 2; l <= 3; l++) c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "fighter"));
    const p = O.suggestLevelUp(c, "fighter");
    p.asi = { kind: "asi", plus: { str: 2 } };
    c = O.applyOfflineLevelUp(c, p); // 18
    for (let l = 5; l <= 5; l++) c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "fighter"));
    const p6 = O.suggestLevelUp(c, "fighter");
    p6.asi = { kind: "asi", plus: { str: 2 } };
    c = O.applyOfflineLevelUp(c, p6); // 20
    for (let l = 7; l <= 7; l++) c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "fighter"));
    const p8 = O.suggestLevelUp(c, "fighter");
    p8.asi = { kind: "asi", plus: { str: 2 } };
    expect(() => O.applyOfflineLevelUp(c, p8)).toThrow(/over 20/);
    p8.asi = { kind: "asi", plus: { str: 1, dex: 2 } };
    expect(() => O.applyOfflineLevelUp(c, p8)).toThrow(/\+2 to one ability or \+1 to two/);
  });
});

describe("level-up guards", () => {
  it("HP roll must be possible on the die; average is SRD fixed value", () => {
    const c = O.suggestNewCharacter("wizard");
    const p = O.suggestLevelUp(c, "wizard");
    expect(O.planLevelUp(c, "wizard").average).toBe(4);
    expect(() => O.applyOfflineLevelUp(c, { ...p, hp: { method: "roll", roll: 7 } })).toThrow(/d6/);
    const r = O.applyOfflineLevelUp(c, { ...p, hp: { method: "roll", roll: 1 } });
    const m = O.deriveSheet(r).mods.con;
    expect(O.deriveSheet(r).maxHp).toBe(6 + m + Math.max(1, 1 + m));
  });
  it("a low roll still gives at least 1 HP", () => {
    const c = O.suggestNewCharacter("wizard", { abilityMethod: "manual", base: { str: 10, dex: 10, con: 3, int: 16, wis: 10, cha: 10 } });
    const r = O.applyOfflineLevelUp(c, { ...O.suggestLevelUp(c, "wizard"), hp: { method: "roll", roll: 1 } });
    expect(O.deriveSheet(r).mods.con).toBe(-3); // 3 +1 human
    expect(O.deriveSheet(r).maxHp).toBe(6 - 3 + 1);
  });
  it("spells must come from the class list and a castable level", () => {
    const c = O.suggestNewCharacter("sorcerer");
    const p = O.suggestLevelUp(c, "sorcerer");
    expect(() => O.applyOfflineLevelUp(c, { ...p, spellsAdd: ["cure-wounds"] })).toThrow(/isn't a Sorcerer spell/);
    expect(() => O.applyOfflineLevelUp(c, { ...p, spellsAdd: ["fireball"] })).toThrow(/level 1 or lower/);
  });
  it("subclass is required at the right level and not before", () => {
    let c = O.suggestNewCharacter("fighter");
    c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "fighter"));
    const p = O.suggestLevelUp(c, "fighter");
    expect(() => O.applyOfflineLevelUp(c, { ...p, subclass: null })).toThrow(/subclass/);
    const custom = O.applyOfflineLevelUp(c, { ...p, subclass: null, customSubclass: "Battle Master" });
    expect(O.deriveSheet(custom).classLine).toBe("Fighter 3 (Battle Master)");
  });
  it("custom (non-SRD) feat by name is validated", () => {
    let c = O.suggestNewCharacter("fighter");
    for (let l = 2; l <= 3; l++) c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "fighter"));
    const p = O.suggestLevelUp(c, "fighter");
    const t = O.applyOfflineLevelUp(c, { ...p, asi: { kind: "custom-feat", name: "Tough", hpPerLevel: 2 } });
    expect(O.deriveSheet(t).maxHp).toBe(O.deriveSheet(O.applyOfflineLevelUp(c, p)).maxHp - 0 + 8 - (O.deriveSheet(O.applyOfflineLevelUp(c, p)).mods.con - O.deriveSheet(t).mods.con) * 4);
    expect(() => O.applyOfflineLevelUp(c, { ...p, asi: { kind: "custom-feat", name: "Silly", plus: { str: 2, dex: 1 } } })).toThrow(/at most \+2/);
  });
  it("Grappler needs STR 13", () => {
    let c = O.suggestNewCharacter("wizard", { base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 } }); // STR 9 with human
    for (let l = 2; l <= 3; l++) c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "wizard"));
    expect(() => O.applyOfflineLevelUp(c, { ...O.suggestLevelUp(c, "wizard"), asi: { kind: "feat", feat: "grappler" } })).toThrow(/STR 13/);
  });
});

describe("multiclass", () => {
  it("prerequisites: both the current and the new class", () => {
    const w = O.suggestNewCharacter("wizard", { race: "elf", subrace: "high-elf", base: { str: 8, dex: 10, con: 14, int: 15, wis: 13, cha: 12 } });
    expect(O.planLevelUp(w, "fighter").blocked.join()).toMatch(/STR 13 or DEX 13/);
    expect(O.planLevelUp(w, "paladin").blocked.join()).toMatch(/STR 13, CHA 13/);
    expect(O.validateCharacter(w)).toEqual([]);
    const f = O.suggestNewCharacter("fighter", { base: { str: 15, dex: 10, con: 14, int: 12, wis: 8, cha: 12 }, abilityMethod: "pointbuy" });
    expect(O.planLevelUp(f, "wizard").blocked).toEqual([]);
    const f2 = O.suggestNewCharacter("fighter", { base: { str: 15, dex: 10, con: 14, int: 11, wis: 8, cha: 13 }, abilityMethod: "pointbuy" });
    expect(O.planLevelUp(f2, "wizard").blocked.join()).toMatch(/INT 13/);
  });
  it("Paladin 2 / Sorcerer 3 uses the multiclass slot table (caster level 4), saves only from the first class", () => {
    let c = O.suggestNewCharacter("paladin", { base: { str: 15, dex: 8, con: 13, int: 10, wis: 12, cha: 14 } });
    c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "paladin"));
    for (let i = 0; i < 3; i++) c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "sorcerer"));
    const d = O.deriveSheet(c);
    expect(d.casterLevel).toBe(4);
    expect(d.slots.filter(Boolean)).toEqual([4, 3]);
    expect(d.saves.wis.proficient && d.saves.cha.proficient).toBe(true);
    expect(d.saves.con.proficient).toBe(false); // sorcerer CON save not gained
    expect(d.pb).toBe(3);
    const sorc = d.spellcasting.find((s) => s.classSlug === "sorcerer")!;
    expect(sorc.maxSpellLevel).toBe(2); // own table: sorcerer 3 learns up to 2nd
    expect(d.maxHp).toBe(10 + d.mods.con + (6 + d.mods.con) + 3 * (4 + d.mods.con) + 3);
    expect(O.validateCharacter(c)).toEqual([]);
  });
  it("Paladin 1 adds no caster levels; Ranger 3 + Wizard 1 = caster level 2", () => {
    let c = O.suggestNewCharacter("ranger", { base: { str: 10, dex: 15, con: 12, int: 13, wis: 14, cha: 8 } });
    for (let i = 0; i < 2; i++) c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "ranger"));
    c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "wizard"));
    const d = O.deriveSheet(c);
    expect(d.casterLevel).toBe(2);
    expect(d.slots.filter(Boolean)).toEqual([3]);
    expect(c.classes[1].skills).toEqual([]); // wizard gives no multiclass skill
  });
  it("Warlock pact slots stay separate from multiclass slots", () => {
    let c = O.suggestNewCharacter("warlock", { base: { str: 8, dex: 14, con: 13, int: 10, wis: 12, cha: 15 } });
    c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "warlock"));
    c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "sorcerer"));
    const d = O.deriveSheet(c);
    expect(d.pact).toEqual({ slots: 2, level: 1 });
    expect(d.slots.filter(Boolean)).toEqual([2]);
  });
  it("multiclass Rogue grants one skill from its list; armor proficiencies follow the multiclass table", () => {
    let c = O.suggestNewCharacter("wizard", { base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 } });
    c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "rogue"));
    expect(c.classes[1].skills.length).toBe(1);
    const d = O.deriveSheet(c);
    expect(d.proficiencies).toContain("Light Armor");
    expect(O.validateCharacter({ ...c, classes: [c.classes[0], { ...c.classes[1], skills: ["religion"] }] }).join()).toMatch(/skill must be from its list|Duplicate/);
  });
});

describe("AC + sheet math", () => {
  it("barbarian unarmored defense, monk unarmored defense, armor max dex, shield", () => {
    const b = O.suggestNewCharacter("barbarian");
    const db = O.deriveSheet(b);
    expect(db.ac).toBe(10 + db.mods.dex + db.mods.con);
    const m = O.suggestNewCharacter("monk");
    const dm = O.deriveSheet(m);
    expect(dm.ac).toBe(10 + dm.mods.dex + dm.mods.wis);
    const f = { ...O.suggestNewCharacter("fighter"), armor: "scale-mail", shield: true };
    const df = O.deriveSheet(f);
    expect(df.ac).toBe(14 + Math.min(2, df.mods.dex) + 2 + (f.classes[0].featureChoices?.["fighter-fighting-style"]?.[0] === "fighter-fighting-style-defense" ? 1 : 0));
  });
  it("wizard can't wear heavy armor", () => {
    expect(O.validateCharacter({ ...O.suggestNewCharacter("wizard"), armor: "plate-armor" }).join()).toMatch(/Not proficient with heavy/);
  });
  it("a hand-edited wrong number is caught by the audit engine", () => {
    const c = O.suggestNewCharacter("cleric");
    const d = O.deriveSheet(c);
    const bad = { ...d, maxHp: d.maxHp + 1 };
    expect(O.auditDerived(c, bad).ok).toBe(false);
  });
  it("sheet code round-trips", () => {
    const c = O.suggestNewCharacter("bard");
    expect(O.decodeOfflineSheet(O.encodeOfflineSheet(c))).toEqual(c);
  });
  it("SRD attribution present", () => {
    expect(O.SRD51_ATTRIBUTION).toMatch(/CC|Creative Commons Attribution 4.0/);
  });
});
