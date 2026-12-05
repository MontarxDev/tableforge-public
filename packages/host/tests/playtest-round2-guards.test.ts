import { describe, expect, it } from "vitest";
import { canonicalSpellNames, plainSpellUse, rollPlainUse } from "../src/services/spell-guards";
import { attackIntent } from "../src/services/attack-guard";
import { obscuredSightProblem, scrubObscuredSight } from "../src/services/sight-guard";
import { beatMonsters, freshPacing, parseOutline, pacingAfterReply, pacingStep } from "../src/services/pacing";
import { fixSpellAttribution, fixVocative, guardReply, isCitationOnly, rulesTip, stripEcho, stripOutOfCombatActionLimit, stripStale } from "../src/ai/reply-guards";
import { fitTools } from "../src/ai/memory/overflow";

const PARTY = [
  { name: "Bram Oakhand", spells: [] },
  { name: "Pip Fizzlewick", spells: ["Fire Bolt", "Mage Hand", "Light", "Magic Missile", "Sleep"] },
  { name: "Nix Quickfingers", spells: [] },
  { name: "Tamsin Brightwell", spells: ["Sacred Flame", "Guidance", "Healing Word", "Shield of Faith"] },
];
const names = PARTY.map((p) => p.name);

describe("plain spell uses (playtest C02/C03/C05-C07/C10/C11)", () => {
  it("Mage Hand opening an unlocked door or fetching a light key needs no check", () => {
    for (const a of ["I use mage hand to open the door", "Mage Hand, pick up the key from the floor", "I cast mage hand and pull the lever"]) {
      const p = plainSpellUse("mage-hand", a, { casterName: "Pip Fizzlewick" });
      expect(p, a).not.toBeNull();
      expect(p!.text).toMatch(/no roll needed/);
      expect(p!.text).toMatch(/10 pounds/);
    }
  });
  it("Mage Hand edge uses (locks, traps, stealing, attacking, heavy things) stay with the referee", () => {
    for (const a of ["Mage hand to pick the lock", "use mage hand to steal his pouch unnoticed", "mage hand slaps the rat", "mage hand lifts the boulder"]) {
      expect(plainSpellUse("mage-hand", a, { casterName: "Pip" }), a).toBeNull();
    }
  });
  it("Guidance is touch + concentration, a d4 on one ability check of the target's choice", () => {
    const p = plainSpellUse("guidance", "I cast guidance on Bram before he climbs", { casterName: "Tamsin Brightwell", pcNames: names })!;
    expect(p.text).toMatch(/cleric\/druid cantrip, touch, Concentration up to 1 minute/);
    expect(p.text).toMatch(/Bram Oakhand may roll a d4 and add it to one ability check of their choice/);
    expect(p.text).not.toMatch(/Wisdom/);
  });
  it("Healing Word only heals: 1d4 + modifier, rolled by the engine", () => {
    const p = plainSpellUse("healing-word", "healing word on Nix!", { casterName: "Tamsin Brightwell", spellMod: 2, pcNames: names })!;
    expect(p.roll).toEqual({ expr: "1d4+2", label: "Healing Word on Nix Quickfingers" });
    expect(p.healTarget).toBe("Nix Quickfingers");
    expect(p.text).toMatch(/only restores hit points/);
    const r = rollPlainUse(p, () => 0.99)!;
    expect(r.total).toBe(6);
    expect(r.use.text).toMatch(/regains 6 hit points \(1d4\+2: 4\)/);
  });
  it("Light asks for no save unless the object is held or worn by a hostile creature", () => {
    const p = plainSpellUse("light", "I cast light on my staff", { casterName: "Pip" })!;
    expect(p.text).toMatch(/No save/);
    expect(p.text).toMatch(/20-foot radius/);
    expect(plainSpellUse("light", "I cast light on the goblin's sword", { casterName: "Pip" })).toBeNull();
  });
  it("Sleep always rolls 5d8 and resolves lowest current HP first", () => {
    const p = plainSpellUse("sleep", "I cast sleep on the rats", { casterName: "Pip" })!;
    expect(p.roll?.expr).toBe("5d8");
    const r = rollPlainUse(p, () => 0.5)!;
    expect(r.dice).toEqual([5, 5, 5, 5, 5]);
    expect(r.use.text).toMatch(/5d8 rolled 25 \(5, 5, 5, 5, 5\) — 25 hit points/);
    expect(r.use.text).toMatch(/lowest current hit points/);
    expect(r.use.text).toMatch(/Undead and creatures immune to being charmed/);
  });
  it("'my magic hand' is Mage Hand to the spell gate (C04)", () => {
    expect(canonicalSpellNames("I use my magic hand to grab the key")).toMatch(/Mage Hand/);
    expect(canonicalSpellNames("I cast Mage Hand")).toBe("I cast Mage Hand");
  });
});

