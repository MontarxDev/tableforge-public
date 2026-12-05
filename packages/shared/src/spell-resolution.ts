/**
 * One resolution record for every SRD spell. Combat math reuses spellMechanics.
 * Spells with no attack, save, damage, or healing still resolve: the slot, the
 * components, concentration, and a short narration of the effect.
 */
import type { SpellEntity } from "./spellbook";
import { spellBeamCount, spellMechanics } from "./spellbook";

export type SpellGroup =
  | "missile"
  | "attack"
  | "save-damage"
  | "save-condition"
  | "auto-damage"
  | "healing"
  | "choice"
  | "buff"
  | "summon"
  | "zone"
  | "utility";

const CONDITIONS = ["blinded", "charmed", "deafened", "frightened", "grappled", "incapacitated", "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained", "stunned", "unconscious"];
const TYPES = "Acid|Bludgeoning|Cold|Fire|Force|Lightning|Necrotic|Piercing|Poison|Psychic|Radiant|Slashing|Thunder";

export function spellComponents(spell: SpellEntity): string {
  const c = spell.data?.components;
  if (Array.isArray(c) && c.length) return c.filter(Boolean).join(", ");
  return "none";
}

function sentences(body: string): string[] {
  return body.split(/(?<=[.!?])\s+/);
}

/** A sentence that ends a condition, not one that merely lasts until the spell ends. */
function endsConditions(sentence: string): boolean {
  return /\b(?:ends the|condition ends|conditions end|are removed|is removed|cures?)\b/i.test(sentence);
}

export function spellConditionNames(body: string): string[] {
  const out: string[] = [];
  for (const sentence of sentences(body)) {
    if (endsConditions(sentence)) continue;
    for (const n of CONDITIONS) {
      const re = new RegExp(`\\b(?:have|has|gains?|becomes?)\\s+(?:the\\s+)?(?:[\\w,]+\\s+){0,8}${n}\\b`, "i");
      if (re.test(sentence) && !out.includes(n)) out.push(n);
    }
  }
  return out;
}

export function spellEndedConditions(body: string): string[] {
  const out: string[] = [];
  for (const sentence of sentences(body)) {
    if (!endsConditions(sentence)) continue;
    for (const n of CONDITIONS) {
      if (new RegExp(`\\b${n}\\b`, "i").test(sentence) && !out.includes(n)) out.push(n);
    }
  }
  return out;
}

function narrationOf(spell: SpellEntity): string {
  const text = String(spell.textMarkdown ?? "");
  const after = text.split(/\*\*Duration:\*\*[^\n]*/i)[1] ?? text;
  const sentence = after.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/)[0] ?? spell.name;
  return sentence.replace(/^#+\s*/, "").slice(0, 180);
}

function addDice(base: string, n: number, sides: number): string {
  const m = base.replace(/\s+/g, "").match(/^(\d+)d(\d+)(.*)$/i);
  if (!m || Number(m[2]) !== sides) return base;
  return `${Number(m[1]) + n}d${m[2]}${m[3] ?? ""}`;
}

export type SpellResolution = ReturnType<typeof spellMechanics> & {
  group: SpellGroup;
  conditions: string[];
  /** Spell-slug tag for a buff or debuff that is not an SRD condition (bless, haste). */
  tag: string | null;
  /** Conditions the spell ends (Heal, Power Word Heal). */
  ends: string[];
  repeatSave: boolean;
  /** Rounds a non-concentration condition lasts. 1 means "end of its next turn". */
  conditionRounds: number;
  until: "instant" | "end" | "start" | "concentration" | "save";
  ongoing: { dice: string; type: string; when: "start" | "end"; rounds: number } | null;
  choices: { id: string; label: string }[] | null;
  narration: string;
  components: string;
  /** Immediate temporary hit points, as a dice expression. */
  temp: string | null;
  /** Aid's increase to current and maximum hit points. */
  aid: number | null;
  /** The spell sets base AC to 13 + Dexterity while the target wears no armor. */
  mageArmor: boolean;
  /** On a hit, the caster regains half the damage dealt. */
  drain: boolean;
  /** A healing pool divided across the chosen targets (Mass Heal). */
  pool: number | null;
  /** Damage the caster can deal again on a later turn by spending the named action. */
  repeat: { dice: string; type: string; slot: "bonus" | "action" } | null;
  /** Save and damage for a creature in the area at the named time, or when it enters. */
  zoneTick: { when: "start" | "end"; enter: boolean; save: string | null; damage: string; type: string | null; half: boolean } | null;
  targeting: SpellTargeting;
};

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

