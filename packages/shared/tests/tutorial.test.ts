import { describe, expect, it } from "vitest";
import {
  TUTORIAL_PREGENS,
  TUTORIAL_STEPS,
  classifyRoll,
  heskReply,
  newTutorialState,
  tutorialReduce,
  type TutorialSignal,
  type TutorialState,
} from "../src/tutorial";

function run(signals: TutorialSignal[], from = newTutorialState("t0")) {
  let s: TutorialState = from;
  const effects: any[] = [];
  for (const sig of signals) {
    const r = tutorialReduce(s, sig, "t1");
    s = r.state;
    effects.push(...r.effects);
  }
  return { s, effects };
}
const types = (e: any[]) => e.map((x) => x.type);
const roll = (p: Partial<Extract<TutorialSignal, { type: "roll" }>>): TutorialSignal => ({ type: "roll", kind: "skill", label: "Athletics", total: 12, who: "Brannoc", characterId: "c1", ...p });

const toFight: TutorialSignal[] = [
  { type: "begin", names: ["Brannoc"] },
  { type: "ui", what: "sheet_opened" },
  roll({}),
  { type: "player_message", text: "What happened here?", who: "Brannoc" },
  { type: "ui", what: "spellbook_opened", caster: false, who: "Brannoc" },
];

describe("tutorial state machine", () => {
  it("steps are ordered and every step has a goal", () => {
    expect(TUTORIAL_STEPS.map((s) => s.id)).toEqual(["pick", "sheet", "check", "talk", "spell", "fight", "rest", "loot", "handout", "done"]);
    for (const s of TUTORIAL_STEPS) expect(s.goal.length).toBeGreaterThan(10);
  });

  it("ignores signals that don't belong to the current step", () => {
    const { s, effects } = run([{ type: "ui", what: "sheet_opened" }, roll({}), { type: "rest", restType: "short", who: "x" }]);
    expect(s.step).toBe("pick");
    expect(effects).toEqual([]);
    const b = run([{ type: "begin", names: ["A"] }, roll({}), { type: "loot" }]);
    expect(b.s.step).toBe("sheet");
  });

  it("walks the scripted path to the fight", () => {
    const { s, effects } = run(toFight);
    expect(s.step).toBe("fight");
    expect(s.completed).toEqual(["pick", "sheet", "check", "talk", "spell"]);
    expect(s.check).toEqual({ who: "Brannoc", total: 12, success: true });
    expect(types(effects)).toContain("start_fight");
    expect(effects.some((e) => e.speaker === "Hesk Tamwick" && /Goblins/.test(e.text))).toBe(true);
    expect(s.fight).toMatchObject({ awaiting: "attack", attacks: 0 });
  });

  it("a failed check still moves the story on", () => {
    const { s, effects } = run([{ type: "begin", names: ["A"] }, { type: "ui", what: "sheet_opened" }, roll({ total: 4, who: "A" })]);
    expect(s.step).toBe("talk");
    expect(s.check?.success).toBe(false);
    expect(effects.some((e) => /not quite 10/.test(e.text ?? ""))).toBe(true);
  });

  it("attack/damage rolls do not count as the ability check", () => {
    const { s } = run([{ type: "begin", names: ["A"] }, { type: "ui", what: "sheet_opened" }, roll({ kind: "weapon_attack", label: "Longsword attack" })]);
    expect(s.step).toBe("check");
  });

  it("a caster advances the spell step by casting", () => {
    const { s, effects } = run([...toFight.slice(0, 4), { type: "ui", what: "spellbook_opened", caster: true }, { type: "spell_cast", slug: "light", spellName: "Light", who: "Ilsabet", characterId: "c2", level: 0 }]);
    expect(s.step).toBe("fight");
    expect(effects.some((e) => /blazes with cold white light/.test(e.text ?? ""))).toBe(true);
  });

  it("AI narrator: talk step waits for the AI's reply", () => {
    const base = { ...run(toFight.slice(0, 3)).s, narrator: "ai" as const };
    const a = tutorialReduce(base, { type: "player_message", text: "hi", who: "A" });
    expect(a.state.step).toBe("talk");
    expect(a.effects).toEqual([]);
    const b = tutorialReduce(a.state, { type: "assistant_message" });
    expect(b.state.step).toBe("spell");
  });

  it("fight: PC turn coaching, attack -> hit -> damage -> foe down -> rest", () => {
    let { s } = run(toFight);
    const step = (sig: TutorialSignal) => {
      const r = tutorialReduce(s, sig, "t2");
      s = r.state;
      return r.effects;
    };
    expect(step({ type: "turn", upName: "Brannoc", upIsPc: true, round: 1 })[0].text).toMatch(/Armor Class/);
    expect(step(roll({ kind: "weapon_damage", label: "Longsword damage", total: 6 }))[0].text).toMatch(/roll your attack first/);
    expect(step(roll({ kind: "weapon_attack", label: "Longsword attack", total: 15, nat20: false }))).toEqual([
      { type: "resolve_attack", who: "Brannoc", characterId: "c1", total: 15, nat20: false, nat1: false },
    ]);
    expect(step({ type: "attack_result", hit: true, crit: false, target: "Goblin 1", ac: 12, total: 15, who: "Brannoc" })[0].text).toMatch(/A hit/);
    expect(s.fight?.awaiting).toBe("damage");
    expect(step(roll({ kind: "weapon_damage", label: "Longsword damage", total: 8, expr: "1d8+3" }))).toEqual([
      { type: "apply_damage", who: "Brannoc", amount: 8, crit: false, expr: "1d8+3" },
    ]);
    expect(step({ type: "damage_applied", target: "Goblin 1", amount: 8, down: true, foesLeft: 1, who: "Brannoc" })[0].text).toMatch(/drops/);
    expect(step({ type: "turn", upName: "Goblin 2", upIsPc: false, round: 1 })).toEqual([{ type: "monster_turn", name: "Goblin 2" }]);
    expect(s.step).toBe("fight");
    // miss
    step({ type: "turn", upName: "Brannoc", upIsPc: true, round: 2 });
    step(roll({ kind: "weapon_attack", label: "Longsword attack", total: 5 }));
    expect(step({ type: "attack_result", hit: false, crit: false, target: "Goblin 2", ac: 12, total: 5, who: "Brannoc" })[0].text).toMatch(/miss/);
    expect(s.fight?.awaiting).toBe("attack");
    // auto-hit spell
    expect(step({ type: "spell_cast", slug: "magic-missile", spellName: "Magic Missile", who: "Ilsabet", characterId: "c2", level: 1 })[0]).toMatchObject({ type: "auto_damage", expr: "3d4+3" });
    expect(step({ type: "spell_cast", slug: "sacred-flame", spellName: "Sacred Flame", who: "Dorrin", characterId: "c3", level: 0 })[0]).toMatchObject({ type: "save_spell", ability: "dex" });
    const last = step({ type: "damage_applied", target: "Goblin 2", amount: 7, down: true, foesLeft: 0, who: "Ilsabet" });
    expect(s.step).toBe("rest");
    expect(types(last)).toEqual(expect.arrayContaining(["end_fight", "narrate"]));
    expect(s.fight).toMatchObject({ attacks: 2, hits: 1, spells: 2 });
  });

  it("crit doubles dice through apply_damage", () => {
    let { s } = run(toFight);
    s = tutorialReduce(s, { type: "attack_result", hit: true, crit: true, target: "Goblin 1", ac: 12, total: 24, who: "B" }).state;
    const r = tutorialReduce(s, roll({ kind: "weapon_damage", label: "Longsword damage", total: 9 }));
    expect(r.effects[0]).toMatchObject({ type: "apply_damage", crit: true });
  });

  it("finishes rest -> loot -> handout -> done", () => {
    let { s } = run(toFight);
    s = tutorialReduce(s, { type: "damage_applied", target: "Goblin 2", amount: 7, down: true, foesLeft: 0, who: "A" }).state;
    const r1 = tutorialReduce(s, { type: "rest", restType: "short", who: "A" });
    expect(r1.state.step).toBe("loot");
    expect(types(r1.effects)).toContain("open_loot");
    expect(types(r1.effects)).toContain("spend_hit_dice");
    expect(types(tutorialReduce(s, { type: "rest", restType: "long", who: "A" }).effects)).not.toContain("spend_hit_dice");
    const r2 = tutorialReduce(r1.state, { type: "loot" });
    expect(r2.state.step).toBe("handout");
    expect(types(r2.effects)).toContain("give_handout");
    const r3 = tutorialReduce(r2.state, { type: "ui", what: "handout_seen" });
    expect(r3.state.step).toBe("done");
    expect(r3.state.completed).toContain("handout");
    expect(tutorialReduce(r3.state, { type: "skip" }).state.step).toBe("done");
  });

  it("skip moves exactly one step and emits that step's beats", () => {
    const begun = run([{ type: "begin", names: ["A"] }]).s;
    expect(tutorialReduce(newTutorialState(), { type: "skip" }).state.step).toBe("pick");
    let s = begun;
    const seen: string[] = [];
    while (s.step !== "done") {
      const r = tutorialReduce(s, { type: "skip" });
      s = r.state;
      seen.push(s.step);
      if (s.step === "fight") expect(types(r.effects)).toContain("start_fight");
      if (s.step === "rest") expect(types(r.effects)).toContain("end_fight");
    }
    expect(seen).toEqual(["check", "talk", "spell", "fight", "rest", "loot", "handout", "done"]);
  });

  it("helpers: roll classification + Hesk replies", () => {
    expect(classifyRoll({ kind: "dice", label: "Attack roll" }).isAttack).toBe(true);
    expect(classifyRoll({ kind: "spell_damage", label: "Fire Bolt damage" }).isDamage).toBe(true);
    expect(classifyRoll({ kind: "skill", label: "Athletics" }).isCheck).toBe(true);
    expect(classifyRoll({ kind: "save", label: "DEX save" }).isCheck).toBe(false);
    expect(heskReply("who did this?", 0)).toMatch(/Goblins/);
    expect(heskReply("asdf", 1)).toMatch(/reeds/);
    expect(TUTORIAL_PREGENS.map((p) => p.id)).toEqual(["fighter", "wizard", "cleric", "rogue"]);
  });
});

