import { describe, expect, it } from "vitest";
import { attackIntent, shieldBash } from "../src/services/attack-guard";
import { mageHandCreatureRefusal } from "../src/services/spell-guards";

describe("round 4 (1): attack intents in a live fight are attack rolls", () => {
  const foes = ["Giant Rat 1", "Giant Rat 2"];
  it("'sneak up and stab' with no weapon named is an attack with the weapon in hand during a fight", () => {
    expect(attackIntent("I'm gonna sneak up on that rat and stab it real quick before it can bite me!", foes, { inFight: true })).toMatchObject({ weaponWord: null, targetWord: expect.stringMatching(/rat/i) });
    // Outside a fight with no weapon word it stays with the referee (no fight from a vague line).
    expect(attackIntent("I'm gonna sneak up on that rat and stab it", [], { inFight: false })).toBeNull();
  });
  it("a shield swing or shield bash at a creature is an improvised-weapon attack", () => {
    expect(attackIntent("I'm tired of these pests! I swing my shield at those shadows and smash them into a pulp!", foes, { inFight: true })).toMatchObject({ weaponWord: "shield" });
    expect(attackIntent("I bash Giant Rat 2 with my shield", foes, { inFight: true })).toMatchObject({ weaponWord: "shield", targetWord: "Giant Rat 2" });
    const w = shieldBash({ abilities: { str: 16 } });
    expect(w).toMatchObject({ ability: "str", proficient: false, attackBonus: 3, damage: "1d4+3", damageType: "bludgeoning" });
  });
  it("replay run-E lines: 'poke it with my dagger' and a shield swing at 'the second rat's head … into the wall' are attacks in a fight", () => {
    expect(attackIntent("I'm gonna try to sneak up on that second rat and poke it with my dagger!", foes, { inFight: true })).toMatchObject({ weaponWord: "dagger" });
    expect(attackIntent("I poke the slime with my staff", [], { inFight: false })).toBeNull();
    expect(attackIntent("I let out a huge battle cry and swing my shield at the second rat's head to knock it back! I'm going to try to bash that thing into the wall!", foes, { inFight: true })).toMatchObject({ weaponWord: "shield" });
    expect(attackIntent("I smash the barrel near the rats with my mace", foes, { inFight: true })).toBeNull();
    expect(attackIntent("I'll sneak over and try to stab that second rat with my dagger while it's distracted by Bram! Can I also grab that shimmering stuff on the floor while I'm there?", foes, { inFight: true })).toMatchObject({ weaponWord: "dagger" });
  });
  it("objects, shoves, healing and 'hit points' are not attacks", () => {
    expect(attackIntent("I smash my shield into the floorboards to pin down whatever is under there", foes, { inFight: true })).toBeNull();
    expect(attackIntent("I shove the rats away with my shield", foes, { inFight: true })).toBeNull();
    expect(attackIntent("How many hit points does Bram have? I want to heal him", foes, { inFight: true })).toBeNull();
    expect(attackIntent("I raise my shield and duck behind the grain sacks", foes, { inFight: true })).toBeNull();
    expect(attackIntent("I try to duck behind the cart as it swings", foes, { inFight: true })).toBeNull();
  });
});

