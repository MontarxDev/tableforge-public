import { rollDice } from "@tableforge/shared";

/**
 * Plain spell uses the rules already settle (playtest 2026-11-15, checked against the 2014 rules on online sheet).
 * The referee model kept turning these into checks or inventing effects: Mage Hand opening an unlocked door
 * behind an Arcana DC 15, Guidance as "a Wisdom check", Healing Word "calming" someone, Light forcing a save,
 * Sleep narrated with no 5d8 roll. When an action uses one of these spells within its text, the engine rules it
 * itself: no check, the SRD effect stated plainly, and any dice the spell needs rolled by the engine.
 * Unusual (edge) uses fall through to the normal Rule-of-cool ruling.
 */
export type PlainSpellUse = {
  slug: string;
  /** What happens, in plain SRD terms (becomes the ruling's onSuccess and the DM's cue). */
  text: string;
  /** Dice the engine rolls for the spell (Sleep's hit-point pool, Healing Word's healing). */
  roll?: { expr: string; label: string };
  /** Healing to apply to a party member (name) after the roll. */
  healTarget?: string | null;
};

export type PlainUseCtx = {
  casterName: string;
  /** Spellcasting ability modifier (healing spells add it). */
  spellMod?: number | null;
  /** Party member names, to find who a touch / heal spell targets. */
  pcNames?: string[];
  castLevel?: number;
};

const has = (re: RegExp, s: string) => re.test(s);
const fmt = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

function namedAlly(action: string, ctx: PlainUseCtx): string | null {
  const others = (ctx.pcNames ?? []).filter((n) => n !== ctx.casterName);
  for (const n of others) {
    const first = n.split(/\s+/)[0];
    if (new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(action)) return n;
  }
  return null;
}

/** Things a spectral hand plainly does (SRD Mage Hand). */
const MAGE_HAND_PLAIN = /\b(open|opens|opening|close|shut|pull|pulls|pulling|push|grab|grabs|grabbing|pick(?:s|ing)? up|retrieve|retrieving|fetch|lift|bring|carry|pour|turn|flip|lever|handle|knob|latch|door|key|coins?|pouch|bag|vial|bottle|box|lid|jar|book|rope|bucket)\b/i;
/** Beyond the plain text, or impossible: Arcane Trickster tricks, attacks, creatures, heavy loads. */
const MAGE_HAND_EDGE = /\b(lock(?:ed)?|lockpick|pick (?:the |a )?lock|disarm|trap|steal|pickpocket|unnoticed|without (?:being )?(?:seen|noticed)|sneak|attack|hit|punch|slap|strike|stab|choke|grapple|creature|monster|rat|shadow|whatever|someone|somebody|him|her|them|heavy|boulder|statue|chest full|body)\b/i;

/** Verbs that would put the spectral hand on a creature (round 4: "Mage Hand grabs the rats by their tails"). */
const HAND_ON = "(?:grab|grabs|grabbing|snatch|seize|throw|throws|throwing|toss|tosses|fling|flings|hurl|hurls|lift|lifts|lifting|pick(?:s|ing)? up|pull|pulls|pulling|push|pushes|pushing|yank|yanks|drag|drags|dragging|shove|shoves|hold|holds|pin|pins|choke|chokes|strangle|squeeze|squeezes|trip|trips|attack|attacks|hit|hits|slap|slaps|punch|punches|strike|strikes|smack|smacks|stab|stabs|grapple|grapples|carry|carries)";
const CREATURE_NOUN = "(?:rat|rats|creature|creatures|monster|monsters|goblin|goblins|kobold|kobolds|wolf|wolves|spider|spiders|bandit|bandits|beast|beasts|bat|bats|snake|snakes|skeleton|skeletons|zombie|zombies|cultist|cultists|guard|guards|enemy|enemies|foe|foes)";

/**
 * Mage Hand on a creature (SRD: "The hand can't attack, activate magic items, or carry more than 10 pounds"; it only
 * manipulates objects). Returns the plain explanation the DM gives instead of asking for a roll, or null.
 */