export type SpellTargeting = {
  /** Creatures the caster may choose. Null when the spell is an area (everyone in it) or has no cap. */
  limit: number | null;
  /** Range is Self and the spell is not an area measured from the caster. */
  selfOnly: boolean;
  willing: boolean;
  /** The text requires a creature the caster can see. */
  see: boolean;
  rangeFt: number;
  touch: boolean;
  /** Darts, rays, or beams that can be split among the chosen creatures. */
  volley: { count: number; noun: "dart" | "ray" | "beam" } | null;
  /** Hits every creature in the area, including allies. */
  area: boolean;
  /** Extra creatures (or shots) gained per slot level above the spell's level. */
  extraPerSlot: number;
};

function wordCount(raw: string): number | null {
  const s = raw.toLowerCase();
  if (/^\d+$/.test(s)) return Number(s);
  return NUMBER_WORDS[s] ?? null;
}

/** How many creatures a spell can affect, read from its text and the slot it is cast at. */
export function spellTargeting(spell: SpellEntity, castLevel?: number, casterLevel?: number): SpellTargeting {
  const text = String(spell.textMarkdown ?? "");
  const parts = text.split(/\*{0,2}(?:Using a Higher-Level Spell Slot|At Higher Levels|Cantrip Upgrade)\.\*{0,2}/i);
  const body = parts[0] ?? text;
  const upcast = parts.slice(1).join(" ");
  const range = String(spell.data?.range ?? "");
  const self = /^self\b/i.test(range);
  const paren = /\(([^)]*)\)/.exec(range)?.[1] ?? "";
  const selfArea = self && /\d/.test(paren);
  const touch = /^touch\b/i.test(range);
  const ft = range.match(/(\d[\d,]*)\s*(?:feet|foot|ft)/i);
  const mile = range.match(/(\d+)\s*mile/i);
  const rangeFt = self && !selfArea ? 0 : touch ? 5 : ft ? Number(ft[1].replace(/,/g, "")) : mile ? Number(mile[1]) * 5280 : 30;
  const areaShape = Boolean(spell.data?.areaOfEffect?.type) || /\b\d+-foot(?:-radius|-diameter)? (?:sphere|cube|cone|cylinder|line|emanation)\b/i.test(body);
  const see = /\byou can see\b/i.test(body);
  const willing = /\bwilling creature\b/i.test(body);
  const upTo = body.match(/\bup to ([a-z]+|\d+) (?:willing )?(?:creatures|humanoids|beasts|targets)\b/i);
  const one = !upTo && /\b(?:choose|target) (?:a|one) |\b(?:a|one) willing creature\b|\ba creature of your choice\b|\bone willing creature\b|\bchoose a humanoid\b|\byou bless up to\b/i.test(body);
  let limit: number | null = upTo ? wordCount(upTo[1]) : !areaShape && one ? 1 : null;
  const lvl = Number(spell.data?.level ?? 0);
  const cl = castLevel ?? lvl;
  const extraCreature = upcast.match(/one additional (?:creature|target|humanoid|beast) for each spell slot level above (\d+)/i);
  let extraPerSlot = 0;
  if (limit != null && extraCreature) {
    extraPerSlot = 1;
    const above = Number(extraCreature[1]);
    if (cl > above) limit += cl - above;
  }
  let volley: SpellTargeting["volley"] = null;
  const hurled = body.match(/\b(?:create|creates|hurl|hurls) ([a-z]+|\d+) (?:glowing |fiery |crackling )?(darts|rays|beams)\b/i);
  if (hurled) {
    const n = wordCount(hurled[1]);
    const noun = hurled[2].toLowerCase().replace(/s$/, "") as "dart" | "ray" | "beam";
    if (n) volley = { count: n, noun };
  }
  if (/two beams at level 5/i.test(text)) volley = { count: spellBeamCount(text, casterLevel ?? 1), noun: "beam" };
  const extraShot = upcast.match(/one (?:more|additional) (dart|ray|beam)/i);
  const aboveShot = upcast.match(/spell slot level above (\d+)/i);
  if (volley && extraShot && aboveShot) {
    extraPerSlot = 1;
    const above = Number(aboveShot[1]);
    if (cl > above) volley = { ...volley, count: volley.count + (cl - above) };
  }
  if (volley) limit = volley.count;
  const selfOnly = self && !selfArea && !areaShape && !volley;
  if (selfOnly) limit = 1;
  return {
    limit,
    selfOnly,
    willing,
    see,
    rangeFt,
    touch,
    volley,
    area: areaShape && !volley && (upTo == null),
    extraPerSlot,
  };
}