describe("attacks are attack rolls (C14)", () => {
  it("spots a weapon attack on a creature", () => {
    expect(attackIntent("I swing my sword at the shadows")).toMatchObject({ weaponWord: "sword", targetWord: "shadows" });
    expect(attackIntent("I attack Giant Rat 1 with my longsword", ["Giant Rat 1"])).toMatchObject({ targetWord: "Giant Rat 1" });
    expect(attackIntent("I shoot my bow at the rat")).toMatchObject({ weaponWord: "bow" });
    expect(attackIntent("I spin around and give that thing a huge haymaker to the face")).toMatchObject({ weaponWord: "unarmed", targetWord: "thing" });
  });
  it("ignores objects, talk and spells", () => {
    expect(attackIntent("I hit the door with my sword")).toBeNull();
    expect(attackIntent("I smash the barrel with my mace")).toBeNull();
    expect(attackIntent("I ask the kobold about the rats")).toBeNull();
    expect(attackIntent("I cast fire bolt")).toBeNull();
  });
});

describe("heavily obscured = effectively blinded (C08)", () => {
  const perception = { check: { type: "skill", ability: "wis", skill: "Perception", dc: 15, difficulty: "Medium" } } as any;
  it("refuses a sight check into pitch-black darkness", () => {
    expect(obscuredSightProblem("I peer into the pitch-black cellar to spot anything", perception)).toMatch(/effectively blinded/);
    expect(obscuredSightProblem("I listen at the pitch-black cellar", perception)).toBeNull();
    expect(obscuredSightProblem("I hold up my lantern and look into the pitch-black cellar", perception)).toBeNull();
  });
  it("rewrites narration offering a Perception check through it", () => {
    expect(scrubObscuredSight("The cellar is heavily obscured, so make a Perception check to see what's inside.")).toMatch(/blocks sight entirely/);
  });
});

const OUTLINE = `# One-shot
1. Hook (1-3 turns): The miller of Brindle Ford asks the party to find out why the old water mill's lantern went dark.
2. Exploration (3-8 turns): The mill has a creaky ground floor, a ladder to the loft, and a trapdoor to the wet cellar.
3. Roleplay (2-6 turns): In the loft hides Fennick, a nervous kobold. He warns of "the hungry rats" below.
4. Encounter (8-15 turns): The cellar holds 2 giant rats (SRD stats) gnawing the grain.
5. Wrap-up (1-3 turns): The miller pays the reward.`;
const MONSTERS = [{ slug: "giant-rat", name: "Giant Rat" }, { slug: "kobold", name: "Kobold" }, { slug: "rat", name: "Rat" }];

describe("outline pacing (a)", () => {
  const beats = parseOutline(OUTLINE, MONSTERS);
  it("parses beats, turn budgets, NPCs and the encounter's monsters", () => {
    expect(beats.map((b) => [b.n, b.title, b.min, b.max])).toEqual([[1, "Hook", 1, 3], [2, "Exploration", 3, 8], [3, "Roleplay", 2, 6], [4, "Encounter", 8, 15], [5, "Wrap-up", 1, 3]]);
    expect(beats[2].npcs).toContain("Fennick");
    expect(beats[2].monsters).toEqual([]); // a quoted rumour is not a fight
    expect(beats[3].monsters).toEqual([{ monster: "giant-rat", name: "Giant Rat", count: 2 }]);
    expect(beatMonsters("a pair of giant rats and three kobolds", MONSTERS)).toEqual([{ monster: "giant-rat", name: "Giant Rat", count: 2 }, { monster: "kobold", name: "Kobold", count: 3 }]);
  });
  it("nudges an overlong beat, then moves the outline on", () => {
    let s = freshPacing();
    const cues: (string | null)[] = [];
    for (let i = 0; i < 6; i++) {
      const st = pacingStep(beats, s, { playerText: "I look around", inCombat: false });
      s = st.state;
      cues.push(st.cue);
    }
    expect(cues.slice(0, 3)).toEqual([null, null, null]);
    expect(cues[3]).toMatch(/past its planned 1-3 turns/);
    // GRACE_TURNS = 1 (round 7): one nudge, then the engine moves the outline on the next turn.
    expect(cues[4]).toMatch(/move the story to beat 2 "Exploration" NOW/);
    expect(s.beat).toBe(1);
  });
  it("jumps ahead when the story reaches a later beat's NPC, and starts a stalled encounter on the engine", () => {
    let s = pacingAfterReply(beats, freshPacing(), "A kobold named Fennick peeks down from the loft.", false);
    expect(s.beat).toBe(2);
    s = pacingAfterReply(beats, s, "Below, two giant rats gnaw the grain sacks.", false);
    expect(s.beat).toBe(3);
    let fight = null;
    for (let i = 0; i < 5 && !fight; i++) {
      const st = pacingStep(beats, s, { playerText: "we talk about it", inCombat: false });
      s = st.state;
      fight = st.startFight;
    }
    expect(fight).toEqual([{ monster: "giant-rat", name: "Giant Rat", count: 2 }]);
    // Fought: once the fight ends, the outline moves to the wrap-up.
    s = pacingStep(beats, s, { playerText: "I attack", inCombat: true }).state;
    const after = pacingStep(beats, s, { playerText: "we catch our breath", inCombat: false });
    expect(after.state.beat).toBe(4);
    expect(after.cue).toMatch(/Wrap-up/);
  });
});

