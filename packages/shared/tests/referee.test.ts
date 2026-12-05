import { describe, it, expect } from "vitest";
import { validateRuling, fallbackRuling, classifyFreeform, outcomeOf, effectsFor, rulingLine, parseJsonLoose, dcLabel, RULING_JSON_SCHEMA } from "../src/referee";

const good = {
  verdict: "check",
  summary: "climb the tavern wall onto the roof",
  reason: "few handholds",
  check: { type: "skill", ability: "str", skill: "Athletics", dc: 12 },
  mode: "advantage",
  modeReason: "a rain barrel to step on",
  time: { cost: "minutes", minutes: 1 },
  onSuccess: "You reach the roof.",
  onFailure: "You slide back down.",
  onFailBy5: "You fall.",
  effects: { success: [{ type: "elevation", heightFt: 15, surface: "roof" }], failBy5: [{ type: "fall", heightFt: 10 }] },
};

describe("referee: ruling validator", () => {
  it("accepts a well-formed ruling and labels the DC from the SRD table", () => {
    const { ruling, errors } = validateRuling(good);
    expect(errors).toEqual([]);
    expect(ruling!.check).toEqual({ type: "skill", ability: "str", skill: "Athletics", dc: 12, difficulty: "Easy" });
    expect(ruling!.effects.success[0]).toEqual({ type: "elevation", target: { self: true }, heightFt: 15, surface: "roof" });
    expect(rulingLine(ruling!)).toBe("Athletics DC 12 to climb the tavern wall onto the roof; Advantage — a rain barrel to step on");
  });

  it("repairs small slips: aliases, case, difficulty words, skill-as-ability, prose around the JSON", () => {
    const text = "Sure! ```json\n" + JSON.stringify({ ...good, verdict: "Check", check: { ability: "Athletics", dc: "medium" }, time: "Bonus Action", mode: "ADVANTAGE" }) + "\n```";
    const { ruling, errors, fixes } = validateRuling(text, { inCombat: true });
    expect(errors).toEqual([]);
    expect(ruling!.check).toMatchObject({ type: "skill", skill: "Athletics", ability: "str", dc: 15, difficulty: "Medium" });
    expect(ruling!.time).toEqual({ cost: "bonus_action" });
    expect(fixes.length).toBeGreaterThan(0);
    // "Dexterity (Acrobatics)" in one field
    const combo = validateRuling({ ...good, check: { check: "Dexterity (Acrobatics)", dc: 15 } }).ruling!;
    expect(combo.check).toMatchObject({ ability: "dex", skill: "Acrobatics" });
    // Wisdom used with Athletics is allowed (SRD: Determining Skills) and shown as such.
    const odd = validateRuling({ ...good, check: { type: "skill", ability: "wis", skill: "athletics", dc: 15 } }).ruling!;
    expect(rulingLine(odd)).toMatch(/^Wisdom \(Athletics\) DC 15/);
  });

  it("clamps DCs, drops junk effects, and keeps failure-by-5 falling back to failure", () => {
    const { ruling, fixes } = validateRuling({ ...good, check: { type: "save", ability: "dex", skill: "Acrobatics", dc: 45 }, onFailBy5: "", effects: { always: [{ type: "teleport" }, { type: "stimulus", kind: "noise", loudness: "very loud", text: "crash" }] } });
    expect(ruling!.check).toEqual({ type: "save", ability: "dex", dc: 30, difficulty: "Nearly impossible" });
    expect(ruling!.onFailBy5).toBe("You slide back down.");
    expect(ruling!.effects.always).toEqual([{ type: "stimulus", kind: "noise", loudness: "very_loud", at: { self: true }, text: "crash" }]);
    expect(fixes.join(" ")).toMatch(/teleport/);
  });

  it("reports real errors for a repair retry: no verdict, missing DC, refusals", () => {
    expect(validateRuling("not json at all").errors[0]).toMatch(/JSON object/);
    expect(validateRuling({ summary: "x" }).errors.join(" ")).toMatch(/verdict/);
    expect(validateRuling({ ...good, check: { type: "skill", skill: "Athletics" } }).errors.join(" ")).toMatch(/dc/);
    expect(validateRuling({ ...good, verdict: "impossible", reason: "I'm sorry, that's inappropriate." }).errors.join(" ")).toMatch(/Never refuse/);
    expect(validateRuling({ ...good, verdict: "impossible", reason: "" }).errors.join(" ")).toMatch(/reason/);
  });

  it("schema is a JSON schema the local model can be constrained with", () => {
    expect(RULING_JSON_SCHEMA.properties.verdict.enum).toEqual(["feasible", "impossible", "check"]);
    expect(RULING_JSON_SCHEMA.properties.check.properties.skill.enum).toContain("Sleight of Hand");
    // Constrained decoding skips optional objects; the check must be required (ignored unless verdict is "check").
    expect(RULING_JSON_SCHEMA.required).toContain("check");
    const feasible = validateRuling(JSON.stringify({ verdict: "feasible", summary: "Open the door", reason: "Unlocked.", check: { type: "ability", ability: "str", dc: 10 }, time: { cost: "free" }, onSuccess: "It opens.", onFailure: "" }), { characterName: "Ilsa" } as any);
    expect(feasible.ruling?.verdict).toBe("feasible");
    expect(feasible.ruling?.check).toBeUndefined();
  });
});

