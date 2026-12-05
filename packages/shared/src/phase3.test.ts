import { describe, it, expect } from "vitest";
import { rollMathFor, rollMathLine, parseCheckSpec, pcCheckFromRoll, conditionRollEffects, combineModes } from "./checks";
import { scrubPcPuppeting } from "./agency";
import { computeSpotlight } from "./spotlight";
import { scaleEncounter, partyBudget, rateXp, toDifficulty, budgetPerCharacter } from "./encounter";
import { fxFromCombatDiff, attackFx, barkFor, barkTraits } from "./combat-fx";

const rhea = { abilities: { str: 8, dex: 14, con: 12, int: 16, wis: 12, cha: 10 }, level: 1, skills: ["Arcana", "Perception"], savingThrows: ["int", "wis"], conditions: [] as string[] };

describe("player-rolled checks (3.1)", () => {
  it("builds sheet math: ability + proficiency", () => {
    const m = rollMathFor(rhea, { type: "skill", ability: "wis", skill: "Perception" });
    expect(m.bonus).toBe(3);
    expect(m.parts).toEqual([{ label: "WIS", value: 1 }, { label: "Proficiency", value: 2 }]);
    expect(rollMathLine(m)).toBe("WIS +1 · Proficiency +2 = +3");
    expect(m.mode).toBe("normal");
  });
  it("no proficiency → just the ability", () => {
    const m = rollMathFor(rhea, { type: "skill", ability: "str", skill: "Athletics" });
    expect(m.bonus).toBe(-1);
    expect(m.proficient).toBe(false);
  });
  it("expertise doubles proficiency", () => {
    const m = rollMathFor({ ...rhea, expertise: ["Perception"] }, { type: "skill", ability: "wis", skill: "Perception" });
    expect(m.bonus).toBe(5);
    expect(m.parts[1].label).toBe("Expertise");
  });
  it("saves use the sheet's / class's proficiencies", () => {
    expect(rollMathFor(rhea, { type: "save", ability: "int" }).bonus).toBe(5);
    expect(rollMathFor({ ...rhea, savingThrows: [] }, { type: "save", ability: "dex" }, { classSaves: ["dex", "int"] }).bonus).toBe(4);
  });
  it("poisoned → disadvantage on checks; DM advantage cancels it", () => {
    const p = { ...rhea, conditions: ["poisoned"] };
    const m = rollMathFor(p, { type: "skill", ability: "wis", skill: "Perception" });
    expect(m.mode).toBe("disadvantage");
    expect(m.modeReasons.join(" ")).toMatch(/Poisoned/);
    const both = rollMathFor(p, { type: "skill", ability: "wis", skill: "Perception" }, { mode: "advantage", modeReason: "help from Tomas" });
    expect(both.mode).toBe("normal");
    expect(both.modeReasons.join(" ")).toMatch(/cancel/);
  });
  it("2024 exhaustion is −2 per level; 2014 exhaustion is disadvantage", () => {
    const e = { ...rhea, conditions: ["exhaustion-2"] };
    const m24 = rollMathFor(e, { type: "ability", ability: "int" });
    expect(m24.bonus).toBe(3 - 4);
    const m14 = rollMathFor(e, { type: "ability", ability: "int" }, { edition: "2014" });
    expect(m14.bonus).toBe(3);
    expect(m14.mode).toBe("disadvantage");
  });
  it("paralyzed auto-fails Dex saves; restrained disadvantages them", () => {
    expect(rollMathFor({ ...rhea, conditions: ["paralyzed"] }, { type: "save", ability: "dex" }).autoFail).toMatch(/Paralyzed/);
    expect(rollMathFor({ ...rhea, conditions: ["restrained"] }, { type: "save", ability: "dex" }).mode).toBe("disadvantage");
    expect(conditionRollEffects({ conditions: ["invisible", "prone"] }, "attack", null).adv.length).toBe(1);
    expect(combineModes("normal", 1, 0)).toBe("advantage");
  });
  it("parses loose check names", () => {
    expect(parseCheckSpec({ check: "Perception" })).toEqual({ type: "skill", ability: "wis", skill: "Perception" });
    expect(parseCheckSpec({ check: "Dex save" })).toEqual({ type: "save", ability: "dex" });
    expect(parseCheckSpec({ check: "Strength (Athletics) check" })).toEqual({ type: "skill", ability: "str", skill: "Athletics" });
    expect(parseCheckSpec({ check: "Intelligence check" })).toEqual({ type: "ability", ability: "int" });
    expect(parseCheckSpec({ check: "sleight of hand" })?.skill).toBe("Sleight of Hand");
    expect(parseCheckSpec({ check: "a roll" })).toBeNull();
  });
  it("spots roll_dice calls that are really PC checks (B19)", () => {
    const pcs = [{ id: "r", name: "Rhea Ashgrove" }, { id: "t", name: "Tomas" }];
    expect(pcCheckFromRoll({ expr: "1d20+2", reason: "Rhea Perception check DC 13" }, pcs, "t")).toEqual({ characterId: "r", check: { type: "skill", ability: "wis", skill: "Perception" }, dc: 13 });
    expect(pcCheckFromRoll({ expr: "1d20+3", reason: "Athletics to climb the wall" }, pcs, "t")?.characterId).toBe("t");
    expect(pcCheckFromRoll({ expr: "1d20+4", reason: "goblin Stealth check" }, pcs, "t")).toBeNull();
    expect(pcCheckFromRoll({ expr: "1d20+5", reason: "Tomas attack roll" }, pcs, "t")).toBeNull();
    expect(pcCheckFromRoll({ expr: "2d6+3", reason: "Athletics" }, pcs, "t")).toBeNull();
  });
});