import { weaponAttack, critDamage, isWeaponProficient } from "../src/weapons";
describe("weapon attacks", () => {
  const dagger = { slug: "dagger", name: "Dagger", data: { category: "weapon", damage: "1d4", damageType: "piercing", properties: ["finesse", "light", "thrown"], weaponCategory: "simple", weaponRange: "melee", range: { normal: 5 } } };
  const greatsword = { slug: "greatsword", name: "Greatsword", data: { category: "weapon", damage: "2d6", damageType: "slashing", properties: ["heavy"], weaponCategory: "martial", weaponRange: "melee" } };
  const shortbow = { slug: "shortbow", name: "Shortbow", data: { category: "weapon", damage: "1d6", weaponCategory: "simple", weaponRange: "ranged", range: { normal: 80, long: 320 } } };
  it("picks STR / DEX / finesse and adds proficiency", () => {
    const fighter = { abilities: { str: 17, dex: 13 }, level: 1 };
    expect(weaponAttack(fighter, greatsword, ["Simple Weapons", "Martial Weapons"])).toMatchObject({ ability: "str", attackBonus: 5, damage: "2d6+3", proficient: true });
    const rogue = { abilities: { str: 8, dex: 17 }, level: 1 };
    expect(weaponAttack(rogue, dagger, ["Simple Weapons"])).toMatchObject({ ability: "dex", attackBonus: 5, damage: "1d4+3" });
    expect(weaponAttack(rogue, shortbow, ["Simple Weapons"])).toMatchObject({ ability: "dex", ranged: true, range: "80/320 ft" });
    expect(weaponAttack({ abilities: { str: 10, dex: 10 }, level: 1 }, greatsword, ["Simple Weapons"])).toMatchObject({ proficient: false, attackBonus: 0, damage: "2d6" });
    expect(weaponAttack(fighter, { slug: "rope", name: "Rope", data: { category: "gear" } }, [])).toBeNull();
    expect(isWeaponProficient(["Shortswords"], { slug: "shortsword", name: "Shortsword" })).toBe(true);
    expect(critDamage("1d8+3")).toBe("2d8+3");
    expect(critDamage("2d6")).toBe("4d6");
  });
});
