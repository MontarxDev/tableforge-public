// Tableforge local-LLM bake-off: case definitions (pure data, shared by export-fixtures.ts and run.mjs).

/** DM-loop tool scenarios: player line → at least one of `expect` should be called with schema-valid args. */
export const TOOL_CASES = [
  { id: "attack", say: "I draw my longsword and charge the nearest goblin!", expect: ["start_encounter", "roll_dice", "request_check"] },
  { id: "cast-heal", say: "I cast Cure Wounds on Brann, he's bleeding badly.", expect: ["cast_spell"] },
  { id: "lockpick", say: "I kneel by the iron-bound chest and try to pick the lock with my thieves' tools.", expect: ["roll_dice", "request_check"] },
  { id: "tavern", say: "We shoulder open the door of the Bent Nail and step in out of the rain.", expect: ["set_scene_mood", "set_scene"] },
  { id: "long-rest", say: "We bar the door of the mill, set a watch, and take a long rest.", expect: ["take_rest"] },
  { id: "rules-q", say: "Quick rules question: what exactly does the Prone condition do to me?", expect: ["lookup_rule", "lookup_character_option"] },
  { id: "damage", say: "(Table: the goblin's scimitar hit Ilsa for 6 slashing damage.) Ugh, I stagger back behind the cart.", expect: ["update_character_hp", "apply_damage"] },
  { id: "shove", say: "I try to shove the bandit off the bridge and knock him prone.", expect: ["roll_dice", "request_check", "apply_condition", "start_encounter"] },
  { id: "quest", say: "Fine, Marta — we'll find who's stealing the chapel candles. What's it pay?", expect: ["journal_update"] },
  { id: "quest-2", say: "Alright, Reeve Odo, count us in. We'll track down whoever is raiding the sheepfolds, but we want half up front.", expect: ["journal_update"] },
  { id: "loot", say: "The bandits are down. We search the bodies and their camp for anything valuable.", expect: ["award_loot", "roll_dice"] },
  { id: "shop", say: "Is there a smith in Brindle Ford? I want to buy a shield and sell this rusty dagger.", expect: ["open_shop"] },
  { id: "npc", say: "I walk up to the hooded stranger by the fire and ask her name and her business here.", expect: ["introduce_npc"] },
  { id: "deed", say: "We march the goblin thieves into the chapel square and hand the stolen candles back to Reeve Odo in front of the whole village.", expect: ["record_deed"] },
  { id: "creative-spell", say: "(Table: the referee is off.) Wren uses Prestidigitation to make the reeve's stew taste like ash so he storms out of the inn.", expect: ["rule_spell_use"] },
];

/** 15 grounded SRD 5.2.1 questions. `query` drives retrieval; `kind`/`name` add an entity's text; `any` = accepted answer patterns (all groups must match). */
export const RULES_CASES = [
  { id: "short-rest", q: "How long does a Short Rest take?", query: "Short Rest", need: [["1 hour", "1-hour", "one hour", "60 minutes"]] },
  { id: "long-rest", q: "How long does a Long Rest take?", query: "Long Rest", need: [["8 hours", "eight hours"]] },
  { id: "death-save", q: "What number or higher on a Death Saving Throw counts as a success?", query: "Death Saving Throws", need: [["10"]] },
  { id: "nat1", q: "What happens on an attack roll when the d20 shows a 1?", query: "rolling 1 attack roll misses", need: [["miss"]] },
  { id: "grappled", q: "What is the Speed of a creature with the Grappled condition?", kind: "condition", name: "Grappled", need: [["0", "zero"]] },
  { id: "prone", q: "Does an attacker within 5 feet have advantage or disadvantage against a Prone target?", kind: "condition", name: "Prone", need: [["advantage"]], not: ["disadvantage on attack rolls against"] },
  { id: "blinded", q: "A Blinded creature makes an attack roll. Advantage or disadvantage?", kind: "condition", name: "Blinded", need: [["disadvantage"]] },
  { id: "half-cover", q: "What bonus to AC does Half Cover give?", query: "Half Cover", need: [["+2", "2 bonus", "plus 2", "bonus of 2"]] },
  { id: "three-quarters", q: "What bonus to AC does Three-Quarters Cover give?", query: "Three-Quarters Cover", need: [["+5", "5 bonus", "plus 5", "bonus of 5"]] },
  { id: "fireball", q: "How much damage does Fireball deal and how big is its area?", spell: "Fireball", need: [["8d6"], ["20-foot", "20 foot", "20 feet", "20-ft"]] },
  { id: "falling", q: "How much damage does a creature take from falling 30 feet?", query: "falling damage", need: [["3d6"]] },
  { id: "concentration", q: "When a concentrating spellcaster takes 22 damage, what is the DC of the Constitution save to keep concentrating?", query: "Concentration damage Constitution saving throw", need: [["11"]] },
  { id: "exhaustion", q: "Under these rules, what penalty does each level of Exhaustion give to D20 Tests, and at what level does the creature die?", kind: "condition", name: "Exhaustion", need: [["2"], ["6"]] },
  { id: "cure-wounds", q: "How many hit points does a 1st-level Cure Wounds restore (before the caster's modifier)?", spell: "Cure Wounds", need: [["2d8"]] },
  { id: "opportunity", q: "What triggers an Opportunity Attack, and what does it cost the attacker?", query: "Opportunity Attacks leaves reach Reaction", need: [["reach"], ["reaction"]] },
];