export function mageHandCreatureRefusal(action: string, ctx: { casterName: string; foeNames?: string[] }): string | null {
  const a = String(action ?? "");
  const names = (ctx.foeNames ?? []).map((n) => n.replace(/\s+(?:[A-Z]|\d+)$/, "").trim()).filter(Boolean).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const target = names.length ? `(?:${CREATURE_NOUN.slice(3, -1)}|${names.join("|")})` : CREATURE_NOUN;
  const re = new RegExp(`\\b${HAND_ON}\\s+(?:(?:at|onto|on|up|the|that|those|this|these|a|an|one|of|nearest|closest|big|little|giant|two|both|all|\\w+'s)\\s+){0,4}${target}\\b`, "i");
  if (!re.test(a)) return null;
  return `Mage Hand can't do that: the spectral hand can't attack, and it only handles objects of up to 10 pounds — it can't grab, lift, throw or hold a creature (SRD 5.1 — Mage Hand). No roll needed to know that. ${ctx.casterName} could attack instead (a weapon or an attack cantrip), or use the hand on an object nearby — tip a lantern, drag a sack, pull a rope — to distract or block them.`;
}

/** Reach into a place and bring up what's there (round 5: "reach down into the chute and pull up whatever made that clicking"). */
const MAGE_HAND_REACH = /\b(?:reach(?:es|ing)?|feel(?:s|ing)? around|fish(?:es|ing)?|dig(?:s|ging)?|pull(?:s|ing)? (?:up|out)|bring(?:s|ing)? up|retriev\w*|fetch\w*|grab\w*)\b[^.!?]{0,60}\b(?:in(?:to|side)?|down|under|out of|from)\s+(?:the |that |this |a )?(?:chute|hole|crack|gap|well|pit|drain|vent|shaft|pipe|crevice|hollow|burrow|nest|sack|barrel|crate|chest|box|bag|pouch|jar|bucket|cellar|trapdoor|floorboards?)\b/i;
/** Reach-ins that stay with the referee: locks, traps, stealing, attacking, or a named creature. */
const MAGE_HAND_REACH_EDGE = /\b(?:lock(?:ed)?|lockpick|trap|steal|pickpocket|unnoticed|without (?:being )?(?:seen|noticed)|attack|hit|punch|slap|strike|stab|choke|grapple|rat|rats|creature|monster|goblin|spider|snake|heavy|boulder|statue|body)\b/i;

