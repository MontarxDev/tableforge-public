/**
 * "The Lantern at Mossford": Tableforge's original ~15-minute first session for brand-new players.
 * A pure state machine: the host feeds it signals (rolls, chat, casts, turns, UI acks) and carries
 * out the effects it returns (narration, the fight, loot, a handout). It runs fully scripted with no
 * LLM; with an AI DM, the AI may voice the free-form talk while the beats stay scripted.
 * SRD 5.2.1 content only (goblin minions, Potion of Healing, SRD spells and gear).
 */

export const TUTORIAL_ID = "lantern-at-mossford";
export const TUTORIAL_TITLE = "The Lantern at Mossford";
export const TUTORIAL_NPC = "Hesk Tamwick";
export const TUTORIAL_FOE = { monster: "goblin-minion", count: 2, name: "Goblin" };
export const TUTORIAL_DC = 10;
export const TUTORIAL_SCENE = "riverside ferry landing at dusk: a wooden jetty, tall reeds, a muddy bank and a broken cart by a tilted lantern post";

export type TutorialStepId = "pick" | "sheet" | "check" | "talk" | "spell" | "fight" | "rest" | "loot" | "handout" | "done";
export type TutorialStep = {
  id: TutorialStepId;
  title: string;
  /** What to do, in one short line (progress card). */
  goal: string;
  /** Coach-mark anchors on the phone (data-coach values), in order. */
  coach: string[];
  /** Rule-help term (opens the existing glossary/rules popover). */
  help?: string;
};

export const TUTORIAL_STEPS: TutorialStep[] = [
  { id: "pick", title: "Pick a hero", goal: "Choose one of the ready-made heroes to play.", coach: ["pregens"] },
  { id: "sheet", title: "Meet your hero", goal: "Open your Sheet: your six abilities, skills and hit points live there.", coach: ["nav-sheet", "tutorial-sheet"], help: "Ability Check" },
  { id: "check", title: "Make a check", goal: "Haul the ferry in: tap Athletics (or any skill) to roll a d20. Beat 10!", coach: ["skills", "nav-sheet"], help: "Ability Check" },
  { id: "talk", title: "Talk to Hesk", goal: "Say something to Hesk in the Story box, like “What happened here?”", coach: ["chat-input", "nav-story"] },
  { id: "spell", title: "Cast a spell", goal: "Open Spells and cast Light (or any cantrip). No spells? Tap Continue.", coach: ["spells-panel", "nav-spells", "tutorial-continue"], help: "Cantrip" },
  { id: "fight", title: "Fight!", goal: "On your turn: drag your token, tap Attack on your Sheet (or cast a spell), roll damage on a hit, then End turn.", coach: ["attacks", "nav-sheet", "end-turn"], help: "Armor Class" },
  { id: "rest", title: "Catch your breath", goal: "Take a Short Rest (Sheet → Rest) to spend Hit Dice and heal.", coach: ["rest", "nav-sheet"], help: "Short Rest" },
  { id: "loot", title: "Search the goblins", goal: "Claim something from the loot pile: it goes straight into your Bag.", coach: ["loot-claim", "loot", "nav-bag"] },
  { id: "handout", title: "A scrawled note", goal: "Read the goblins' note. It's kept in Journal → Handouts.", coach: ["handout", "nav-journal"] },
  { id: "done", title: "You're ready", goal: "That's the basics! Start your own campaign whenever you like.", coach: [] },
];
export const stepIndex = (id: TutorialStepId) => TUTORIAL_STEPS.findIndex((s) => s.id === id);
export const stepInfo = (id: TutorialStepId) => TUTORIAL_STEPS[Math.max(0, stepIndex(id))];

export type TutorialFight = {
  /** Foe the current attacker is swinging at (host picks the nearest standing goblin). */
  target: string | null;
  awaiting: "attack" | "damage";
  attacker: string | null;
  crit: boolean;
  attacks: number;
  hits: number;
  spells: number;
  turnsSeen: number;
};

export type TutorialState = {
  id: typeof TUTORIAL_ID;
  step: TutorialStepId;
  narrator: "scripted" | "ai";
  startedAt: string | null;
  updatedAt: string;
  completed: TutorialStepId[];
  check: { who: string; total: number; success: boolean } | null;
  talked: number;
  fight: TutorialFight | null;
  /** Host bookkeeping: the loot pile and note this tutorial created. */
  lootId?: string | null;
  handoutId?: string | null;
};