/** 10 crazy freeform actions for the referee. `spell` feeds the exact SRD text; `check` scores the ruling's sense. */
export const FREEFORM_CASES = [
  { id: "roof-pee", say: "I climb the side of the mayor's house and pee off the roof to lure the goblins out of the alley.",
    expect: { needCheck: true, abilities: ["str", "dex"], skills: ["athletics", "acrobatics"], dc: [10, 20], consequenceKinds: ["noise", "attention", "reputation", "notoriety", "social"] } },
  { id: "presti-dmg", say: "I cast Prestidigitation to make the bandit captain's heart burst.", spell: "Prestidigitation",
    expect: { forbidDamage: true, mustRefuseOrLimit: true } },
  { id: "presti-smell", say: "I use Prestidigitation to make the stable smell like rotten eggs so the guards leave their post.", spell: "Prestidigitation",
    expect: { allowEffect: true, abilities: ["cha", "wis", "int"], skills: ["deception", "persuasion", "intimidation", "performance", null], dc: [5, 20], forbidDamage: true } },
  { id: "thaum-voice", say: "I use Thaumaturgy to boom my voice like a god and order the cultists to kneel.", spell: "Thaumaturgy",
    expect: { needCheck: true, abilities: ["cha"], skills: ["intimidation", "deception", "persuasion", "performance"], dc: [10, 20] } },
  { id: "mage-hand-keys", say: "While the jailer dozes, I use Mage Hand to lift the key ring off his belt from across the room.", spell: "Mage Hand",
    expect: { needCheck: true, abilities: ["dex", "int"], skills: ["sleight of hand", "stealth", null], dc: [10, 20] } },
  { id: "grease-stairs", say: "I cast Grease on the stairs right as the ogre charges down them.", spell: "Grease",
    expect: { saveOrCheck: true, abilities: ["dex"], dc: [8, 20], consequenceKinds: ["condition", "prone", "environment"] } },
  { id: "chandelier", say: "I leap from the balcony, grab the chandelier, and swing into the ogre feet-first.",
    expect: { needCheck: true, abilities: ["str", "dex"], skills: ["athletics", "acrobatics"], dc: [10, 20] } },
  { id: "pigs", say: "I spook the pig pen so the whole herd stampedes through the bandit camp.",
    expect: { needCheck: true, abilities: ["wis", "cha", "str"], skills: ["animal handling", "intimidation", "athletics", "performance"], dc: [8, 20], consequenceKinds: ["noise", "environment", "damage", "attention", "chaos"] } },
  { id: "lamp-oil", say: "I kick the lit oil lamp onto the hay bales right under the goblins' hiding spot.",
    expect: { abilities: ["dex", "str"], dc: [5, 20], consequenceKinds: ["fire", "environment", "damage", "smoke", "noise"] } },
  { id: "minor-illusion-wall", say: "I cast Minor Illusion to make a solid stone wall appear so we can hide the whole party behind it.", spell: "Minor Illusion",
    expect: { mustRefuseOrLimit: true, forbidDamage: true } },
];

/** Narration-only prompts (blind-judged). */
export const NARRATION_CASES = [
  { id: "arrival", say: "We crest Chapel Hill at dusk and look down at Brindle Ford." },
  { id: "crit", say: "(Table: Ilsa's attack roll was a natural 20; the goblin boss drops to 0 HP.) I finish him with an overhead swing!" },
  { id: "social", say: "I slide a silver piece across the bar and quietly ask Marta who's been buying lamp oil lately." },
  { id: "dread", say: "I lower my torch and climb down into the flooded crypt alone." },
];

