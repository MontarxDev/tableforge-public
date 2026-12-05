/**
 * New-player rule help: a curated list of rule terms worth auto-linking, plus
 * a tokenizer that finds rule terms / conditions / spells / items in free text.
 * The `short` blurbs are our own plain-language summaries (not SRD text); the
 * official SRD text is fetched from the campaign catalog when a term is opened.
 */

export type TermKind = "rule" | "condition" | "spell" | "item";

export type GlossaryTerm = {
  term: string;
  aliases?: string[];
  short: string;
  /** Rules-index title to resolve (defaults to `term`). */
  ruleTitle?: string;
};

export const GLOSSARY: GlossaryTerm[] = [
  { term: "Advantage", short: "Roll two d20s and use the higher result." },
  { term: "Disadvantage", short: "Roll two d20s and use the lower result." },
  { term: "Ability Check", aliases: ["ability checks", "check"], short: "Roll a d20 + an ability modifier (+ proficiency if a skill applies) to beat a DC." },
  { term: "Saving Throw", aliases: ["saving throws", "save"], short: "A d20 roll to resist a spell, trap, or effect. Add the ability modifier (+ proficiency if proficient)." },
  { term: "Attack Roll", aliases: ["attack rolls"], short: "d20 + modifier; if the total equals or beats the target's Armor Class, you hit." },
  { term: "Armor Class", aliases: ["AC"], short: "How hard you are to hit. Attack rolls must meet or beat it." },
  { term: "Difficulty Class", aliases: ["DC"], short: "The number a check or save has to meet or beat to succeed." },
  { term: "Hit Points", aliases: ["HP", "hit point"], short: "How much damage you can take before falling unconscious." },
  { term: "Temporary Hit Points", aliases: ["temp HP"], short: "A buffer of extra HP that's lost first and doesn't stack." },
  { term: "Initiative", short: "A Dexterity check at the start of combat that sets the turn order." },
  { term: "Proficiency Bonus", aliases: ["proficiency"], short: "A bonus (+2 at level 1) added to things you're trained in." },
  { term: "Action", aliases: ["actions"], short: "The main thing you do on your turn: attack, cast a spell, Dash, Dodge, Help, Hide…" },
  { term: "Bonus Action", aliases: ["bonus actions"], short: "An extra quick action you get only when a feature or spell says so; one per turn." },
  { term: "Reaction", aliases: ["reactions"], short: "An instant response to a trigger, even on someone else's turn; one per round." },
  { term: "Opportunity Attack", aliases: ["opportunity attacks"], short: "A reaction attack when an enemy leaves your reach without Disengaging." },
  { term: "Concentration", short: "Some spells last only while you concentrate; damage can break it (Constitution save)." },
  { term: "Ritual", aliases: ["rituals"], short: "Cast a Ritual-tagged spell without a slot by taking 10 extra minutes." },
  { term: "Cantrip", aliases: ["cantrips"], short: "A level 0 spell you can cast as often as you like." },
  { term: "Spell Slot", aliases: ["spell slots", "slot"], short: "Your fuel for leveled spells. Casting spends one; a Long Rest restores them." },
  { term: "Short Rest", aliases: ["short rests"], short: "About an hour of downtime: spend Hit Dice to heal; some features recharge." },
  { term: "Long Rest", aliases: ["long rests"], short: "About 8 hours: regain all HP and spell slots." },
  { term: "Critical Hit", aliases: ["critical", "crit"], short: "A natural 20 on an attack hits, and you roll the attack's damage dice twice." },
  { term: "Death Saving Throw", aliases: ["death saves", "death saving throws", "death save"], short: "At 0 HP, roll a d20 each turn: 10+ is a success. Three successes stabilize you; three failures and you die." },
  { term: "Hit Point Dice", aliases: ["Hit Dice", "Hit Die"], short: "Dice you spend on a Short Rest to recover HP." },
  { term: "Heroic Inspiration", aliases: ["Inspiration"], short: "Spend it to reroll one die; you have to use the new roll." },
  { term: "Cover", aliases: ["half cover", "three-quarters cover", "total cover"], short: "Things in the way give +2 or +5 to AC and Dex saves, or block targeting entirely." },
  { term: "Difficult Terrain", short: "Each foot of movement costs 1 extra foot." },
  { term: "Grapple", aliases: ["grappled", "grappling"], short: "Grab a creature: it becomes Grappled (Speed 0) until it escapes." },
  { term: "Shove", short: "Push a creature 5 feet away or knock it Prone instead of dealing damage." },
  { term: "Dash", short: "Action: gain extra movement equal to your Speed this turn." },
  { term: "Disengage", short: "Action: your movement doesn't provoke Opportunity Attacks this turn." },
  { term: "Dodge", short: "Action: attacks against you have Disadvantage, and you get Advantage on Dex saves." },
  { term: "Help", ruleTitle: "Help [Action]", short: "Action: give an ally Advantage on their next check or attack." },
  { term: "Hide", ruleTitle: "Hide [Action]", short: "Action: make a Stealth check to become hidden (Invisible) while you're out of sight." },
  { term: "Ready", ruleTitle: "Ready [Action]", short: "Action: prepare a response to a trigger you choose; it uses your Reaction." },
  { term: "Search", ruleTitle: "Search [Action]", short: "Action: use Wisdom (Perception, Insight, Medicine…) to notice something." },
  { term: "Study", ruleTitle: "Study [Action]", short: "Action: use Intelligence (Arcana, History, Investigation…) to recall or analyze." },
  { term: "Influence", ruleTitle: "Influence [Action]", short: "Action: try to sway a creature with Charisma (or Wisdom for Animal Handling)." },
  { term: "Surprise", aliases: ["surprised"], short: "If you're caught off guard, you roll Initiative with Disadvantage." },
  { term: "Bloodied", short: "At or below half your Hit Points; some effects care about it." },
  { term: "Resistance", aliases: ["resistant"], short: "You take half damage of that type." },
  { term: "Vulnerability", aliases: ["vulnerable"], short: "You take double damage of that type." },
  { term: "Immunity", aliases: ["immune"], short: "You take no damage, or ignore that condition." },
  { term: "Darkvision", short: "You see in dim light as if it were bright and in darkness as if it were dim, in shades of gray." },
  { term: "Passive Perception", short: "10 + your Perception bonus: how much you notice without trying." },
  { term: "Spell Attack", aliases: ["spell attacks", "spell attack roll"], short: "d20 + your spellcasting ability modifier + proficiency bonus, against the target's Armor Class." },
  { term: "Melee Attack", aliases: ["melee attacks", "melee weapon attack"], short: "An attack within reach, usually 5 feet, with a weapon or an unarmed strike." },
  { term: "Ranged Attack", aliases: ["ranged attacks", "ranged weapon attack"], short: "An attack at a distance; being within 5 feet of an enemy gives you Disadvantage on the roll." },
  { term: "Attunement", aliases: ["attune", "attuned"], short: "A short rest spent bonding with a magic item. You can be attuned to at most three at a time." },
  { term: "Spellcasting Ability", aliases: ["spellcasting ability modifier"], short: "The ability your class uses for spell attack rolls and save DCs: Intelligence, Wisdom, or Charisma." },
  // Damage types — matched as "fire damage" so a campfire in narration isn't linked.
  { term: "Acid damage", aliases: ["acid damage"], short: "Corrosive damage; some creatures resist or ignore it." },
  { term: "Bludgeoning damage", aliases: ["bludgeoning damage"], short: "Bashing damage from hammers, falls, and many unarmed strikes." },
  { term: "Cold damage", aliases: ["cold damage"], short: "Freezing damage from ice, winter magic, and similar effects." },
  { term: "Fire damage", aliases: ["fire damage"], short: "Burning damage from flames, lava, and many evocation spells." },
  { term: "Force damage", aliases: ["force damage"], short: "Pure magical energy; very few creatures are resistant to it." },
  { term: "Lightning damage", aliases: ["lightning damage"], short: "Electrical damage from storms and shock spells." },
  { term: "Necrotic damage", aliases: ["necrotic damage"], short: "Deathly damage that withers body and soul." },
  { term: "Piercing damage", aliases: ["piercing damage"], short: "Puncturing damage from arrows, spears, and fangs." },
  { term: "Poison damage", aliases: ["poison damage"], short: "Toxic damage from venom, gas, and some weapons." },
  { term: "Psychic damage", aliases: ["psychic damage"], short: "Damage to the mind, from telepathy and fear effects." },
  { term: "Radiant damage", aliases: ["radiant damage"], short: "Searing holy or celestial light." },
  { term: "Slashing damage", aliases: ["slashing damage"], short: "Cutting damage from swords, axes, and claws." },
  { term: "Thunder damage", aliases: ["thunder damage"], short: "Concussive sound, which can be heard far away." },
  // Spell schools
  { term: "Abjuration", short: "A school of magic that protects, blocks, and banishes." },
  { term: "Conjuration", short: "A school of magic that transports creatures and objects, or creates them." },
  { term: "Divination", short: "A school of magic that finds hidden knowledge, scrying, and foresight." },
  { term: "Enchantment", short: "A school of magic that influences minds — charm, fear, and command." },
  { term: "Evocation", short: "A school of magic that channels raw energy: fireballs, healing, and lightning." },
  { term: "Illusion", short: "A school of magic that deceives the senses with images, sounds, and shadows." },
  { term: "Necromancy", short: "A school of magic that manipulates life and death." },
  { term: "Transmutation", short: "A school of magic that changes creatures or objects — enlarge, fly, shape stone." },
];