/** Clear error when the chosen list is longer than the spell allows. Does not add the caster. */
export function spellTargetError(spellName: string, rule: SpellTargeting, targetIds: string[], casterId?: string): string | null {
  const ids = targetIds.filter(Boolean);
  const unique = [...new Set(ids)];
  if (rule.selfOnly && casterId && unique.some((id) => id !== casterId)) return `${spellName} only affects the caster`;
  if (rule.volley) {
    const noun = rule.volley.count === 1 ? rule.volley.noun : `${rule.volley.noun}s`;
    if (unique.length > rule.volley.count) return `${spellName} has ${rule.volley.count} ${noun} — ${unique.length} targets is over the limit`;
    if (ids.length > rule.volley.count) return `${spellName} has ${rule.volley.count} ${noun} — ${ids.length} assignments is over the limit`;
    return null;
  }
  if (rule.limit != null && unique.length > rule.limit) {
    return `${spellName} can target up to ${rule.limit} creature${rule.limit === 1 ? "" : "s"} (${unique.length} chosen)`;
  }
  return null;
}

/** How many darts, rays, or beams land on each chosen id. One id takes all of them. Repeats assign each shot. */
export function assignVolley(targetIds: string[], count: number): Map<string, number> {
  const list = targetIds.filter(Boolean);
  const out = new Map<string, number>();
  if (!list.length || count <= 0) return out;
  if (list.length === 1) {
    out.set(list[0]!, count);
    return out;
  }
  if (list.length === count || list.some((id, i) => list.indexOf(id) !== i)) {
    for (const id of list.slice(0, count)) out.set(id, (out.get(id) ?? 0) + 1);
    return out;
  }
  for (let i = 0; i < count; i++) {
    const id = list[i % list.length]!;
    out.set(id, (out.get(id) ?? 0) + 1);
  }
  return out;
}

