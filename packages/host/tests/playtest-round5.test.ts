import { describe, expect, it } from "vitest";
import { fullHpWaste } from "../src/services/heal-help";
import { plainSpellUse } from "../src/services/spell-guards";
import { fixRosterFoes, guardReply, stripUnresolvedOutcome, trimCutOff } from "../src/ai/reply-guards";

const party = [
  { name: "Bram Oakhand", sheet: { currentHp: 12, maxHp: 12 } },
  { name: "Pip Fizzlewick", sheet: { currentHp: 5, maxHp: 8 } },
  { name: "Tamsin Brightwell", sheet: { currentHp: 10, maxHp: 10 } },
];

describe("round 5 (1): a heal on a full-HP target isn't cast unless the caster insists", () => {
  it("warns, keeps the slot and points at the hurt ally", () => {
    const why = fullHpWaste(party, "Bram Oakhand", "Healing Word", "I cast Healing Word on Bram", true);
    expect(why).toMatch(/already at full hit points \(12\/12\)/);
    expect(why).toMatch(/Pip Fizzlewick \(5\/8 HP\) is hurt — heal them instead/);
    expect(why).toMatch(/slot is kept/);
  });
  it("in a fight with nobody hurt, suggests attacking/Dodge/Help", () => {
    const p = party.map((x) => ({ ...x, sheet: { currentHp: x.sheet.maxHp, maxHp: x.sheet.maxHp } }));
    expect(fullHpWaste(p, "Tamsin Brightwell", "Healing Word", "Healing Word on myself", true)).toMatch(/attack .*Dodge, or Help/);
  });
  it("hurt targets, unknown targets and 'cast it anyway' go ahead", () => {
    expect(fullHpWaste(party, "Pip Fizzlewick", "Healing Word", "Healing Word on Pip", true)).toBeNull();
    expect(fullHpWaste(party, "Nobody", "Healing Word", "x", true)).toBeNull();
    expect(fullHpWaste(party, "Bram Oakhand", "Healing Word", "I cast Healing Word on Bram anyway", true)).toBeNull();
  });
});

describe("round 5 (2): Mage Hand reaching into a chute for something unseen needs no roll", () => {
  it("the run-E line is a plain use", () => {
    const p = plainSpellUse("mage-hand", "Can I use my Mage Hand to reach down into the chute and try to pull up whatever made that clicking sound?", { casterName: "Pip Fizzlewick" });
    expect(p?.text).toMatch(/no roll needed, nothing is resisting/);
    expect(p?.text).toMatch(/10 pounds/);
    expect(plainSpellUse("mage-hand", "mage hand fishes around inside the barrel for the key", { casterName: "Pip" })?.text).toMatch(/reaches in/);
  });
  it("something resisting or a creature keeps it with the referee", () => {
    expect(plainSpellUse("mage-hand", "mage hand reaches into the locked chest", { casterName: "Pip" })).toBeNull();
    expect(plainSpellUse("mage-hand", "mage hand reaches into the hole to grab the rat", { casterName: "Pip" })).toBeNull();
    expect(plainSpellUse("mage-hand", "mage hand reaches into his pouch to steal the coin unnoticed", { casterName: "Pip" })).toBeNull();
  });
});

describe("round 5 (3): narration only names foes in the live encounter", () => {
  const base = { roster: ["Giant Rat 1", "Giant Rat 2"], inCombat: true, playerText: "Oh no, Bram! I'm going to run over and see if it's badly hurt." };
  it("rewrites an out-of-roster foe ('goblin' in a rat fight), keeping case and number", () => {
    const r = fixRosterFoes("You find the goblin pinned beneath Bram's weight. Goblins skitter in the dark.", base);
    expect(r.text).toBe("You find the giant rat pinned beneath Bram's weight. Giant rats skitter in the dark.");
    expect(r.fixed.length).toBe(2);
  });
  it("leaves roster foes, out-of-combat talk, and words the player said", () => {
    expect(fixRosterFoes("The rats hiss; Giant Rat 2 lunges.", base).fixed).toEqual([]);
    expect(fixRosterFoes("A goblin waves from the road.", { ...base, inCombat: false }).fixed).toEqual([]);
    expect(fixRosterFoes("There's no goblin here — only the rats.", { ...base, playerText: "Is that a goblin?" }).fixed).toEqual([]);
  });
  it("mixed rosters say 'creature'; guardReply records the fix", () => {
    expect(fixRosterFoes("The orc snarls.", { ...base, roster: ["Giant Rat 1", "Kobold A"] }).text).toBe("The creature snarls.");
    const g = guardReply("Tamsin, you find the goblin pinned beneath Bram's weight.", { actor: "Tamsin Brightwell", pcs: [{ name: "Tamsin Brightwell", spells: [] }], playerLines: [], recentReplies: [], ...base });
    expect(g.text).toMatch(/giant rat pinned/);
    expect(g.fixes.some((f) => f.startsWith("roster:"))).toBe(true);
  });
});