export const SKILL_ABILITY: Record<string, "str" | "dex" | "con" | "int" | "wis" | "cha"> = {
  Acrobatics: "dex",
  "Animal Handling": "wis",
  Arcana: "int",
  Athletics: "str",
  Deception: "cha",
  History: "int",
  Insight: "wis",
  Intimidation: "cha",
  Investigation: "int",
  Medicine: "wis",
  Nature: "int",
  Perception: "wis",
  Performance: "cha",
  Persuasion: "cha",
  Religion: "int",
  "Sleight of Hand": "dex",
  Stealth: "dex",
  Survival: "wis",
};

export const ABILITY_NAMES: Record<string, string> = {
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma",
};

export function modOf(score: number | undefined | null): number {
  return Math.floor(((score ?? 10) - 10) / 2);
}

export function profBonusFor(level: number | undefined): number {
  return 2 + Math.floor((Math.max(1, level ?? 1) - 1) / 4);
}

export function fmtMod(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

type SheetLike = {
  abilities?: Record<string, number>;
  level?: number;
  proficiencyBonus?: number;
  skills?: string[];
  savingThrows?: string[];
};

export function skillBonus(sheet: SheetLike, skill: string): { bonus: number; proficient: boolean; ability: string } {
  const ability = SKILL_ABILITY[skill] ?? "int";
  const proficient = (sheet.skills ?? []).some((s) => s.toLowerCase() === skill.toLowerCase());
  const expert = proficient && ((sheet as any).expertise ?? []).some((s: string) => s.toLowerCase() === skill.toLowerCase());
  const pb = sheet.proficiencyBonus ?? profBonusFor(sheet.level);
  return { ability, proficient, bonus: modOf(sheet.abilities?.[ability]) + (proficient ? pb * (expert ? 2 : 1) : 0) };
}

export function saveBonus(sheet: SheetLike, ability: string, classSaves: string[] = []): { bonus: number; proficient: boolean } {
  const saves = (sheet.savingThrows?.length ? sheet.savingThrows : classSaves).map((s) => s.toLowerCase().slice(0, 3));
  const proficient = saves.includes(ability);
  const pb = sheet.proficiencyBonus ?? profBonusFor(sheet.level);
  return { proficient, bonus: modOf(sheet.abilities?.[ability]) + (proficient ? pb : 0) };
}

/** A linkable phrase: what to match in text and what it resolves to. */
export type LinkEntry = { phrase: string; kind: TermKind; key: string; caseSensitive?: boolean };

export type TextSegment = string | { text: string; kind: TermKind; key: string };

/** Build link entries for the glossary + catalog names (conditions/spells/items). */
export function buildLinkEntries(opts: {
  conditions?: { slug: string; name: string }[];
  spells?: { slug: string; name: string }[];
  items?: { slug: string; name: string }[];
}): LinkEntry[] {
  const out: LinkEntry[] = [];
  for (const g of GLOSSARY) {
    out.push({ phrase: g.term, kind: "rule", key: g.term });
    for (const a of g.aliases ?? []) {
      // Very short aliases (AC, DC, HP, save, check, slot, crit) only link when written exactly.
      const exact = a.length <= 5 || a === a.toUpperCase();
      out.push({ phrase: a, kind: "rule", key: g.term, caseSensitive: exact });
    }
  }
  for (const c of opts.conditions ?? []) out.push({ phrase: c.name, kind: "condition", key: c.slug });
  // Single-word spell/item names (Light, Shield, Rope…) are common English words: link only when Capitalized.
  for (const s of opts.spells ?? []) out.push({ phrase: s.name, kind: "spell", key: s.slug, caseSensitive: !/\s/.test(s.name) });
  for (const i of opts.items ?? []) out.push({ phrase: i.name, kind: "item", key: i.slug, caseSensitive: true });
  // Drop generic aliases that create noise in narration.
  return out.filter((e) => !["save", "check", "slot", "proficiency", "actions", "Action", "critical", "immune", "resistant", "vulnerable"].includes(e.phrase));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export type Linker = { entries: LinkEntry[]; re: RegExp | null; lookup: Map<string, LinkEntry[]> };

export function createLinker(entries: LinkEntry[]): Linker {
  const lookup = new Map<string, LinkEntry[]>();
  for (const e of entries) {
    const k = e.phrase.toLowerCase();
    const arr = lookup.get(k) ?? [];
    arr.push(e);
    lookup.set(k, arr);
  }
  const phrases = [...lookup.keys()].sort((a, b) => b.length - a.length).map(escapeRe);
  const re = phrases.length ? new RegExp(`(?<![\\w'])(${phrases.join("|")})(?![\\w'])`, "gi") : null;
  return { entries, re, lookup };
}

const KIND_RANK: Record<TermKind, number> = { condition: 0, rule: 1, spell: 2, item: 3 };

/**
 * Split text into plain strings and linked terms. Longest phrase wins; each key is
 * linked at most `maxPerKey` times per text so narration doesn't turn into a sea of links.
 */
export function linkify(text: string, linker: Linker, maxPerKey = 1, omit: Iterable<string> = []): TextSegment[] {
  if (!linker.re || !text) return [text];
  const out: TextSegment[] = [];
  const used = new Map<string, number>();
  const skipped = new Set([...omit].map((s) => s.toLowerCase()));
  let last = 0;
  linker.re.lastIndex = 0;
  for (let m = linker.re.exec(text); m; m = linker.re.exec(text)) {
    const word = m[1];
    const cands = (linker.lookup.get(word.toLowerCase()) ?? []).filter((e) => !e.caseSensitive || e.phrase === word);
    if (!cands.length) continue;
    // A Capitalized single word at the start of a sentence is probably just a word ("Light spills…").
    if (!/\s/.test(word) && cands.every((c) => c.caseSensitive && c.kind !== "rule")) {
      const before = text.slice(0, m.index).trimEnd();
      if (!before || /[.!?:"“]$/.test(before)) continue;
    }
    const best = [...cands].sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind])[0];
    if (skipped.has(best.key.toLowerCase()) || skipped.has(`${best.kind}:${best.key}`.toLowerCase())) continue;
    const k = `${best.kind}:${best.key}`;
    if ((used.get(k) ?? 0) >= maxPerKey) continue;
    used.set(k, (used.get(k) ?? 0) + 1);
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push({ text: word, kind: best.kind, key: best.key });
    last = m.index + word.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function glossaryEntry(term: string): GlossaryTerm | undefined {
  const t = term.toLowerCase();
  return GLOSSARY.find((g) => g.term.toLowerCase() === t || (g.aliases ?? []).some((a) => a.toLowerCase() === t));
}

export type RollMode = "normal" | "advantage" | "disadvantage";

/** d20 + modifier with optional Advantage/Disadvantage (two d20s, keep higher/lower). */
export function rollD20(modifier: number, mode: RollMode = "normal", rng: () => number = Math.random) {
  const d = () => 1 + Math.floor(rng() * 20);
  const dice = mode === "normal" ? [d()] : [d(), d()];
  const kept = mode === "advantage" ? Math.max(...dice) : mode === "disadvantage" ? Math.min(...dice) : dice[0];
  return { dice, kept, modifier, total: kept + modifier, mode, nat20: kept === 20, nat1: kept === 1 };
}