describe("reply guards (b)(c)(d), C13", () => {
  it("a citation-only reply is not a reply", () => {
    expect(isCitationOnly("[SRD 5.1, “Making an Attack › Melee Attacks › Grappling”]")).toBe(true);
    expect(isCitationOnly('"Just a quick grab."\n\n[SRD 5.1, “Grappling”]')).toBe(true);
    expect(isCitationOnly("The rat squeals as you grab it. [SRD 5.1, “Grappling”]")).toBe(false);
  });
  it("removes the player's own line pasted into the narration", () => {
    const line = "I'm gonna grab my dagger and see if I can sneak up on that shadow thing while it's confused.";
    const out = stripEcho(`: ${line}\n\nYour fingers close on the cold hilt as the shadow twists away.`, [line]);
    expect(out.text).toBe("Your fingers close on the cold hilt as the shadow twists away.");
  });
  it("drops sentences repeated word for word from recent replies", () => {
    const prev = "The lantern above the mill door swings in the wind, creaking on its rusted hook. What do you do?";
    const out = stripStale("The lantern above the mill door swings in the wind, creaking on its rusted hook. Fennick squeaks in alarm.", [prev]);
    expect(out.text).toBe("Fennick squeaks in alarm.");
  });
  it("addresses the acting character, not another PC", () => {
    const r = fixVocative("Nix, your spectral hand drifts toward the key.", { actor: "Pip Fizzlewick", pcs: PARTY, playerText: "I use mage hand on the key" });
    expect(r.text).toBe("Pip, your spectral hand drifts toward the key.");
    expect(fixVocative("Nix, catch!", { actor: "Pip Fizzlewick", pcs: PARTY, playerText: "I throw the key to Nix" }).fixed).toBeNull();
  });
  it("credits a spell to the PC who has it", () => {
    const r = fixSpellAttribution("Bram casts Healing Word and Nix's wounds close.", { actor: "Tamsin Brightwell", pcs: PARTY });
    expect(r.text).toBe("Tamsin casts Healing Word and Nix's wounds close.");
  });
  it("the one-action limit is a combat rule", () => {
    const t = "You open the trapdoor. Remember, you can only take one action per turn. The cellar smells of wet grain.";
    expect(stripOutOfCombatActionLimit(t, false).text).toBe("You open the trapdoor. The cellar smells of wet grain.");
    expect(stripOutOfCombatActionLimit(t, true).text).toBe(t);
  });
  it("answers a skipped beginner rules question with a short tip", () => {
    expect(rulesTip("how do cantrips work? do they use slots?", "The air hums with magic.")).toMatch(/at will/);
    expect(rulesTip("can I use my holy symbol for spells?", "You grip the symbol.")).toMatch(/spellcasting focus/);
    expect(rulesTip("I open the door", "It creaks.")).toBeNull();
    const g = guardReply("Your hand glows softly.", { actor: "Tamsin Brightwell", pcs: PARTY, playerLines: [], recentReplies: [], inCombat: false, playerText: "how long does guidance last?", spellTip: () => "Guidance is a cantrip — cast at will, no spell slot. Range: Touch. Duration: Concentration, up to 1 minute." });
    expect(g.text).toMatch(/Rules tip: Guidance is a cantrip/);
  });
});

describe("context overflow: tools before memory (e)", () => {
  it("drops the largest optional tool schemas first, never the essential ones", () => {
    const big = (name: string, n: number) => ({ type: "function", function: { name, description: "x".repeat(n), parameters: { type: "object", properties: {} } } });
    const tools = [big("request_check", 400), big("set_scene", 4000), big("start_encounter", 400), big("introduce_npc", 2000), big("add_quest", 300)];
    const messages = [{ role: "system", content: "y".repeat(2000) }, { role: "user", content: "hi" }] as any;
    const out = fitTools(messages, tools, 1600);
    expect(out.dropped[0]).toBe("set_scene");
    expect(out.tools.map((t) => t.function.name)).toEqual(expect.arrayContaining(["request_check", "start_encounter"]));
    expect(fitTools(messages, tools, 1e6).dropped).toEqual([]);
  });
});