export function plainSpellUse(slug: string, action: string, ctx: PlainUseCtx): PlainSpellUse | null {
  const a = String(action ?? "");
  switch (slug) {
    case "mage-hand": {
      // Reaching into a chute / hole / container for something unseen (round 5): nothing resists, so no roll —
      // the hand brings up what's there if it's an object of 10 lb or less; the DM says what it touches.
      if (has(MAGE_HAND_REACH, a) && !has(MAGE_HAND_REACH_EDGE, a)) {
        return {
          slug,
          text: `${ctx.casterName}'s spectral hand reaches in — no roll needed, nothing is resisting. If what's there is an object of 10 pounds or less, the hand brings it up; a creature, or anything heavier, can't be lifted, and the hand just feels it (the DM says what it touches). Mage Hand (range 30 ft) can't attack or activate magic items.`,
        };
      }
      if (!has(MAGE_HAND_PLAIN, a) || has(MAGE_HAND_EDGE, a)) return null;
      return {
        slug,
        text: `${ctx.casterName}'s spectral hand does it — no roll needed. Mage Hand (range 30 ft, 1 minute) can manipulate an object, open an unlocked door or container, stow or retrieve an item, or pour out a vial. It can't attack, activate magic items, or carry more than 10 pounds.`,
      };
    }
    case "guidance": {
      const who = namedAlly(a, ctx) ?? (/\b(myself|me)\b/i.test(a) ? ctx.casterName : "the creature they touch");
      return {
        slug,
        text: `${ctx.casterName} casts Guidance (a cleric/druid cantrip, touch, Concentration up to 1 minute) on ${who}. Before the spell ends, ${who} may roll a d4 and add it to one ability check of their choice. No roll is needed to cast it.`,
      };
    }
    case "healing-word":
    case "cure-wounds": {
      const mod = Math.max(-5, Math.min(10, Math.round(Number(ctx.spellMod ?? 0)) || 0));
      const lvl = Math.max(1, ctx.castLevel ?? 1);
      const die = slug === "healing-word" ? "d4" : "d8";
      const expr = `${lvl}${die}${mod ? fmt(mod) : ""}`;
      const who = namedAlly(a, ctx) ?? ctx.casterName;
      const how = slug === "healing-word" ? "Healing Word (bonus action, range 60 ft)" : "Cure Wounds (action, touch)";
      return {
        slug,
        text: `${how}: ${who} regains ${expr} hit points. It only restores hit points — it has no other effect (no calming, no light, no protection).`,
        roll: { expr, label: `${slug === "healing-word" ? "Healing Word" : "Cure Wounds"} on ${who}` },
        healTarget: who,
      };
    }
    case "light": {
      // The 2014 Light save applies only to an object held or worn by a hostile creature.
      if (/\b(enemy|enemies|foe|hostile|goblin|bandit|cultist|monster|its|their|his|her)\b[^.]{0,30}\b(sword|weapon|shield|armou?r|torch|cloak|helm(?:et)?|blade|eyes?)\b/i.test(a)) return null;
      return {
        slug,
        text: `${ctx.casterName} casts Light on one object no larger than 10 feet: it sheds bright light in a 20-foot radius and dim light for another 20 feet for 1 hour (no Concentration; casting it again ends the earlier one). No save — that only applies to an object held or worn by a hostile creature. It doesn't blind or harm anyone.`,
      };
    }
    case "sleep": {
      const lvl = Math.max(1, ctx.castLevel ?? 1);
      const dice = 5 + 2 * (lvl - 1);
      return {
        slug,
        text: `Sleep (range 90 ft, 20-foot radius): roll ${dice}d8 — that many hit points of creatures fall unconscious, starting with the lowest current hit points, each creature's HP subtracted before the next. Undead and creatures immune to being charmed aren't affected. No saving throw.`,
        roll: { expr: `${dice}d8`, label: "Sleep — hit points of creatures that fall asleep" },
      };
    }
    case "shield-of-faith": {
      const who = namedAlly(a, ctx) ?? ctx.casterName;
      return { slug, text: `${ctx.casterName} casts Shield of Faith (bonus action, range 60 ft) on ${who}: +2 AC while ${ctx.casterName} concentrates, up to 10 minutes.` };
    }
    default:
      return null;
  }
}

/** Roll the spell's dice; the result line replaces the "roll …" wording with the total. */
export function rollPlainUse(p: PlainSpellUse, rng?: () => number): { use: PlainSpellUse; total: number; dice: number[] } | null {
  if (!p.roll) return null;
  const r = rollDice(p.roll.expr, rng);
  const text =
    p.slug === "sleep"
      ? p.text.replace(/roll (\d+d8) — that many hit points/, `${p.roll.expr} rolled ${r.total} (${r.rolls.join(", ")}) — ${r.total} hit points`)
      : p.text.replace(p.roll.expr + " hit points", `${r.total} hit points (${p.roll.expr}: ${r.rolls.join(", ")})`);
  return { use: { ...p, text }, total: r.total, dice: r.rolls };
}

/** Paraphrases beginners use for a spell's name ("my magic hand" = Mage Hand). */
const ALIASES: [RegExp, string][] = [
  [/\b(?:magic|magical|spectral|ghostly|ghost|floaty|floating|spell)\s+hand\b/i, "Mage Hand"],
  [/\bmagic missiles?\b/i, "Magic Missile"],
  [/\bfire\s*bolts?\b/i, "Fire Bolt"],
  [/\bholy\s+(?:fire|flame)\s+(?:spell|cantrip)\b/i, "Sacred Flame"],
];
/** The action with paraphrased spell names rewritten to the SRD name (only for matching; never shown). */
export function canonicalSpellNames(action: string): string {
  // "healing-word", "cure_wounds" (round 4): spell names typed like slugs are the spell.
  let s = String(action ?? "").replace(/\b([a-z]+)[-_]([a-z]+)\b/gi, "$1 $2");
  for (const [re, name] of ALIASES) if (!new RegExp(`\\b${name}\\b`, "i").test(s)) s = s.replace(re, name);
  return s;
}