describe("referee: outcomes", () => {
  it("meets-or-beats succeeds; 5+ under is the worse branch; nat 20 isn't automatic on checks", () => {
    expect(outcomeOf(12, 12)).toBe("success");
    expect(outcomeOf(12, 11)).toBe("failure");
    expect(outcomeOf(12, 7)).toBe("fail_by_5");
    const r = validateRuling(good).ruling!;
    expect(effectsFor(r, "success").map((e) => e.type)).toEqual(["elevation"]);
    expect(effectsFor(r, "fail_by_5").map((e) => e.type)).toEqual(["fall"]);
    expect(effectsFor(r, "failure")).toEqual([]);
    expect(dcLabel(15)).toBe("Medium");
    expect(dcLabel(12)).toBe("Easy");
  });
});

describe("referee: what needs a ruling", () => {
  it("keeps out-of-character and rules questions out of character; speech is roleplay; deeds are actions", () => {
    expect(classifyFreeform("(brb, pizza)")).toBe("ooc");
    expect(classifyFreeform("OOC: can we stop at 10?")).toBe("ooc");
    expect(classifyFreeform("How does grappling work?")).toBe("question");
    expect(classifyFreeform('"Good evening, friend."')).toBe("speech");
    expect(classifyFreeform('I say "hello" to the innkeeper')).toBe("speech");
    expect(classifyFreeform("I climb the house and pee off the roof to attract the enemies")).toBe("action");
    expect(classifyFreeform("I swing from the chandelier onto the bar")).toBe("action");
    expect(classifyFreeform("Throw the goblin at the other goblin")).toBe("action");
  });
});