describe("agency guard (3.2)", () => {
  const pcs = ["Rhea Ashgrove", "Tomas"];
  it("strips dialogue put in a PC's mouth and keeps the world", () => {
    const r = scrubPcPuppeting('The goblin snarls from the briars. Rhea grins and says, "Let\'s move toward the cave." Wind rattles the branches.', pcs, { acting: "Tomas", playerText: "I look around." });
    expect(r.text).toBe("The goblin snarls from the briars. Wind rattles the branches.");
    expect(r.removed[0]).toMatchObject({ who: "Rhea Ashgrove", why: "voice" });
  });
  it("removes npc tags that voice a PC", () => {
    const r = scrubPcPuppeting('Marta nods. <npc name="Tomas" traits="dwarf">"We\'ll find him."</npc> <npc name="Marta Hobb" traits="halfling woman">"Bless you."</npc>', pcs);
    expect(r.text).not.toMatch(/find him/);
    expect(r.text).toMatch(/Bless you/);
  });
  it("keeps NPCs talking to a PC (object, not subject)", () => {
    const t = "Marta looks at Tomas and says the reward still stands.";
    expect(scrubPcPuppeting(t, pcs).text).toBe(t);
  });
  it("keeps the acting player's own declared line", () => {
    const t = 'Tomas asks Marta, "What happened to Old Wendel?" She sighs.';
    expect(scrubPcPuppeting(t, pcs, { acting: "Tomas", playerText: "I ask Marta what happened to Old Wendel" }).text).toBe(t);
    // …but not an invented quote for them.
    const inv = 'Tomas says, "I will slay every goblin in these hills for you!" She sighs.';
    expect(scrubPcPuppeting(inv, pcs, { acting: "Tomas", playerText: "I ask about Wendel" }).text).toBe("She sighs.");
  });
  it("strips decisions and dictated feelings, keeps sensations", () => {
    const r = scrubPcPuppeting("The cold bites your fingers. You decide to press on. Rhea feels terrified. You feel a surge of courage. The torch gutters.", pcs);
    expect(r.text).toBe("The cold bites your fingers. The torch gutters.");
    expect(r.removed.map((x) => x.why)).toEqual(["decision", "feeling", "feeling"]);
  });
  it("strips narrator first-person 'Let's' lines (Fast-style PC voice)", () => {
    const r = scrubPcPuppeting("Let's move toward the cave before nightfall. The path is muddy.", pcs);
    expect(r.text).toBe("The path is muddy.");
  });
  it("leaves clean narration alone (paragraphs too)", () => {
    const t = "Rain hammers the shutters.\n\nA hinge creaks behind you — press on, or listen?";
    expect(scrubPcPuppeting(t, pcs)).toEqual({ text: t, removed: [] });
  });
});