import { stripPhantomArrivals, stripPhantomLoot, stripRewriteMenu } from "../src/ai/reply-guards";

describe("round 6: narration only hands out what the game state has", () => {
  it("drops new foes narrated into a running fight, keeps the existing ones moving", () => {
    const r = stripPhantomArrivals("Giant Rat 1 bites at Bram. Two more rats skitter out of the drain! Pip, you're up.", { inCombat: true, playerText: "" });
    expect(r.text).toBe("Giant Rat 1 bites at Bram. Pip, you're up.");
    expect(stripPhantomArrivals("The rat lunges again, more desperate now, and rushes at Pip.", { inCombat: true, playerText: "" }).removed).toEqual([]);
    expect(stripPhantomArrivals("Two more rats skitter out of the drain.", { inCombat: false, playerText: "" }).removed).toEqual([]);
    expect(stripPhantomArrivals("If you linger, more rats might pour out of the drain.", { inCombat: true, playerText: "" }).removed).toEqual([]);
  });
  it("drops coins / magic items given in narration without award_loot; keeps them when it was called", () => {
    const t = "You pry open the crate. Inside you find 15 gold pieces and a potion of healing. The cellar is quiet.";
    expect(stripPhantomLoot(t, { toolsCalled: ["request_check"] }).text).toBe("You pry open the crate. The cellar is quiet.");
    expect(stripPhantomLoot(t, { toolsCalled: ["award_loot"] }).removed).toEqual([]);
    expect(stripPhantomLoot(t, {}).removed).toEqual([]);
    expect(stripPhantomLoot("You might find a few gold coins if you search the nest.", { toolsCalled: [] }).removed).toEqual([]);
    expect(stripPhantomLoot("You find a rusty key under the barrel.", { toolsCalled: [] }).removed).toEqual([]);
  });
  it("a menu of rewrites becomes the first narration", () => {
    const menu = 'Depending on the tone of your story, here are a few ways to rewrite that sentence:\n\n**Atmospheric & Descriptive**\n> "The party stepped into the cellar, where the air hung heavy with the scent of mildew."\n\n**Short & Punchy**\n> "Damp air greets you."';
    const r = stripRewriteMenu(menu);
    expect(r.fixed).toBe(true);
    expect(r.text).toBe("The party stepped into the cellar, where the air hung heavy with the scent of mildew.");
    expect(stripRewriteMenu("You step into the cellar. Here are a few ways out: a ladder and a chute.").fixed).toBe(false);
  });
});

import { isInfoQuestion } from "../src/ai/loop";
import { buildSystemPrompt, functionExamplesFor, FUNCTION_EXAMPLES } from "../src/ai/prompts";

describe("round 7 (latency): smaller prompts for turns that don't need every function", () => {
  it("spots plain rules / lore questions, not asks to act", () => {
    for (const q of ["How does Mage Hand work? Can it carry stuff?", "What does Sacred Flame do?", "Is a giant rat dangerous?", "Who is Odda?"]) expect(isInfoQuestion(q), q).toBe(true);
    for (const q of ["Can I climb the ladder?", "What happens if I jump down the chute?", "Do I see any footprints?", "I attack the rat!", "What do we do now? I search the room?", "Hello Odda!"]) expect(isInfoQuestion(q), q).toBe(false);
  });
  it("examples and guidance follow the functions offered", () => {
    const ex = functionExamplesFor(["lookup_rule", "recall"]);
    expect(ex).toMatch(/lookup_rule \{"query":"grappling"\}/);
    expect(ex).not.toMatch(/start_encounter|open_shop|award_loot/);
    expect(ex.length).toBeLessThan(FUNCTION_EXAMPLES.length / 2);
    const base = { dmMode: "ai_outline" as any, outlineMarkdown: "", bibleMarkdown: "", sceneSummary: "", catalogId: "dnd.srd51.ccby.v1" };
    const full = buildSystemPrompt(base);
    const slim = buildSystemPrompt({ ...base, offered: ["lookup_rule", "lookup_spell", "recall"] });
    expect(full).toMatch(/Scene art:/);
    expect(slim).not.toMatch(/Scene art:|NPCs & journal:|Mechanics live in host code/);
    expect(slim.length).toBeLessThan(full.length - 4000);
    // Every function offered keeps today's full prompt.
    expect(buildSystemPrompt({ ...base, offered: ["request_check", "cast_spell", "apply_condition", "set_scene", "introduce_npc", "rule_spell_use", "record_deed", "start_encounter", "roll_dice", "set_scene_mood", "lookup_rule", "open_shop", "journal_update", "apply_damage", "update_character_hp", "take_rest", "dm_override", "award_loot", "rule_of_cool"] })).toBe(full);
  });
});