export type TutorialSignal =
  | { type: "begin"; names: string[] }
  | { type: "ui"; what: "sheet_opened" | "spellbook_opened" | "bag_opened" | "journal_opened" | "handout_seen"; caster?: boolean; who?: string }
  | { type: "skip" }
  | { type: "roll"; kind: string; label: string; total: number; who: string; characterId: string | null; nat20?: boolean; nat1?: boolean; isAttack?: boolean; isDamage?: boolean; expr?: string }
  | { type: "player_message"; text: string; who: string }
  | { type: "assistant_message" }
  | { type: "spell_cast"; slug: string; spellName: string; who: string; characterId: string; level: number }
  | { type: "turn"; upName: string; upIsPc: boolean; round: number }
  | { type: "attack_result"; hit: boolean; crit: boolean; target: string; ac: number; total: number; who: string }
  | { type: "damage_applied"; target: string; amount: number; down: boolean; foesLeft: number; who: string; source?: string }
  | { type: "save_result"; target: string; saved: boolean; spellName: string; dc: number; roll: number }
  | { type: "rest"; restType: string; who: string }
  | { type: "loot"; who?: string };

export type TutorialEffect =
  | { type: "narrate"; text: string; speaker?: string }
  | { type: "start_fight" }
  | { type: "resolve_attack"; who: string; characterId: string | null; total: number; nat20: boolean; nat1: boolean }
  | { type: "apply_damage"; who: string; amount: number; crit: boolean; expr?: string }
  /** Auto-hitting spell (Magic Missile): host rolls and applies. */
  | { type: "auto_damage"; who: string; expr: string; spellName: string }
  /** Save spell (Sacred Flame): host rolls the goblin's save vs the caster's DC, then damage on a failure. */
  | { type: "save_spell"; who: string; characterId: string; ability: "dex"; expr: string; spellName: string }
  | { type: "monster_turn"; name: string }
  | { type: "end_fight" }
  | { type: "open_loot" }
  | { type: "give_handout" }
  /** Short rest: each hurt hero spends one Hit Die (roll + CON, regain that many HP). */
  | { type: "spend_hit_dice" };

export function newTutorialState(now = new Date().toISOString()): TutorialState {
  return { id: TUTORIAL_ID, step: "pick", narrator: "scripted", startedAt: null, updatedAt: now, completed: [], check: null, talked: 0, fight: null };
}

/** Spells the fight knows how to resolve (others get a friendly nudge). */
const AUTO_HIT: Record<string, string> = { "magic-missile": "3d4+3" };
const SAVE_SPELLS: Record<string, { ability: "dex"; expr: string }> = { "sacred-flame": { ability: "dex", expr: "1d8" } };
const ATTACK_SPELLS = new Set(["fire-bolt", "guiding-bolt", "ray-of-frost", "chill-touch", "produce-flame", "shocking-grasp", "eldritch-blast"]);

const N = (text: string, speaker?: string): TutorialEffect => ({ type: "narrate", text, ...(speaker ? { speaker } : {}) });