describe("round 4 (2): Mage Hand can't grab or attack a creature", () => {
  it("grabbing, throwing or hitting a creature with the hand is explained, not rolled", () => {
    for (const a of [
      "Oh no, my hands are shaking! I'll try to use my Mage Hand to grab those rats by their tails and throw them into the oily water!",
      "I use mage hand to slap the rat",
      "Mage Hand, lift Giant Rat 1 off Bram",
      "I make my mage hand choke the goblin",
    ]) {
      const why = mageHandCreatureRefusal(a, { casterName: "Pip Fizzlewick", foeNames: ["Giant Rat 1"] });
      expect(why, a).toMatch(/can't attack/);
      expect(why).toMatch(/10 pounds/);
      expect(why).toMatch(/Pip Fizzlewick could attack instead/);
    }
  });
  it("objects (even near a rat) stay plain uses", () => {
    for (const a of ["I use mage hand to grab the key from the rat's nest", "Mage hand pulls the lever", "I use my Mage Hand to grab that coin and key so Nix doesn't have to reach into the muck", "mage hand drags a sack in front of the rats"]) {
      expect(mageHandCreatureRefusal(a, { casterName: "Pip", foeNames: ["Giant Rat 1"] }), a).toBeNull();
    }
  });
});

import { fixVocative } from "../src/ai/reply-guards";
describe("round 4 (3): addressee attribution (Nix vs Tamsin)", () => {
  const pcs = [{ name: "Nix Quickfingers", spells: [] }, { name: "Tamsin Brightwell", spells: ["Healing Word"] }];
  it("narrating Nix's roll result keeps 'Nix,' (the flagged replay line was this case)", () => {
    const text = "Nix, your fingers move with practiced grace as the tumblers shift and the latch yields.";
    expect(fixVocative(text, { actor: "Nix Quickfingers", pcs, playerText: "Nix Quickfingers rolls Sleight of Hand (DC 15): 22" }).fixed).toBeNull();
  });
  it("a reply to Tamsin's own line that opens on Nix (who isn't part of it) is re-addressed to Tamsin", () => {
    const r = fixVocative("Nix, you rush through the flour to Bram's side.", { actor: "Tamsin Brightwell", pcs, playerText: "Oh no, Bram! I'm going to run over and see if he's badly hurt." });
    expect(r.text).toMatch(/^Tamsin, you rush/);
  });
});

import { canonicalSpellNames } from "../src/services/spell-guards";
describe("round 4 (4): heal spells typed like slugs are still the spell", () => {
  it("'healing-word' and 'cure_wounds' read as Healing Word / Cure Wounds", () => {
    expect(canonicalSpellNames("I cast healing-word to heal Bram")).toMatch(/healing word/i);
    expect(canonicalSpellNames("cure_wounds on Nix")).toMatch(/cure wounds/i);
  });
});

import { healOptions, isHealQuestion } from "../src/services/heal-help";
describe("round 4 (5): beginner healing questions are answered, not rolled", () => {
  it("spots 'how do I heal' questions; declared casts and named spells go to the spell engine", () => {
    for (const q of ["Tamsin Brightwell: heal someone with a spell?", "Oh no, everyone is down! I'm not sure how to heal someone who is unconscious. Can I do anything?", "How can I heal Bram?"]) expect(isHealQuestion(q), q).toBe(true);
    for (const a of ["How do I use my healing-word spell to help him?", "I cast Healing Word on Bram", "I bandage my arm", "What's behind the door?"]) expect(isHealQuestion(a), a).toBe(false);
  });
  it("lists the character's own heal options with the numbers", () => {
    const t = healOptions({ name: "Tamsin Brightwell", sheet: { spellbook: { cantrips: ["sacred-flame", "spare-the-dying"], prepared: ["healing-word", "cure-wounds"] }, inventory: [{ slug: "potion-of-healing" }] }, spellMod: 2 });
    expect(t).toMatch(/Healing Word — a bonus action, range 60 ft: .* 1d4 \+ 2 hit points/);
    expect(t).toMatch(/Cure Wounds .* 1d8 \+ 2/);
    expect(t).toMatch(/Spare the Dying/);
    expect(t).toMatch(/Potion of Healing/);
    expect(t).toMatch(/DC 10 Wisdom \(Medicine\)/);
    expect(healOptions({ name: "Bram Oakhand", sheet: {} })).toMatch(/no healing spells right now/);
    // Every slot spent (replay run-E): slot spells say so instead of offering a cast that will be refused.
    const out = healOptions({ name: "Tamsin Brightwell", sheet: { spellbook: { cantrips: ["spare-the-dying"], prepared: ["healing-word"] } }, spellMod: 3, slotsLeft: 0 });
    expect(out).toMatch(/Healing Word .*no spell slots left right now/);
    expect(out).not.toMatch(/Say "I cast Healing Word/);
    expect(out).toMatch(/Spare the Dying — a cantrip/);
    expect(healOptions({ name: "T", sheet: {}, extraSpells: ["cure-wounds"] })).toMatch(/Cure Wounds/);
  });
});