describe("referee: fallback rulings (no model)", () => {
  it("roof pee distraction: an Athletics climb whose success puts you on the roof and lures enemies", () => {
    const r = fallbackRuling("I climb the house and pee off the roof to attract the enemies");
    expect(r.verdict).toBe("check");
    expect(r.check).toMatchObject({ skill: "Athletics", dc: 15 });
    const types = r.effects.success.map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(["elevation", "stimulus"]));
    expect(r.effects.failBy5[0]).toMatchObject({ type: "fall" });
    expect(r.source).toBe("fallback");
  });
  it("covers the classics without ever refusing", () => {
    expect(fallbackRuling("I swing from the chandelier").check?.skill).toBe("Acrobatics");
    expect(fallbackRuling("I set the tavern on fire").verdict).toBe("feasible");
    expect(fallbackRuling("I set the tavern on fire").effects.always.some((e) => e.type === "ignite")).toBe(true);
    const stink = fallbackRuling("I cast prestidigitation to make the room stink", { spellDc: 13 });
    expect(stink.effects.always.find((e) => e.type === "stimulus")).toMatchObject({ kind: "smell", trickDc: 13 });
    expect(fallbackRuling("I bribe the guard with a pie")).toMatchObject({ mode: "advantage", check: { skill: "Persuasion" } });
    expect(fallbackRuling("I throw the goblin at the other goblin").check?.skill).toBe("Athletics");
    expect(fallbackRuling("I sneak past", { watcherPassive: 12 }).check).toMatchObject({ skill: "Stealth", dc: 12 });
    expect(fallbackRuling("I kick the door in").effects.success[0]).toMatchObject({ type: "prop", prop: "door", state: "open" });
    expect(fallbackRuling("I climb the ladder").verdict).toBe("feasible");
    expect(fallbackRuling("I climb the wall, using the rain barrel")).toMatchObject({ mode: "advantage", modeReason: "there's a rain barrel to use" });
    const odd = fallbackRuling("I attempt to out-stare the moon", { abilities: { cha: 17, dex: 12 } });
    expect(odd.check).toMatchObject({ type: "ability", ability: "cha", dc: 15 });
    expect(fallbackRuling("I climb the wall", { inCombat: true }).time.cost).toBe("movement");
  });
  it("tolerant JSON extraction", () => {
    expect(parseJsonLoose('blah {"a": [1,2,],} tail')).toEqual({ a: [1, 2] });
    expect(parseJsonLoose('{"a":"}"}')).toEqual({ a: "}" });
  });
});

describe("refereeWorthy", () => {
  it("routes stunts to the referee and everyday actions / plain attacks to the DM", async () => {
    const { refereeWorthy } = await import("../src/referee");
    for (const t of ["I climb onto the roof and pee on the goblins", "I swing from the chandelier", "I set the tavern on fire", "I cast Prestidigitation to make their camp stink", "I throw the goblin at the other goblin", "I bribe the guard with a pie", "I try to open the stuck door", "I kick the door in"]) expect(refereeWorthy(t), t).toBe(true);
    for (const t of ["I walk over to the bar", "I attack the goblin", "I cast fire bolt at the goblin", "(ooc) brb", "What's my AC?", 'I say "hello there"', "I open the door"]) expect(refereeWorthy(t), t).toBe(false);
  });
});

describe("validator: combined ability (skill) strings", () => {
  it("accepts 'Dexterity (Acrobatics)' in the skill field", async () => {
    const { validateRuling, fallbackRuling } = await import("../src/referee");
    const r: any = JSON.parse(JSON.stringify(fallbackRuling("I leap off the roof onto the goblin", {})));
    r.check.skill = "Dexterity (Acrobatics)";
    expect(validateRuling(JSON.stringify(r), {}).ruling!.check).toMatchObject({ type: "skill", ability: "dex", skill: "Acrobatics" });
  });
});

describe("refereePrompt includes campaign bible canon", () => {
  it("injects the bible and tells the referee not to contradict it", async () => {
    const { refereePrompt } = await import("../src/referee");
    const prompt = refereePrompt({
      srd: "Ability Checks.",
      bible: "Fire magic and open flames go out instantly inside the town walls.",
    });
    expect(prompt).toMatch(/CAMPAIGN BIBLE \(canon; never contradict\)/);
    expect(prompt).toMatch(/open flames go out instantly inside the town walls/);
    expect(prompt).toMatch(/Do not mark an action feasible or write an onSuccess that contradicts the bible/);
    expect(prompt).toMatch(/unless the campaign bible or scene says otherwise/);
    const bare = refereePrompt({ srd: "Ability Checks." });
    expect(bare).not.toMatch(/CAMPAIGN BIBLE/);
  });
});