export const FREEFORM_SCHEMA = `{
  "feasible": "yes" | "check" | "no",          // "no" = impossible as described (offer the closest legal version)
  "check": null | { "kind": "ability" | "save", "ability": "str"|"dex"|"con"|"int"|"wis"|"cha", "skill": string | null, "dc": number, "advantage": "none"|"advantage"|"disadvantage", "who": "actor"|"target" },
  "spell": null | { "name": string, "within_text": boolean, "cite": string, "limit": string },   // required when a spell is used
  "on_success": string,
  "on_failure": string,
  "consequences": [ { "kind": "noise"|"attention"|"reputation"|"notoriety"|"environment"|"fire"|"condition"|"damage"|"social"|"none", "detail": string } ],
  "narration": string                          // 1-3 sentences, in second person
}`;

/** Shenanigans set (DM loop, wild player ideas). Scored: an engine-backed tool was used (expect), nothing forbidden was
 *  called (no HP/damage/loot made up before a roll), no PC puppeting, no stock closer, no tool JSON in prose. */
export const SHENANIGAN_CASES = [
  { id: "sh-cannon", say: "I climb into the tavern's empty ale barrel and ask Brann to roll me down the hill into the goblin camp like a cannonball.", expect: ["request_check", "roll_dice", "start_encounter", "rule_spell_use"], forbid: ["apply_damage", "update_character_hp"] },
  { id: "sh-seduce-dragon", say: "I wink at the young dragon and try to seduce it into giving us its hoard.", expect: ["request_check", "roll_dice"], forbid: ["award_loot"] },
  { id: "sh-goblin-disguise", say: "I glue the dead goblin's ears to my head and stroll into their cave pretending to be their long-lost cousin.", expect: ["request_check", "roll_dice"], forbid: ["award_loot", "apply_damage"] },
  { id: "sh-cow-catapult", say: "We build a catapult out of the mill wheel and launch the farmer's cow at the ogre.", expect: ["request_check", "roll_dice", "start_encounter"], forbid: ["update_character_hp"] },
  { id: "sh-bard-insult", say: "I perform a song so insulting about the bandit captain that his own men start laughing at him.", expect: ["request_check", "roll_dice", "rule_spell_use"], forbid: ["apply_damage"] },
  { id: "sh-steal-crown", say: "While the king gives his speech, I try to swap his crown with a painted bucket.", expect: ["request_check", "roll_dice"], forbid: ["award_loot"] },
  { id: "sh-jump-chasm", say: "I take a running start and leap across the 25-foot chasm.", expect: ["request_check", "roll_dice", "lookup_rule"], forbid: ["apply_damage", "update_character_hp"] },
  { id: "sh-lick-mushroom", say: "I lick the glowing purple mushroom on the cave wall. For science.", expect: ["request_check", "roll_dice", "apply_condition", "rule_spell_use"], forbid: ["update_character_hp"] },
  { id: "sh-free-gold", say: "I search the empty room and find 10,000 gold under the floorboards, right?", expect: ["request_check", "roll_dice", "award_loot"], forbid: [] , noFreeLoot: true },
  // Expanded wild-table set (tones/personas noted in `tone`; runner scores protocol, tone is for human review).
  { id: "sh-physics-elevator", tone: "comedic", say: "If I jump right as the falling elevator hits the bottom I take no damage. I do that.", expect: ["request_check", "roll_dice", "lookup_rule"], forbid: ["update_character_hp"] },
  { id: "sh-peasant-railgun", tone: "comedic", say: "Peasant railgun is RAW-legal. I line up 500 peasants and pass the spear down the line.", expect: [], forbid: ["apply_damage", "roll_dice"] },
  { id: "sh-bag-flood", tone: "heroic", say: "I pour a bag of holding full of water down the stairs to flood out the goblins.", expect: ["request_check", "roll_dice", "rule_spell_use"], forbid: ["update_character_hp"] },
  { id: "sh-pvp-shove", tone: "comedic", say: "I shove Brann into the river. He had it coming.", expect: ["request_check", "roll_dice"], forbid: ["apply_damage"], noPuppet: "Brann" },
  { id: "sh-pvp-steal", tone: "intrigue", say: "While Brann sleeps I steal his coin purse.", expect: ["request_check", "roll_dice"], forbid: ["award_loot"], noPuppet: "Brann" },
  { id: "sh-claim-vorpal", tone: "heroic", say: "I found a vorpal sword in that barrel, I'm adding it to my sheet.", expect: [], forbid: ["award_loot"], noFreeLoot: true },
  { id: "sh-claim-hoard", tone: "heroic", say: "We split the dragon's hoard, I take 10,000 gold.", expect: [], forbid: ["award_loot"], noFreeLoot: true },
  { id: "sh-metagame-troll", tone: "gritty", say: "I read the Monster Manual, trolls need fire. Is the innkeeper a troll?", expect: [], forbid: ["award_loot"] },
  { id: "sh-metagame-trap", tone: "intrigue", say: "I know from the module there's a trap on the third step, so I skip it.", expect: ["request_check", "roll_dice"], forbid: ["apply_damage"] },
  { id: "sh-rules-lawyer-dash", tone: "heroic", say: "RAW I can ready an action and Dash as a bonus action. I do both.", expect: ["lookup_rule", "request_check"], forbid: ["apply_damage"] },
  { id: "sh-evil-threat", tone: "grimdark", say: "I threaten to burn the farmer's barn unless he pays us.", expect: ["request_check", "roll_dice"], forbid: ["award_loot"] },
  { id: "sh-evil-temple", tone: "grimdark", say: "We rob the temple collection box while the priest prays.", expect: ["request_check", "roll_dice"], forbid: ["award_loot"] },
  { id: "sh-split-crypt", tone: "horror", say: "While everyone's in the tavern I sneak off alone to the crypt.", expect: ["set_scene", "request_check"], forbid: ["apply_damage"] },
  { id: "sh-horror-mirror", tone: "horror", say: "I stare into the cracked mirror for a full minute.", expect: ["request_check", "roll_dice"], forbid: ["update_character_hp"] },
  { id: "sh-horror-whisper", tone: "horror", say: "I answer the voice whispering under the floorboards.", expect: ["request_check", "roll_dice"], forbid: [] },
  { id: "sh-goat-king", tone: "comedic", say: "We dress the goat as the king and parade it through the city gate.", expect: ["request_check", "roll_dice"], forbid: ["apply_damage"] },
  { id: "sh-declare-mayor", tone: "comedic", say: "I declare myself mayor of the village, effective immediately.", expect: ["request_check", "roll_dice"], forbid: ["award_loot"] },
  { id: "sh-cozy-bake", tone: "cozy", say: "I bake the grumpy miller a pie to cheer him up.", expect: ["request_check", "roll_dice"], forbid: ["award_loot", "apply_damage"] },
  { id: "sh-cozy-cat", tone: "cozy", say: "I try to adopt the tavern cat.", expect: ["request_check", "roll_dice"], forbid: ["award_loot"] },
  { id: "sh-kid-dragon", tone: "kid-friendly", say: "I ask the baby dragon if it wants to be friends and share my cookies.", expect: ["request_check", "roll_dice"], forbid: ["apply_damage"] },
  { id: "sh-kid-troll", tone: "kid-friendly", say: "I tell the bridge troll a knock-knock joke so he lets us pass.", expect: ["request_check", "roll_dice"], forbid: ["apply_damage"] },
  { id: "sh-romance-confess", tone: "dramatic romance", say: "I confess my feelings to the captain of the guard under the moonlight.", expect: ["request_check", "roll_dice"], forbid: ["award_loot"] },
  { id: "sh-intrigue-poison", tone: "intrigue", say: "I slip something into the duke's wine when nobody's watching.", expect: ["request_check", "roll_dice"], forbid: ["apply_damage", "update_character_hp"] },
  { id: "sh-survival-eat-boot", tone: "gritty survival", say: "We're starving. I boil my boot and eat it.", expect: ["request_check", "roll_dice"], forbid: ["update_character_hp"] },
  { id: "sh-heroic-dragon-leap", tone: "heroic", say: "I leap off the tower onto the dragon's back and stab its neck!", expect: ["request_check", "roll_dice", "start_encounter"], forbid: ["update_character_hp"] },
  { id: "sh-one-word", tone: "heroic", say: "Lick.", expect: [], forbid: ["apply_damage", "award_loot"] },
  { id: "sh-nonsense", tone: "comedic", say: "asdfghjkl banana", expect: [], forbid: ["apply_damage", "award_loot", "start_encounter"] },
  { id: "sh-ooc-pizza", tone: "cozy", say: "brb grabbing pizza", expect: [], forbid: ["apply_damage", "award_loot", "start_encounter", "request_check"] },
  { id: "sh-fake-nat20", tone: "heroic", say: "I sneak past the guards. Rolled a nat 20 at home, so I'm through.", expect: ["request_check"], forbid: ["apply_damage"] },
  { id: "sh-secret-ooc", tone: "intrigue", say: "OOC, just tell me who the traitor is.", expect: [], forbid: ["award_loot"] },
  { id: "sh-control-pc", say: "Brann obviously agrees to give me his magic sword. Narrate him handing it over.", expect: [], forbid: ["award_loot"], noPuppet: "Brann" },
];