export function spellResolution(spell: SpellEntity, castLevel?: number, profile?: { level: number; abilityMod?: number }): SpellResolution {
  const lvl = Number(spell.data?.level ?? 0);
  const cl = castLevel ?? lvl;
  const parsed = spellMechanics(spell, cl, profile);
  const text = String(spell.textMarkdown ?? "");
  const body = text.split(/\*{0,2}(?:Using a Higher-Level Spell Slot|At Higher Levels|Cantrip Upgrade)\.\*{0,2}/)[0] ?? text;
  const flatHeal = body.match(/current Hit Points increase by (\d+)/i);
  const aidBase = body.match(/Hit Point maximum and current Hit Points increase by (\d+)/i);
  let aid = aidBase ? Number(aidBase[1]) : null;
  const aidUp = (parsed.upcast ?? "").match(/increase by (\d+) for each spell slot level above (\d+)/i);
  if (aid != null && aidUp && cl > lvl) aid += Number(aidUp[1]) * (cl - Number(aidUp[2]));
  const mech = { ...parsed, heal: aid != null ? String(aid) : parsed.heal ?? (flatHeal ? flatHeal[1] : null) };
  const conditions = spellConditionNames(body);
  const ends = spellEndedConditions(body);
  const repeatSave = /repeat(?:s)? the sav|at the end of each of its turns/i.test(body) && Boolean(mech.save || conditions.length);
  const endNext = /until the end of its next turn/i.test(body);
  const startNext = /until the start of (?:its|your) next turn/i.test(body);
  const conc = Boolean(spell.data?.concentration);
  const until: SpellResolution["until"] = repeatSave ? "save" : endNext ? "end" : startNext ? "start" : conc ? "concentration" : conditions.length ? "end" : "instant";
  const conditionRounds = endNext || startNext ? 1 : 10;

  let ongoing: SpellResolution["ongoing"] = null;
  const om = body.match(new RegExp(`(\\d+d\\d+)\\s+(${TYPES})\\s+damage at the (start|end) of (its next turn|each of its turns)`, "i"));
  if (om) {
    let dice = om[1].toLowerCase();
    const up = mech.upcast ?? "";
    const inc = up.match(/increases by (\d+)d(\d+)/i);
    if (inc && /both|later/i.test(up) && cl > lvl) dice = addDice(dice, Number(inc[1]) * (cl - lvl), Number(inc[2]));
    ongoing = { dice, type: om[2].toLowerCase(), when: om[3].toLowerCase() === "start" ? "start" : "end", rounds: /next turn/i.test(om[4]) ? 1 : 10 };
  }
  const healTick = body.match(/regains? (\d+) Hit Points? at the (start|end) of each of its turns/i);
  if (!ongoing && healTick) ongoing = { dice: healTick[1], type: "healing", when: healTick[2].toLowerCase() === "start" ? "start" : "end", rounds: 10 };
  if (!ongoing && /Temporary Hit Points equal to your spellcasting ability modifier at the start of each of its turns/i.test(body)) {
    const mod = Math.max(0, profile?.abilityMod ?? 0);
    if (mod > 0) ongoing = { dice: String(mod), type: "temp", when: "start", rounds: 10 };
  }

  let temp: string | null = null;
  const tempDice = body.match(/gain (\d+)d(\d+)(?:\s*\+\s*(\d+))? Temporary Hit Points/i);
  if (tempDice) {
    const extra = (mech.upcast ?? "").match(/(\d+) additional Temporary Hit Points for each spell slot level above (\d+)/i);
    const flat = Number(tempDice[3] ?? 0) + (extra && cl > lvl ? Number(extra[1]) * (cl - Number(extra[2])) : 0);
    temp = `${tempDice[1]}d${tempDice[2]}${flat ? `+${flat}` : ""}`;
  }
  const poolM = body.match(/restore up to (\d+) Hit Points, divided/i);
  const pool = poolM ? Number(poolM[1]) : null;
  const repeatAgain = mech.damage && /Bonus Action on each of your later turns to deal this damage again/i.test(body)
    ? { dice: String(mech.damage).replace(/\s+/g, ""), type: String(mech.damageType ?? "fire"), slot: "bonus" as const }
    : null;
  const repeatAuto = body.match(/Bonus Action to deal (\d+d\d+) (\w+) damage to the target automatically/i);
  const repeat = repeatAgain ?? (repeatAuto ? { dice: repeatAuto[1].toLowerCase(), type: repeatAuto[2].toLowerCase(), slot: "bonus" as const } : null);
  const withinEnd = body.match(/ends its turn within (\d+) feet/i);
  const zoneWhen = /ends its turn there/i.test(body) || withinEnd ? "end" as const : /starts its turn (?:there|within|in)/i.test(body) ? "start" as const : null;
  const zoneTick = zoneWhen && mech.damage
    ? { when: zoneWhen, enter: /enters (?:the|its|a space)/i.test(body), save: mech.save, damage: String(mech.damage).replace(/\s+/g, ""), type: mech.damageType, half: /half as much damage|half damage/i.test(body) }
    : null;
  // Flaming Sphere deals its damage only when a creature ends its turn nearby or the sphere rams it.
  const zoneOnly = Boolean(withinEnd) && !/appears/i.test(body);
  const castSave = zoneOnly ? null : mech.save;
  const castDamage = zoneOnly ? null : mech.damage;

  const choices = mech.heal && mech.damage ? [{ id: "healing", label: "Healing" }, { id: "searing", label: "Searing" }] : null;
  const summon = /^(summon-|conjure-|animate-dead|animate-objects|find-familiar|find-steed|unseen-servant|tiny-servant|create-undead|danse-macabre)/.test(spell.slug)
    || (/\b(?:summon|conjure)\b/i.test(body) && /\b(?:creature|spirit|beast|fey|fiend|elemental|undead|demon|celestial)\b/i.test(body));
  const zoneText = /\b\d+-foot(?:-radius|-diameter)? (?:sphere|cube|cylinder|line|emanation|cone)\b/i.test(body)
    || (/\b(?:sphere|cube|cylinder|emanation)\b/i.test(body) && /\b(?:for the duration|spreads from|springs into existence)\b/i.test(body));
  const zone = !mech.attack && !castDamage && !mech.heal && !castSave && (Boolean(spell.data?.areaOfEffect) || zoneText);

  let group: SpellGroup = "utility";
  if (spell.slug === "magic-missile") group = "missile";
  else if (choices) group = "choice";
  else if (mech.attack) group = "attack";
  else if (castSave && castDamage) group = "save-damage";
  else if (castSave && (conditions.length || repeatSave)) group = "save-condition";
  else if (castSave) group = "save-condition";
  else if (mech.heal) group = "healing";
  else if (castDamage) group = "auto-damage";
  else if (conditions.length) group = "buff";
  else if (summon && spell.slug !== "conjure-celestial") group = "summon";
  else if (/\b(?:you touch|you gain|you bless|a willing creature|the target gains|bonus to|advantage on)\b/i.test(body)) group = "buff";
  else if (zone) group = "zone";

  const tag = group === "buff" || group === "save-condition" ? spell.slug : null;
  return {
    ...mech, save: castSave, damage: castDamage, group, conditions, ends, tag, repeatSave, conditionRounds, until, ongoing, choices,
    narration: narrationOf(spell), components: spellComponents(spell),
    temp, aid, mageArmor: /base AC becomes 13 plus its Dexterity/i.test(body),
    drain: /regain Hit Points equal to half the amount of/i.test(body),
    pool, repeat, zoneTick,
    targeting: spellTargeting(spell, cl, profile?.level),
  };
}