describe("round 8: unresolved attack outcomes and capped replies", () => {
  const ctx = { unresolvedAttack: { fallback: "Roll the attack on your card — the dice decide how it lands." }, toolsCalled: [] as string[] };
  it("drops hit / miss / damage / kill sentences, keeps the rest", () => {
    const t = "Bram, your blade whistles past, narrowly missing the rat. The other rat hisses and circles toward Pip. Your longsword bites deep and the rat squeals in pain.";
    const out = stripUnresolvedOutcome(t, ctx);
    expect(out.removed.length).toBe(2);
    expect(out.text).toMatch(/circles toward Pip/);
    expect(out.text).not.toMatch(/missing|bites deep/);
    expect(out.text).toMatch(/Roll the attack on your card/); // one sentence left → the fallback line joins it
  });
  it("keeps questions, hypotheticals and roll instructions; off without the flag or after a resolving function", () => {
    const t = "Will your blade find its mark? If it hits, the rat goes down. Roll to hit on your card. The rats hiss.";
    expect(stripUnresolvedOutcome(t, ctx).removed).toEqual([]);
    const hit = "Your sword hits the rat hard. The rats hiss and scatter.";
    expect(stripUnresolvedOutcome(hit, { toolsCalled: [] }).removed).toEqual([]);
    expect(stripUnresolvedOutcome(hit, { ...ctx, toolsCalled: ["apply_damage"] }).removed).toEqual([]);
    expect(guardReply(hit, { actor: null, pcs: [], playerLines: [], recentReplies: [], inCombat: true, playerText: "", ...ctx }).fixes).toContain("unresolved_outcome:1");
  });
  it("a reply cut off by the output cap ends at its last full sentence", () => {
    expect(trimCutOff("The rat hisses and backs into the shadows. Bram raises his sword and the")).toBe("The rat hisses and backs into the shadows.");
    expect(trimCutOff("Done. “What now?”")).toBe("Done. “What now?”");
    expect(trimCutOff("Too short to trim and")).toBe("Too short to trim and");
  });
});

describe("round 8: Gemma 4 thinking-channel markers never reach the table", () => {
  it("strips 'thought <channel|>' from the reply and hides it while streaming", async () => {
    const { stripReasoning } = await import("../src/ai/ollama");
    const { NarrationStream } = await import("../src/ai/stream-filter");
    expect(stripReasoning("thought\n<channel|>The air thickens with a musk of stale grain.")).toBe("The air thickens with a musk of stale grain.");
    expect(stripReasoning("<|channel>thought\nplan the scene<channel|>Dust drifts down.")).toBe("Dust drifts down.");
    expect(stripReasoning("Plain reply.")).toBe("Plain reply.");
    const f = new NarrationStream();
    let shown = "";
    for (const d of ["thought", "\n", "<channel|>", "The air thickens with a musk of stale grain. ", "A face peeks out."]) shown = f.push(d).text;
    expect(shown).not.toMatch(/thought|channel/);
    expect(shown).toMatch(/The air thickens/);
  });
});

describe("round 9: spell outcomes follow the engine", () => {
  it("an off-turn or carded spell: 'fails to ignite' / 'the fur singes' are results and are dropped", () => {
    const t = "The fiery spark leaps from Pip's fingertips toward the rat. The spell's flicker fails to ignite the thick hide. The rat hisses and backs into the dark.";
    const out = stripUnresolvedOutcome(t, { unresolvedAttack: { fallback: "Hold that spell until your turn comes around." }, toolsCalled: [] });
    expect(out.removed).toEqual(["The spell's flicker fails to ignite the thick hide."]);
  });
  it("bench round 9 wordings: 'remain untouched by your magic', 'swallow the light before it can strike'", () => {
    const ctx = { unresolvedAttack: { fallback: "Hold that spell until your turn comes around." }, toolsCalled: [] };
    expect(stripUnresolvedOutcome("The shadowy creatures remain untouched by your magic, their eyes glowing. Nix, a glint catches your eye.", ctx).removed).toHaveLength(1);
    expect(stripUnresolvedOutcome("Holy light coils around your fingers, but the shadows swallow the light before it can strike the rat. The rats scatter into the gloom.", ctx).removed).toHaveLength(1);
  });
  it("a save spell that hurt but didn't drop the foe: harm stays, a narrated kill goes", () => {
    const t = "Holy radiance washes over the rat and its fur singes. The rat collapses into a twitching heap. Tamsin, the second rat is still coming.";
    const out = stripUnresolvedOutcome(t, { unresolvedAttack: { fallback: "The rat reels but stays up.", keepHarm: true }, toolsCalled: [] });
    expect(out.removed).toEqual(["The rat collapses into a twitching heap."]);
    expect(out.text).toMatch(/fur singes/);
  });
});