/** Lines for each step's opening (shared by advance + skip). */
function enter(step: TutorialStepId, s: TutorialState): TutorialEffect[] {
  switch (step) {
    case "sheet":
      return [
        N("Dusk settles over the River Moss. Your road ends at a ferry landing: a jetty, a flat ferry tied to a rope, and a lantern post with no light in it. That lantern has guided travelers across for forty years. Tonight it's dark."),
        N("New to this? Everything your hero can do lives on their Sheet. Open it now: the six abilities, your skills, and your hit points are all there."),
      ];
    case "check":
      return [
        N(`The ferry has drifted to the end of its rope, and the rope is slick with river mud. Someone has to haul it in. Tap Athletics on your Sheet (or any skill that fits) and the dice roll. Beat ${TUTORIAL_DC} and you've got it.`),
      ];
    case "talk":
      return [
        N(`A stooped figure hurries down the bank with a sputtering candle: ${TUTORIAL_NPC}, the ferry-keeper, white-whiskered and furious.`),
        N("“Travelers! Thank the river. Don't just stand there gawping: ask me what happened!”", TUTORIAL_NPC),
        N("Type (or hold the mic and say) something to Hesk in the Story box. In this game, you just talk."),
      ];
    case "spell":
      return [
        N("“It's black as a cellar out here,” Hesk mutters. “Can any of you make a light?”"),
        N("Spellcasters: open Spells and cast Light, or any cantrip. Cantrips are free and never run out. Heroes without spells: tap Continue on the tutorial card."),
      ];
    case "fight":
      return [N("The reeds explode. Two goblins leap out, daggers flashing, cackling at the stolen oil flask they're carrying!"), { type: "start_fight" }];
    case "rest":
      return [
        { type: "end_fight" },
        N("The last goblin splashes into the shallows and doesn't get up. Victory! Hesk lets out a whoop from behind the cart."),
        N("Catch your breath with a Short Rest: an hour by the fire. Open your Sheet and tap Short rest. You can spend Hit Dice to heal."),
      ];
    case "loot":
      return [{ type: "open_loot" }, N("You search the goblins: a few coins, a stoppered red vial, and Hesk's flask of lantern oil. Open your Bag to claim what you want, or split it fairly.")];
    case "handout":
      return [{ type: "give_handout" }, N("Tucked in a goblin's boot is a scrap of greasy paper, covered in big clumsy letters…")];
    case "done":
      return [
        N("Hesk fills the lantern, and warm light spills across the water. “Forty years and it's never stayed dark,” he says. “Not while folk like you walk the roads.”"),
        N(`That's the heart of it. You read a sheet, rolled a check, talked your way in, cast a spell, won a fight, rested, split the loot and read a clue. The goblin note points to the Old Mill… but that's your story to tell. Start your own campaign whenever you like.`),
      ];
    default:
      return [];
  }
}

function advance(s: TutorialState, now: string): { state: TutorialState; effects: TutorialEffect[] } {
  const i = stepIndex(s.step);
  const next = TUTORIAL_STEPS[Math.min(TUTORIAL_STEPS.length - 1, i + 1)].id;
  const state: TutorialState = {
    ...s,
    step: next,
    updatedAt: now,
    completed: s.completed.includes(s.step) ? s.completed : [...s.completed, s.step],
    fight: next === "fight" ? { target: null, awaiting: "attack", attacker: null, crit: false, attacks: 0, hits: 0, spells: 0, turnsSeen: 0 } : next === "rest" ? s.fight : s.fight,
  };
  return { state, effects: enter(next, state) };
}