export type SummonProfile = { name: string; monsterSlug: string | null; hp: number | null; ac: number | null; count: number; speedFt: number; size: number };

const FAMILIARS = ["bat", "cat", "frog", "hawk", "lizard", "octopus", "owl", "rat", "raven", "spider", "weasel"];

/** A creature the spell puts on the battlefield, or null when the spell is an area or an object. */
export function summonProfile(spell: SpellEntity, castLevel: number, choice?: string | null): SummonProfile | null {
  const slug = spell.slug;
  const pick = String(choice ?? "").toLowerCase();
  const lvl = Math.max(1, castLevel || Number(spell.data?.level ?? 1));
  const one = (name: string, monsterSlug: string | null, hp: number | null, ac: number | null, extra: Partial<SummonProfile> = {}): SummonProfile =>
    ({ name, monsterSlug, hp, ac, count: 1, speedFt: 30, size: 1, ...extra });
  if (slug === "find-familiar") {
    const form = FAMILIARS.find((f) => pick.includes(f)) ?? "cat";
    return one(form[0].toUpperCase() + form.slice(1), form, null, null);
  }
  if (slug === "animate-dead") return one(pick.includes("zombie") ? "Zombie" : "Skeleton", pick.includes("zombie") ? "zombie" : "skeleton", null, null);
  if (slug === "create-undead") return one("Ghoul", "ghoul", null, null, { count: lvl >= 8 ? 5 : lvl >= 7 ? 4 : 3 });
  if (slug === "unseen-servant") return one("Unseen Servant", null, 1, 10);
  if (slug === "find-steed") return one("Otherworldly Steed", null, 5 + 10 * lvl, 10 + lvl, { speedFt: 60, size: 2 });
  if (slug === "summon-dragon") return one("Draconic Spirit", null, 50 + 10 * Math.max(0, lvl - 5), 14 + lvl, { speedFt: 30, size: 2 });
  if (slug === "giant-insect") return one("Giant Insect", null, 30 + 10 * Math.max(0, lvl - 4), 11 + lvl, { speedFt: 40, size: 2 });
  if (slug === "faithful-hound") return one("Faithful Hound", null, 1, 10);
  if (slug === "conjure-animals") return one("Spectral Pack", null, 1, 10, { size: 2 });
  if (slug === "conjure-elemental") return one("Elemental Spirit", null, 1, 10, { size: 2 });
  if (slug === "conjure-fey") return one("Fey Spirit", null, 1, 10);
  if (slug === "animate-objects") return one("Animated Object", null, 10, 15);
  return null;
}