describe("spotlight (3.2)", () => {
  const party = [
    { characterId: "t", name: "Tomas", ownerUserId: "u1" },
    { characterId: "r", name: "Rhea", ownerUserId: "u2" },
    { characterId: "b", name: "Bram", ownerUserId: "u3" },
  ];
  const at = (s: number) => new Date(Date.UTC(2026, 9, 6, 20, 0, s)).toISOString();
  it("finds the quiet player and nudges toward them", () => {
    const ev = [
      { kind: "player_message", payload: { userId: "u1", text: "a" }, createdAt: at(0) },
      { kind: "assistant_message", payload: { text: "Tomas, the door opens." }, createdAt: at(10) },
      { kind: "player_message", payload: { userId: "u2", text: "b" }, createdAt: at(30) },
      { kind: "player_message", payload: { userId: "u1", text: "c" }, createdAt: at(60) },
      { kind: "roll", payload: { userId: "u1" }, createdAt: at(65) },
      { kind: "player_message", payload: { userId: "u2", text: "d" }, createdAt: at(90) },
    ];
    const r = computeSpotlight(ev, party);
    expect(r.turns).toBe(4);
    const tomas = r.entries.find((e) => e.name === "Tomas")!;
    expect(tomas.actions).toBe(3);
    expect(tomas.mentions).toBe(1);
    expect(tomas.seconds).toBe(60);
    expect(r.quietest?.name).toBe("Bram");
    expect(r.nudge).toMatch(/Bram hasn't acted yet/);
  });
  it("no nudge early or for a solo player", () => {
    expect(computeSpotlight([{ kind: "player_message", payload: { userId: "u1" }, createdAt: at(0) }], party).nudge).toBeNull();
    expect(computeSpotlight([], party.slice(0, 1)).quietest).toBeNull();
  });
});

describe("encounter scaling (3.2)", () => {
  const goblins = [{ key: "goblin-warrior", name: "Goblin Warrior", xp: 50, count: 4 }];
  it("SRD budgets", () => {
    expect(budgetPerCharacter(1, "medium")).toBe(75);
    expect(partyBudget([1, 1], "hard")).toBe(200);
    expect(partyBudget([5, 5, 5, 5], "easy")).toBe(2000);
    expect(partyBudget([1], "deadly")).toBe(150);
    expect(toDifficulty("moderate")).toBe("medium");
    expect(rateXp(200, [1, 1])).toBe("hard");
  });
  it("2 level-1 PCs don't get the 4-PC goblin pack at medium", () => {
    const r = scaleEncounter(goblins, [1, 1], "medium");
    expect(r.groups[0].count).toBe(3);
    expect(r.changed).toBe(true);
    expect(r.note).toMatch(/Goblin Warrior ×4 → ×3/);
  });
  it("keeps the boss and cuts minions first", () => {
    const r = scaleEncounter([{ key: "boss", name: "Goblin Boss", xp: 200, count: 1, boss: true }, ...goblins], [1, 1], "hard");
    expect(r.groups).toEqual([{ key: "boss", name: "Goblin Boss", xp: 200, count: 1, boss: true }]);
  });
  it("never empties a fight", () => {
    const r = scaleEncounter([{ key: "ogre", name: "Ogre", xp: 450, count: 1 }], [1], "easy");
    expect(r.groups[0].count).toBe(1);
  });
  it("grows authored 4-PC fights for a bigger party, within budget", () => {
    const r = scaleEncounter(goblins, [1, 1, 1, 1, 1, 1], "hard", { grow: true, designParty: 4 });
    expect(r.groups[0].count).toBe(6);
    const small = scaleEncounter(goblins, [1, 1], "hard", { grow: true, designParty: 4 });
    expect(small.groups[0].count).toBe(2);
  });
});

describe("combat fx (3.4)", () => {
  it("diffs damage, healing, knock-outs and deaths", () => {
    const prev = { id: "c", round: 1, combatants: [{ id: "t", name: "Tomas", hp: 12, isPc: true }, { id: "g", name: "Goblin", hp: 7 }] };
    const next = { id: "c", round: 2, combatants: [{ id: "t", name: "Tomas", hp: 0, isPc: true }, { id: "g", name: "Goblin", hp: 9 }] };
    const fx = fxFromCombatDiff(prev, next);
    expect(fx.map((f) => [f.kind, f.amount ?? null])).toEqual([["damage", 12], ["down", null], ["heal", 2], ["round", null]]);
    expect(fxFromCombatDiff(prev, { ...next, id: "other" })).toEqual([]);
  });
  it("attack pop-ups and barks", () => {
    expect(attackFx({ hit: true, crit: true }).text).toBe("CRIT!");
    expect(attackFx({ hit: false }).kind).toBe("miss");
    expect(barkFor({ name: "Goblin Warrior 2", slug: "goblin-warrior", moment: "attack", seed: 0 })).toBe("Stab 'em! Stab 'em!");
    expect(barkTraits("goblin-warrior")).toBe("hissing goblin");
    expect(barkFor({ name: "Mystery", moment: "death", seed: 1 })).toBe("*falls*");
  });
});

describe("narration guards (Phase 3 smoke fixes)", () => {
  it("drops an invented roll for a pending card, keeps the setup", async () => {
    const { scrubPendingRollOutcome } = await import("./narration-guard");
    const raw = "*Tomas taps the roll button on his phone.* **Roll result: 18 (Success)** You press your back against the wall. The voices drop to a whisper — if you fail, the floorboards will give you away.";
    const out = scrubPendingRollOutcome(raw, "Tomas");
    expect(out.text).not.toMatch(/taps|Roll result|18/);
    expect(out.text).toMatch(/if you fail, the floorboards/);
    expect(out.removed.length).toBeGreaterThanOrEqual(1);
    expect(scrubPendingRollOutcome("Rhea rolls a 17 and spots it. The rafters creak.", "Rhea").text).toBe("The rafters creak.");
    expect(scrubPendingRollOutcome("The chimney is slick with soot. One slip and it's a long fall.", "Tomas").removed).toEqual([]);
  });
  it("drops a narrated initiative order, keeps the scene", async () => {
    const { scrubInitiativeList } = await import("./narration-guard");
    const raw = "Three goblins burst from the undergrowth. **Initiative:**\n1. Goblin Warrior 2 (22) - *Current Turn*\n2. Tomas (21)\n3. Rhea (20)\nThe lead goblin snarls.";
    const out = scrubInitiativeList(raw);
    expect(out.text).toBe("Three goblins burst from the undergrowth.\nThe lead goblin snarls.");
    expect(out.removed.length).toBe(4);
    expect(scrubInitiativeList("Roll for initiative! The goblins charge.").text).toBe("Roll for initiative! The goblins charge.");
  });
  it("a round montage that invents a name or a damage number falls back to the engine beats", async () => {
    const { alignRoundNarration, claimsCleanEscape } = await import("./narration-guard");
    const beats = ["Mira's Magic Missile: 3 darts hit Bandit for 8 force damage", "Vessa's shortsword hits Bandit 2 for 5 slashing damage"];
    const ok = alignRoundNarration(beats, "Mira's darts strike the Bandit for 8 force damage, and Vessa cuts Bandit for 5 slashing damage.");
    expect(ok.ok).toBe(true);
    const bad = alignRoundNarration(beats, "Barnaby the cook throws a chair. Mira's missile deals 40 damage and the wagon explodes.");
    expect(bad.ok).toBe(false);
    expect(bad.text).toContain("8 force damage");
    expect(bad.text).not.toContain("Barnaby");
    expect(bad.text).not.toContain("40");
    expect(claimsCleanEscape("They get away into the trees. The fight is over.")).toBe(true);
    expect(claimsCleanEscape("They try to flee, but the bandits cut them off.")).toBe(false);
  });
  it("round narration keeps real prose and still rejects invented names and damage", async () => {
    const { alignRoundNarration } = await import("./narration-guard");
    const beats = ["Mira's Magic Missile: 3 darts hit Bandit for 8 force damage", "Vessa's shortsword hits Bandit 2 for 5 slashing damage"];
    const samples = [
      "mira's darts strike the bandit for 8 force damage, and vessa follows.",
      "MIRA'S missiles slam into the Bandits. Vessa's blade lands for 5 slashing damage.",
      "The Bandits reel as Mira's missiles deal eight force damage.",
      "Mira's missiles find the Bandits, and Vessa's sword follows through the dusk.",
    ];
    for (const prose of samples) {
      const out = alignRoundNarration(beats, prose);
      expect(out.ok, prose).toBe(true);
      expect(out.text).toBe(prose);
    }
    const invented = alignRoundNarration(beats, "Barnaby the cook throws a chair for 40 damage.");
    expect(invented.ok).toBe(false);
    expect(invented.text).not.toContain("Barnaby");
    const words = alignRoundNarration(beats, "Mira's missile deals forty damage to the Bandit.");
    expect(words.ok).toBe(false);
    expect(words.text).toContain("8 force damage");
  });
});