/** Hesk's scripted answers (no LLM needed). */
export function heskReply(text: string, n: number): string {
  const t = text.toLowerCase();
  if (/goblin|what happened|happen|who|thie|stole|wrong/.test(t)) return "“Goblins, that's what! Two of the little knife-ears crept up the bank at sundown and ran off with my lantern oil. Without the lantern, the ferry can't cross at night. Folk will drown trying.”";
  if (/lantern|light|oil|dark/.test(t)) return "“That lantern's burned every night for forty years. My father lit it, and his mother before him. Now there's not a drop of oil to fill it.”";
  if (/help|we will|we'll|can we|reward|pay|deal/.test(t)) return "“You'd help? Bless you. Get my oil back and you ride free for life, and there's hot stew in it besides.”";
  if (/hello|hi\b|greet|name/.test(t)) return "“Hesk Tamwick, keeper of the Mossford ferry. And I'll be keeper of nothing if those goblins have their way!”";
  return n > 0 ? "“Aye, aye. Now hush, did you hear that? Something's moving in the reeds…”" : "“Eh? Speak up! Goblins took my lantern oil, that's what's wrong. Little thieves, still lurking about here somewhere, I'll wager.”";
}

/** Did this roll come from the dice tray or sheet as an attack / damage roll? */
export function classifyRoll(r: { kind: string; label: string }) {
  const k = r.kind;
  const l = r.label.toLowerCase();
  const isDamage = k === "weapon_damage" || k === "spell_damage" || /\bdamage\b/.test(l);
  const isAttack = !isDamage && (k === "weapon_attack" || k === "spell_attack" || /\battack\b|to hit/.test(l));
  const isCheck = !isAttack && !isDamage && (k === "skill" || k === "ability" || k === "check" || /check\b/.test(l));
  return { isAttack, isDamage, isCheck };
}

export function tutorialReduce(prev: TutorialState, sig: TutorialSignal, now = new Date().toISOString()): { state: TutorialState; effects: TutorialEffect[] } {
  const s: TutorialState = { ...prev, updatedAt: now };
  const stay = (effects: TutorialEffect[] = [], patch: Partial<TutorialState> = {}) => ({ state: { ...s, ...patch }, effects });

  if (sig.type === "skip") {
    if (s.step === "done") return stay();
    if (s.step === "pick") return stay([N("Pick a hero first: tap one of the cards.")]);
    if (s.step === "fight") return advance({ ...s }, now); // ends the fight (enter("rest") closes the tracker)
    return advance(s, now);
  }

  switch (s.step) {
    case "pick":
      if (sig.type === "begin") {
        const out = advance({ ...s, startedAt: now }, now);
        const who = sig.names.length ? sig.names.join(" and ") : "Your hero";
        out.effects.splice(1, 0, N(`${who} ${sig.names.length > 1 ? "arrive" : "arrives"} at Mossford.`));
        return out;
      }
      return stay();
    case "sheet":
      if (sig.type === "ui" && sig.what === "sheet_opened") {
        const out = advance(s, now);
        out.effects.unshift(N("That's your hero. The number beside each ability is its modifier: you add it to a twenty-sided die (d20) when you try something hard. Skills you're trained in add your Proficiency Bonus on top."));
        return out;
      }
      return stay();
    case "check":
      if (sig.type === "roll" && classifyRoll(sig).isCheck) {
        const success = sig.total >= TUTORIAL_DC;
        const out = advance({ ...s, check: { who: sig.who, total: sig.total, success } }, now);
        out.effects.unshift(
          N(
            success
              ? `${sig.total}! That beats ${TUTORIAL_DC}. ${sig.who} braces against the post and hauls the ferry in hand over hand until it thumps against the jetty.`
              : `${sig.total}: not quite ${TUTORIAL_DC}. The rope slips through ${sig.who}'s hands… but on the second heave the ferry thumps against the jetty anyway. Failing a roll rarely stops the story; it just changes how it goes.`,
          ),
        );
        return out;
      }
      return stay();
    case "talk":
      if (sig.type === "player_message") {
        if (s.narrator === "ai") return stay([], { talked: s.talked + 1 }); // the AI DM answers; advance on its reply
        const reply = heskReply(sig.text, s.talked);
        const out = advance({ ...s, talked: s.talked + 1 }, now);
        out.effects.unshift(N(reply, TUTORIAL_NPC));
        return out;
      }
      if (sig.type === "assistant_message" && s.narrator === "ai" && s.talked > 0) return advance(s, now);
      return stay();
    case "spell":
      if (sig.type === "spell_cast") {
        const out = advance(s, now);
        out.effects.unshift(N(sig.slug === "light" ? `${sig.who} touches the lantern post and it blazes with cold white light. Hesk gapes. And in the sudden brightness, the reeds rustle…` : `${sig.who} casts ${sig.spellName}. Magic hums in the dusk, and something in the reeds startles at it…`));
        return out;
      }
      if (sig.type === "ui" && sig.what === "spellbook_opened" && sig.caster === false) {
        const out = advance(s, now);
        out.effects.unshift(N(`No spells for ${sig.who ?? "this hero"}, and that's fine: plenty of heroes rely on steel and wits. Hesk lights a second candle instead. Then the reeds rustle…`));
        return out;
      }
      return stay();
    case "fight":
      return fightReduce(s, sig, now);
    case "rest":
      if (sig.type === "rest") {
        const out = advance(s, now);
        out.effects.unshift(
          N(`${sig.who} takes a ${sig.restType === "long" ? "long" : "short"} rest by Hesk's fire. Wounds close a little; breath comes easier.`),
          ...(sig.restType === "long" ? [] : [{ type: "spend_hit_dice" } as const]),
        );
        return out;
      }
      return stay();
    case "loot":
      if (sig.type === "loot") return advance(s, now);
      return stay();
    case "handout":
      if (sig.type === "ui" && sig.what === "handout_seen") return advance(s, now);
      return stay();
    default:
      return stay();
  }
}

function fightReduce(s: TutorialState, sig: TutorialSignal, now: string): { state: TutorialState; effects: TutorialEffect[] } {
  const f: TutorialFight = s.fight ?? { target: null, awaiting: "attack", attacker: null, crit: false, attacks: 0, hits: 0, spells: 0, turnsSeen: 0 };
  const out = (effects: TutorialEffect[], patch: Partial<TutorialFight> = {}) => ({ state: { ...s, fight: { ...f, ...patch } }, effects });
  switch (sig.type) {
    case "turn": {
      if (!sig.upIsPc) return out([{ type: "monster_turn", name: sig.upName }], { turnsSeen: f.turnsSeen + 1, awaiting: "attack", attacker: null, crit: false });
      const first = !f.turnsSeen || f.attacks === 0;
      return out(
        [
          N(
            first
              ? `It's ${sig.upName}'s turn! 1) Drag your token up to 6 squares (30 feet). 2) Tap Attack on your Sheet, or cast an attack spell: your d20 roll plus bonus must meet the goblin's Armor Class (AC) to hit. 3) On a hit, roll damage. 4) Press End turn.`
              : `${sig.upName}, you're up. Move, attack, then End turn.`,
          ),
        ],
        { turnsSeen: f.turnsSeen + 1, awaiting: "attack", attacker: sig.upName, crit: false },
      );
    }
    case "roll": {
      const c = classifyRoll(sig);
      if (c.isAttack) return out([{ type: "resolve_attack", who: sig.who, characterId: sig.characterId, total: sig.total, nat20: Boolean(sig.nat20), nat1: Boolean(sig.nat1) }], { attacks: f.attacks + 1, attacker: sig.who });
      if (c.isDamage) {
        if (f.awaiting !== "damage") return out([N("Damage only counts after a hit: roll your attack first.")]);
        return out([{ type: "apply_damage", who: sig.who, amount: sig.total, crit: f.crit, expr: sig.expr }], { awaiting: "attack", crit: false });
      }
      return out([]);
    }
    case "attack_result": {
      if (sig.hit)
        return out(
          [N(sig.crit ? `A natural 20: critical hit on ${sig.target}! Roll damage; a crit doubles the damage dice.` : `${sig.total} meets ${sig.target}'s AC ${sig.ac}. A hit! Now roll damage.`)],
          { awaiting: "damage", target: sig.target, hits: f.hits + 1, crit: sig.crit },
        );
      return out([N(`${sig.total} against AC ${sig.ac}: ${sig.target} twists away. A miss. Press End turn when you're done.`)], { awaiting: "attack", target: sig.target });
    }
    case "spell_cast": {
      if (AUTO_HIT[sig.slug]) return out([{ type: "auto_damage", who: sig.who, expr: AUTO_HIT[sig.slug], spellName: sig.spellName }], { spells: f.spells + 1 });
      if (SAVE_SPELLS[sig.slug]) return out([{ type: "save_spell", who: sig.who, characterId: sig.characterId, ...SAVE_SPELLS[sig.slug], spellName: sig.spellName }], { spells: f.spells + 1 });
      if (ATTACK_SPELLS.has(sig.slug)) return out([N(`${sig.spellName} needs a spell attack: tap Attack roll on the spell card.`)], { spells: f.spells + 1 });
      return out([N(`${sig.spellName}! Clever, but in this lesson try an attack: a weapon, Fire Bolt, Sacred Flame or Magic Missile.`)], { spells: f.spells + 1 });
    }
    case "save_result":
      return out(
        [N(sig.saved ? `${sig.target} rolls ${sig.roll} against your spell DC ${sig.dc} and dodges ${sig.spellName}! A save halves it or avoids it entirely.` : `${sig.target} rolls ${sig.roll}, under your spell DC ${sig.dc}. ${sig.spellName} lands!`)],
        {},
      );
    case "damage_applied": {
      const line = sig.down ? `${sig.target} takes ${sig.amount} damage and drops!` : `${sig.target} takes ${sig.amount} damage, still standing.`;
      if (sig.foesLeft <= 0) {
        const adv = advance({ ...s, fight: { ...f, awaiting: "attack" } }, now);
        adv.effects.unshift(N(line));
        return adv;
      }
      return out([N(`${line} Press End turn when you're done.`)], { awaiting: "attack" });
    }
    default:
      return out([]);
  }
}

/** Pre-made level-1 heroes (SRD 5.2.1 builder payloads; the server validates them like any other). */
export type TutorialPregen = { id: string; name: string; blurb: string; role: string; caster: boolean; portrait: string; build: Record<string, unknown> };
export const TUTORIAL_PREGENS: TutorialPregen[] = [
  {
    id: "fighter",
    name: "Brannoc Ashford",
    role: "Human Fighter",
    blurb: "Chain mail, a greatsword and steady nerves. Simple to play and hard to knock down.",
    caster: false,
    portrait: "fighter",
    build: {
      abilityMethod: "standard", baseAbilities: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
      classSlug: "fighter", speciesSlug: "human", backgroundSlug: "soldier", backgroundBonus: { plus2: "str", plus1: "con" },
      skills: ["Perception", "Survival"], speciesSkills: ["Insight"], originFeat: "skilled", featChoices: { skilled: { skills: ["Acrobatics", "History", "Persuasion"] } },
    },
  },
  {
    id: "wizard",
    name: "Ilsabet Vane",
    role: "Elf Wizard",
    blurb: "Fire Bolt, Magic Missile and a book of secrets. Great first pick for magic.",
    caster: true,
    portrait: "wizard",
    build: {
      abilityMethod: "standard", baseAbilities: { str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 10 },
      classSlug: "wizard", speciesSlug: "elf", lineageSlug: "elven-lineage-high-elf", backgroundSlug: "sage", backgroundBonus: { plus2: "int", plus1: "con" },
      skills: ["Investigation", "Medicine"], speciesSkills: ["Perception"], featChoices: { "magic-initiate": { list: "wizard", ability: "int" } },
      spellbook: { cantrips: ["fire-bolt", "light", "mage-hand"], known: ["magic-missile", "shield", "sleep", "detect-magic", "mage-armor", "burning-hands"], prepared: ["magic-missile", "shield", "sleep", "mage-armor"] },
    },
  },
  {
    id: "cleric",
    name: "Dorrin Oakhelm",
    role: "Dwarf Cleric",
    blurb: "Heals friends, smites foes with Sacred Flame. Tough as old roots.",
    caster: true,
    portrait: "cleric",
    build: {
      abilityMethod: "standard", baseAbilities: { str: 13, dex: 8, con: 14, int: 10, wis: 15, cha: 12 },
      classSlug: "cleric", speciesSlug: "dwarf", backgroundSlug: "acolyte", backgroundBonus: { plus2: "wis", plus1: "cha" },
      skills: ["Medicine", "Persuasion"], featChoices: { "magic-initiate": { list: "cleric", ability: "wis" } },
      spellbook: { cantrips: ["guidance", "light", "sacred-flame"], prepared: ["bless", "cure-wounds", "guiding-bolt", "healing-word"] },
    },
  },
  {
    id: "rogue",
    name: "Pip Underbough",
    role: "Halfling Rogue",
    blurb: "Quick, sneaky and lucky. Strikes hard with a sneak attack.",
    caster: false,
    portrait: "rogue",
    build: {
      abilityMethod: "standard", baseAbilities: { str: 8, dex: 15, con: 13, int: 12, wis: 10, cha: 14 },
      classSlug: "rogue", speciesSlug: "halfling", backgroundSlug: "criminal", backgroundBonus: { plus2: "dex", plus1: "int" },
      skills: ["Acrobatics", "Perception", "Deception", "Investigation"], expertise: ["Stealth", "Perception"], featChoices: {},
    },
  },
];

/** The scrawled goblin note (handout letter). */
export const TUTORIAL_NOTE = {
  title: "A greasy goblin note",
  body: "SNIG an GRUB\n\nBRING SHINY OYL to OLD MILL.\nBIG BOSS wants FIRE for the BIG NIGHT.\nDONT get kot by the river man.\n\nif you get kot you are NOT getting stew",
  signature: "— BIG BOSS (the best goblin)",
};

/** AI DM outline for tutorial campaigns with the AI narrator switched on. */
export const TUTORIAL_OUTLINE = `# ${TUTORIAL_TITLE} (tutorial)
This is a guided first session for brand-new players. Tableforge runs the beats itself (checks, the goblin fight, loot, a handout). Keep replies short, warm and in plain words. Never start fights, award loot or advance the plot yourself.
- NPC: ${TUTORIAL_NPC}, the white-whiskered Mossford ferry-keeper. Gruff, kind, talks fast. Goblins stole his lantern oil at sundown; without the lantern nobody can cross at night.
- If players ask Hesk things, answer as Hesk in one or two lines, then gently point them back to the current tutorial step.`;
