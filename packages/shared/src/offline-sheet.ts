/**
 * Offline character sheet + builder (5e 2014 rules, SRD 5.1 data baked into the app).
 * Pure functions: a stored OfflineCharacter holds only the player's CHOICES; every number on the
 * sheet is derived here, and every change is re-checked by sheet-audit (the "Check my numbers" engine).
 * Data: System Reference Document 5.1 by Wizards of the Coast LLC, CC-BY-4.0.
 */
import SRD from "./data/srd51-offline.json";
import { auditSheet, fixedHpPerLevel, preparedCount2014, SUBCLASS_LEVEL_2014, type AuditLine, type AuditNote } from "./sheet-audit";
import { POINT_BUY_BUDGET, POINT_BUY_COST, pointBuySpent } from "./progression";

export const SRD51_ATTRIBUTION =
  "This work includes material taken from the System Reference Document 5.1 (\u201cSRD 5.1\u201d) by Wizards of the Coast LLC, available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License, https://creativecommons.org/licenses/by/4.0/legalcode.";

export type Ab = "str" | "dex" | "con" | "int" | "wis" | "cha";
export const ABS: Ab[] = ["str", "dex", "con", "int", "wis", "cha"];
type ClassData = (typeof SRD.classes)["fighter"];
type LevelData = ClassData["levels"][number];
export const srd = SRD as any as {
  source: string;
  classes: Record<string, ClassData>;
  features: Record<string, { name: string; text: string; choice?: { choose: number; kind?: string; options?: { slug: string; name: string }[] }; prereq?: (string | number)[] }>;
  races: Record<string, { name: string; speed: number; size: string; bonuses: Partial<Record<Ab, number>>; bonusOptions: { choose: number; from: Ab[]; amount: number } | null; skills: string[]; skillOptions: { choose: number; from: string[] } | null; otherProficiencies: string[]; languages: string[]; traits: string[]; subraces: { slug: string; name: string; bonuses: Partial<Record<Ab, number>>; traits: string[] }[] }>;
  traits: Record<string, { name: string; text: string }>;
  backgrounds: Record<string, { name: string; skills: string[]; equipment: string[]; gold: number; languages: number; feature: { name: string; text: string } }>;
  feats: Record<string, { name: string; prereq: [Ab, number][]; text: string }>;
  spells: { slug: string; name: string; level: number; school: string; classes: string[]; ritual: boolean; concentration: boolean; castingTime: string; range: string; duration: string; components: string; attack: string | null; dc: Ab | null; damage: { type: string | null; slot: Record<string, string> | null; char: Record<string, string> | null } | null; heal: Record<string, string> | null }[];
  armor: Record<string, { name: string; category: string; base: number; dex: boolean; maxDex: number | null; strMin: number; stealthDisadvantage: boolean }>;
  weapons: Record<string, { name: string; category: string; ranged: boolean; damage: string; damageType: string; properties: string[] }>;
  skills: Record<string, { name: string; ability: Ab }>;
  items: Record<string, { name: string; category: string; weight: number; cost: string }>;
  magicItems: Record<string, { name: string; rarity: string; category: string; attune: boolean }>;
  conditions: Record<string, string>;
};
export const CLASS_SLUGS = Object.keys(srd.classes);
const SPELL_BY_SLUG = new Map(srd.spells.map((s) => [s.slug, s]));

// ---------------------------------------------------------------------------------------------
// Stored choices

export type AbilityMethodOffline = "standard" | "pointbuy" | "manual";
export type AsiChoice = { kind: "asi"; plus: Partial<Record<Ab, number>> } | { kind: "feat"; feat: string; plus?: Partial<Record<Ab, number>> } | { kind: "custom-feat"; name: string; plus?: Partial<Record<Ab, number>>; hpPerLevel?: number; notes?: string };
export type OfflineClass = {
  slug: string; level: number;
  subclass?: string | null;
  /** Non-SRD subclass typed by the player (name only; no rules text is bundled). */
  customSubclass?: string | null;
  /** Skills from class choices (level-1 class) or the multiclass skill grant. */
  skills: string[];
  /** Expertise picks by feature slug. */
  expertise?: Record<string, string[]>;
  /** Picks for features with options (fighting style, metamagic, invocations, pact boon …) by feature slug. */
  featureChoices?: Record<string, string[]>;
  cantrips?: string[];
  /** Known spells (bard/ranger/sorcerer/warlock) or wizard spellbook. */
  spells?: string[];
  /** Prepared (cleric/druid/paladin/wizard). */
  prepared?: string[];
  /** Warlock Mystic Arcanum by spell level. */
  arcanum?: Record<string, string>;
  /** Bard Magical Secrets / Lore Additional Magical Secrets picks (any class list). */
  secrets?: string[];
};
export type HpStep = { classSlug: string; method: "average" | "roll"; roll?: number };
export type OfflineCharacter = {
  v: 1; id: string; name: string;
  race: string; subrace?: string | null;
  /** Half-Elf +1/+1 picks (or a custom race's bonuses). */
  raceAbilityChoices?: Ab[];
  /** Half-Elf Skill Versatility. */
  raceSkillChoices?: string[];
  /** High Elf wizard cantrip. */
  raceCantrip?: string | null;
  customRace?: { name: string; bonuses: Partial<Record<Ab, number>>; speed: number; skills?: string[] } | null;
  background: string;
  customBackground?: { name: string; skills: string[] } | null;
  abilityMethod: AbilityMethodOffline;
  base: Record<Ab, number>;
  /** Class levels in the order first taken; classes[0] is the starting class. */
  classes: OfflineClass[];
  /** Class of each level after the first, in order, plus how its HP was set. */
  hp: HpStep[];
  /** ASI/feat taken, in order; `at` = "<class>:<classLevel>". */
  asi: (AsiChoice & { at: string })[];
  equipment: string[];
  armor?: string | null;
  shield?: boolean;
  gold?: number;
  currentHp?: number; tempHp?: number;
  slotsUsed?: number[]; pactUsed?: number; hitDiceUsed?: number;
  notes?: string;
  updatedAt?: string;
  // ---- play state + online sheet-style extras (see offline-play.ts) ----
  /** Inventory with weight/equip/attune. When present it replaces `equipment`/`armor`/`shield`. */
  inventory?: InvItem[];
  coins?: { cp: number; sp: number; ep: number; gp: number; pp: number };
  portrait?: string | null;
  deathSaves?: { success: number; fail: number; stable?: boolean; dead?: boolean };
  conditions?: string[];
  exhaustion?: number;
  /** Hit dice spent, by die size. */
  hitDiceSpent?: Record<string, number>;
  /** Feature uses spent, by resource key. */
  uses?: Record<string, number>;
  personality?: { traits?: string; ideals?: string; bonds?: string; flaws?: string; backstory?: string; appearance?: string; alignment?: string; allies?: string };
  /** Link to a DM's game after import. */
  /** Levels the DM granted in the game that the phone hasn't spent yet (Level up prompts). */
  pendingLevelUps?: number;
  link?: { origin: string; campaignId: string; characterId: string; syncedAt?: string } | null;
  /** Use the optional variant encumbrance rule (PHB/SRD variant). */
  variantEncumbrance?: boolean;
};
export type InvItem = {
  id: string; name: string; qty: number; weight: number;
  ref?: { kind: "item" | "magic" | "custom"; slug?: string };
  equipped?: boolean; attuned?: boolean; requiresAttunement?: boolean;
  /** Bonuses while equipped (and attuned if required): +1 armor, ring of protection … entered from the item text. */
  bonus?: { ac?: number; attack?: number; damage?: number; saves?: number };
  notes?: string; hostSlug?: string; fromHost?: boolean;
};

/** What the character is wearing/wielding: inventory (new) or legacy equipment strings. */
export function gear(c: OfflineCharacter) {
  if (!c.inventory) {
    return { armor: c.armor ?? null, shield: !!c.shield, weapons: c.equipment.map((x) => ({ name: x.replace(/^\d+ × /, ""), attack: 0, damage: 0 })), acBonus: 0, saveBonus: 0 };
  }
  const active = c.inventory.filter((i) => i.equipped && (!i.requiresAttunement || i.attuned));
  const armorSlug = (i: InvItem) => (i.ref?.slug && srd.armor[i.ref.slug] ? i.ref.slug : Object.keys(srd.armor).find((k) => srd.armor[k].name.toLowerCase() === i.name.toLowerCase().replace(/,? \+\d$/, "")));
  const worn = c.inventory.filter((i) => i.equipped).map((i) => ({ i, slug: armorSlug(i) })).filter((x) => x.slug && srd.armor[x.slug].category !== "shield");
  const shieldItem = c.inventory.find((i) => i.equipped && /^shield\b/i.test(i.name));
  const weapons = c.inventory.filter((i) => i.equipped).map((i) => {
    const wslug = i.ref?.slug && srd.weapons[i.ref.slug] ? i.ref.slug : Object.keys(srd.weapons).find((k) => srd.weapons[k].name.toLowerCase() === i.name.toLowerCase().replace(/,? \+\d$/, ""));
    const on = !i.requiresAttunement || i.attuned;
    return wslug ? { name: srd.weapons[wslug].name, label: i.name, attack: on ? i.bonus?.attack ?? 0 : 0, damage: on ? i.bonus?.damage ?? 0 : 0 } : null;
  }).filter(Boolean) as { name: string; label: string; attack: number; damage: number }[];
  const acBonus = active.reduce((n, i) => n + (i.bonus?.ac ?? 0), 0);
  const saveBonus = active.reduce((n, i) => n + (i.bonus?.saves ?? 0), 0);
  return { armor: worn[0]?.slug ?? null, shield: !!shieldItem, weapons, acBonus, saveBonus, wornCount: worn.length };
}

// ---------------------------------------------------------------------------------------------
// Rules tables (2014)

export const mod = (n: number) => Math.floor((n - 10) / 2);
export const pbFor = (level: number) => Math.ceil(Math.max(1, Math.min(20, level)) / 4) + 1;
const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
export const FULL_CASTERS = ["bard", "cleric", "druid", "sorcerer", "wizard"];
export const HALF_CASTERS = ["paladin", "ranger"];
/** SRD 5.1 Multiclass Spellcaster table (caster level → slots 1st..9th). */
export const MULTICLASS_SLOT_TABLE: number[][] = [
  [], [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1],
];
/** Always-prepared SRD subclass spells (class level → spells). They never count against prepared/known. */
export const SUBCLASS_SPELLS: Record<string, Record<number, string[]>> = {
  life: { 1: ["bless", "cure-wounds"], 3: ["lesser-restoration", "spiritual-weapon"], 5: ["beacon-of-hope", "revivify"], 7: ["death-ward", "guardian-of-faith"], 9: ["mass-cure-wounds", "raise-dead"] },
  devotion: { 3: ["protection-from-evil-and-good", "sanctuary"], 5: ["lesser-restoration", "zone-of-truth"], 9: ["beacon-of-hope", "dispel-magic"], 13: ["freedom-of-movement", "guardian-of-faith"], 17: ["commune", "flame-strike"] },
};
/** Fiend expanded spell list: added to the warlock list (still costs a spell known). */
export const FIEND_EXPANDED: Record<number, string[]> = { 1: ["burning-hands", "command"], 3: ["blindness-deafness", "scorching-ray"], 5: ["fireball", "stinking-cloud"], 7: ["fire-shield", "wall-of-fire"], 9: ["flame-strike", "hallow"] };
export const LAND_CIRCLE_SPELLS: Record<string, Record<number, string[]>> = {
  arctic: { 3: ["hold-person", "spike-growth"], 5: ["sleet-storm", "slow"], 7: ["freedom-of-movement", "ice-storm"], 9: ["commune-with-nature", "cone-of-cold"] },
  coast: { 3: ["mirror-image", "misty-step"], 5: ["water-breathing", "water-walk"], 7: ["control-water", "freedom-of-movement"], 9: ["conjure-elemental", "scrying"] },
  desert: { 3: ["blur", "silence"], 5: ["create-food-and-water", "protection-from-energy"], 7: ["blight", "hallucinatory-terrain"], 9: ["insect-plague", "wall-of-stone"] },
  forest: { 3: ["barkskin", "spider-climb"], 5: ["call-lightning", "plant-growth"], 7: ["divination", "freedom-of-movement"], 9: ["commune-with-nature", "tree-stride"] },
  grassland: { 3: ["invisibility", "pass-without-trace"], 5: ["daylight", "haste"], 7: ["divination", "freedom-of-movement"], 9: ["dream", "insect-plague"] },
  mountain: { 3: ["spider-climb", "spike-growth"], 5: ["lightning-bolt", "meld-into-stone"], 7: ["stone-shape", "stoneskin"], 9: ["passwall", "wall-of-stone"] },
  swamp: { 3: ["acid-arrow", "darkness"], 5: ["water-walk", "stinking-cloud"], 7: ["freedom-of-movement", "locate-creature"], 9: ["insect-plague", "scrying"] },
};
/** Skill grant when multiclassing INTO these classes (SRD 5.1 Multiclassing table). */
export const MULTICLASS_SKILL: Record<string, { choose: number; from: "any" | "class" }> = { bard: { choose: 1, from: "any" }, ranger: { choose: 1, from: "class" }, rogue: { choose: 1, from: "class" } };
/** Expertise features: count of picks. */
export const EXPERTISE_FEATURES: Record<string, number> = { "rogue-expertise-1": 2, "rogue-expertise-2": 2, "bard-expertise-1": 2, "bard-expertise-2": 2 };
/** Number of options picked for a choice feature (data says 0 for invocations: count comes from the level table). */
const FEATURE_PICKS: Record<string, number> = { "metamagic-1": 2, "metamagic-2": 1, "metamagic-3": 1 };

export const levelRow = (cls: string, level: number): LevelData => srd.classes[cls].levels[Math.max(1, Math.min(20, level)) - 1];
export const spellName = (slug: string) => SPELL_BY_SLUG.get(slug)?.name ?? slug;
export const featureName = (slug: string) => srd.features[slug]?.name ?? slug;

/** ASI levels for a class (from the SRD class table): 4/8/12/16/19, Fighter +6/14, Rogue +10. */
export function asiLevels(cls: string): number[] {
  const out: number[] = [];
  srd.classes[cls].levels.forEach((l, i, a) => { if (l.asi > (i ? a[i - 1].asi : 0)) out.push(l.level); });
  return out;
}
export const subclassLevel = (cls: string) => SUBCLASS_LEVEL_2014[cls] ?? 3;

/** Highest spell level a class can learn at its own class level (SRD: multiclass picks use each class's own table). */
export function maxSpellLevelFor(cls: string, classLevel: number): number {
  const r = levelRow(cls, classLevel);
  let m = 0;
  r.slots.forEach((n, i) => { if (n > 0) m = i + 1; });
  return m;
}

export function cantripsKnown(cls: string, level: number) { return levelRow(cls, level).cantrips; }
export function spellsKnownCount(cls: string, level: number, subclass?: string | null) {
  const base = levelRow(cls, level).spellsKnown;
  return base;
}
export function magicalSecretsCount(cls: OfflineClass): number {
  if (cls.slug !== "bard") return 0;
  let n = 0;
  for (const l of [10, 14, 18]) if (cls.level >= l) n += 2;
  if (cls.subclass === "lore" && cls.level >= 6) n += 2;
  return n;
}
export function wizardSpellbookMin(level: number) { return 6 + 2 * (Math.max(1, level) - 1); }

// ---------------------------------------------------------------------------------------------
// Derivation

export type SpellcastingView = {
  classSlug: string; ability: Ab; saveDc: number; attack: number; math: string;
  cantrips: number; known?: number; prepared?: number; spellbookMin?: number; secrets?: number;
  maxSpellLevel: number; alwaysPrepared: string[]; extraList: string[];
};
export type Derived = {
  name: string; totalLevel: number; pb: number;
  classLine: string;
  abilities: Record<Ab, number>; mods: Record<Ab, number>; abilityWhy: Record<Ab, string[]>;
  saves: Record<Ab, { bonus: number; proficient: boolean }>;
  skills: Record<string, { bonus: number; ability: Ab; proficient: boolean; expertise: boolean; why: string }>;
  passivePerception: number; initiative: number; speed: number;
  maxHp: number; hpMath: string; hitDice: Record<number, number>;
  ac: number; acMath: string;
  spellcasting: SpellcastingView[];
  slots: number[]; pact: { slots: number; level: number } | null; casterLevel: number;
  features: { slug: string; name: string; source: string; level: number; text: string }[];
  attacks: { name: string; bonus: number; damage: string; math: string; dice: string; damageMod: number; damageType: string }[];
  proficiencies: string[]; languages: string[];
  levelHitDice: number[]; hpRolls: (number | undefined)[];
};

export function raceOf(c: OfflineCharacter) { return c.customRace ? null : srd.races[c.race]; }
export function classAtLevel(c: OfflineCharacter): string[] {
  return [c.classes[0]?.slug, ...c.hp.map((h) => h.classSlug)].filter(Boolean) as string[];
}
export function totalLevel(c: OfflineCharacter) { return c.classes.reduce((n, k) => n + k.level, 0); }

export function finalAbilities(c: OfflineCharacter) {
  const scores = { ...c.base } as Record<Ab, number>;
  const why = Object.fromEntries(ABS.map((a) => [a, [`base ${c.base[a]}`]])) as Record<Ab, string[]>;
  const add = (a: Ab, n: number, w: string) => { if (!n) return; scores[a] += n; why[a].push(`${sign(n)} ${w}`); };
  const race = raceOf(c);
  if (c.customRace) for (const a of ABS) add(a, c.customRace.bonuses[a] ?? 0, c.customRace.name);
  if (race) {
    for (const a of ABS) add(a, race.bonuses[a] ?? 0, race.name);
    const sub = race.subraces.find((s) => s.slug === c.subrace);
    if (sub) for (const a of ABS) add(a, sub.bonuses[a] ?? 0, sub.name);
    if (race.bonusOptions) for (const a of c.raceAbilityChoices ?? []) add(a, race.bonusOptions.amount, `${race.name} choice`);
  }
  for (const s of c.asi) {
    const plus = s.plus ?? {};
    const label = s.kind === "asi" ? `ASI (${s.at})` : s.kind === "feat" ? `${srd.feats[s.feat]?.name ?? s.feat} (${s.at})` : `${s.name} (${s.at})`;
    for (const a of ABS) add(a, plus[a] ?? 0, label);
  }
  for (const a of ABS) if (scores[a] > 20) { why[a].push(`capped at 20`); scores[a] = 20; }
  return { scores, why };
}

function featureList(c: OfflineCharacter) {
  const out: Derived["features"] = [];
  const race = raceOf(c);
  if (race) {
    for (const t of race.traits) out.push({ slug: t, name: srd.traits[t]?.name ?? t, source: race.name, level: 0, text: srd.traits[t]?.text ?? "" });
    const sub = race.subraces.find((s) => s.slug === c.subrace);
    for (const t of sub?.traits ?? []) out.push({ slug: t, name: srd.traits[t]?.name ?? t, source: sub!.name, level: 0, text: srd.traits[t]?.text ?? "" });
  }
  const bg = srd.backgrounds[c.background];
  if (bg) out.push({ slug: `bg-${c.background}`, name: bg.feature.name, source: `${bg.name} background`, level: 0, text: bg.feature.text });
  for (const k of c.classes) {
    const cd = srd.classes[k.slug];
    for (let l = 1; l <= k.level; l++) {
      const r = levelRow(k.slug, l);
      for (const f of r.features) out.push({ slug: f, name: featureName(f), source: cd.name, level: l, text: srd.features[f]?.text ?? "" });
      if (k.subclass === cd.subclass.slug) for (const f of r.subclassFeatures) out.push({ slug: f, name: featureName(f), source: cd.subclass.name, level: l, text: srd.features[f]?.text ?? "" });
    }
    for (const [f, picks] of Object.entries(k.featureChoices ?? {})) for (const p of picks) out.push({ slug: p, name: featureName(p), source: `${featureName(f)}`, level: 0, text: srd.features[p]?.text ?? "" });
    if (k.customSubclass) out.push({ slug: `custom-${k.slug}-sub`, name: k.customSubclass, source: `${cd.name} (entered by player, not SRD)`, level: subclassLevel(k.slug), text: "Not in the SRD 5.1: enter its features from your book and confirm them with your DM." });
  }
  for (const s of c.asi) if (s.kind === "feat") out.push({ slug: s.feat, name: srd.feats[s.feat]?.name ?? s.feat, source: "Feat", level: 0, text: srd.feats[s.feat]?.text ?? "" });
  else if (s.kind === "custom-feat") out.push({ slug: `custom-feat-${s.name}`, name: s.name, source: "Feat (entered by player, not SRD)", level: 0, text: s.notes ?? "" });
  return out;
}
const hasChoice = (c: OfflineCharacter, pick: string) => c.classes.some((k) => Object.values(k.featureChoices ?? {}).some((v) => v.includes(pick)));

export function deriveSheet(c: OfflineCharacter): Derived {
  const { scores, why } = finalAbilities(c);
  const mods = Object.fromEntries(ABS.map((a) => [a, mod(scores[a])])) as Record<Ab, number>;
  const lvl = totalLevel(c);
  const pb = pbFor(lvl);
  const first = c.classes[0];
  const fd = srd.classes[first.slug];
  const race = raceOf(c);
  const byClass = new Map(c.classes.map((k) => [k.slug, k]));
  const clsLevel = (s: string) => byClass.get(s)?.level ?? 0;

  // Saves: only the first class grants saving throws (SRD multiclassing).
  const saves = Object.fromEntries(ABS.map((a) => {
    const p = fd.saves.includes(a);
    return [a, { bonus: mods[a] + (p ? pb : 0), proficient: p }];
  })) as Derived["saves"];

  // Skills
  const prof = new Set<string>([...c.classes.flatMap((k) => k.skills), ...(c.customBackground?.skills ?? srd.backgrounds[c.background]?.skills ?? []), ...(race?.skills ?? []), ...(c.raceSkillChoices ?? []), ...(c.customRace?.skills ?? [])]);
  const expert = new Set(c.classes.flatMap((k) => Object.values(k.expertise ?? {}).flat()));
  const jack = clsLevel("bard") >= 2;
  const athlete = byClass.get("fighter")?.subclass === "champion" && clsLevel("fighter") >= 7;
  const skills: Derived["skills"] = {};
  for (const [s, info] of Object.entries(srd.skills)) {
    const p = prof.has(s), e = p && expert.has(s);
    let bonus = mods[info.ability], w = `${sign(mods[info.ability])} ${info.ability.toUpperCase()}`;
    if (e) (bonus += 2 * pb), (w += ` + ${2 * pb} expertise`);
    else if (p) (bonus += pb), (w += ` + ${pb} proficient`);
    else if (athlete && ["str", "dex", "con"].includes(info.ability)) (bonus += Math.ceil(pb / 2)), (w += ` + ${Math.ceil(pb / 2)} Remarkable Athlete`);
    else if (jack) (bonus += Math.floor(pb / 2)), (w += ` + ${Math.floor(pb / 2)} Jack of All Trades`);
    skills[s] = { bonus, ability: info.ability, proficient: p, expertise: e, why: w };
  }
  const passivePerception = 10 + skills.perception.bonus;
  let initiative = mods.dex;
  if (jack) initiative += Math.floor(pb / 2); // initiative is a DEX check
  else if (athlete) initiative += Math.ceil(pb / 2);

  // HP
  const order = classAtLevel(c);
  const levelHitDice = order.map((s) => srd.classes[s].hitDie);
  const hpRolls = c.hp.map((h) => (h.method === "roll" ? h.roll : undefined));
  const parts: string[] = [];
  let maxHp = levelHitDice[0] + mods.con;
  parts.push(`L1 ${fd.name}: ${levelHitDice[0]} ${sign(mods.con)} CON`);
  c.hp.forEach((h, i) => {
    const d = levelHitDice[i + 1];
    const v = h.method === "roll" ? h.roll! : fixedHpPerLevel(d);
    maxHp += Math.max(1, v + mods.con);
    parts.push(`L${i + 2} ${srd.classes[h.classSlug].name}: ${h.method === "roll" ? `rolled ${v}` : `average ${v}`} ${sign(mods.con)} CON`);
  });
  const hpBonus: { amount: number; why: string }[] = [];
  if (c.subrace === "hill-dwarf") hpBonus.push({ amount: lvl, why: "Dwarven Toughness (1/level)" });
  if (byClass.get("sorcerer")?.subclass === "draconic") hpBonus.push({ amount: clsLevel("sorcerer"), why: "Draconic Resilience (1/sorcerer level)" });
  for (const s of c.asi) if (s.kind === "custom-feat" && s.hpPerLevel) hpBonus.push({ amount: s.hpPerLevel * lvl, why: `${s.name} (${s.hpPerLevel}/level)` });
  for (const b of hpBonus) (maxHp += b.amount), parts.push(`${b.why} +${b.amount}`);
  const hitDice: Record<number, number> = {};
  levelHitDice.forEach((d) => (hitDice[d] = (hitDice[d] ?? 0) + 1));

  // AC
  const g = gear(c);
  const armor = g.armor ? srd.armor[g.armor] : null;
  const acOptions: { ac: number; math: string }[] = [];
  const shield = g.shield ? 2 : 0;
  const defense = hasChoice(c, "fighter-fighting-style-defense") || hasChoice(c, "fighting-style-defense") || hasChoice(c, "ranger-fighting-style-defense");
  if (armor && armor.category !== "shield") {
    const dx = armor.dex ? (armor.maxDex != null ? Math.min(armor.maxDex, mods.dex) : mods.dex) : 0;
    const d = defense ? 1 : 0;
    acOptions.push({ ac: armor.base + dx + shield + d, math: `${armor.name} ${armor.base}${armor.dex ? ` ${sign(dx)} DEX${armor.maxDex != null ? ` (max ${armor.maxDex})` : ""}` : ""}${shield ? " + 2 shield" : ""}${d ? " + 1 Defense style" : ""}` });
  } else {
    acOptions.push({ ac: 10 + mods.dex + shield, math: `10 ${sign(mods.dex)} DEX${shield ? " + 2 shield" : ""}` });
    if (clsLevel("barbarian")) acOptions.push({ ac: 10 + mods.dex + mods.con + shield, math: `Unarmored Defense 10 ${sign(mods.dex)} DEX ${sign(mods.con)} CON${shield ? " + 2 shield" : ""}` });
    if (clsLevel("monk") && !shield) acOptions.push({ ac: 10 + mods.dex + mods.wis, math: `Unarmored Defense 10 ${sign(mods.dex)} DEX ${sign(mods.wis)} WIS` });
    if (byClass.get("sorcerer")?.subclass === "draconic") acOptions.push({ ac: 13 + mods.dex + shield, math: `Draconic Resilience 13 ${sign(mods.dex)} DEX${shield ? " + 2 shield" : ""}` });
  }
  const best0 = acOptions.reduce((a, b) => (b.ac > a.ac ? b : a));
  const best = g.acBonus ? { ac: best0.ac + g.acBonus, math: `${best0.math} ${sign(g.acBonus)} magic items` } : best0;
  if (g.saveBonus) for (const a of ABS) saves[a].bonus += g.saveBonus;

  // Speed
  let speed = c.customRace?.speed ?? race?.speed ?? 30;
  if (armor && armor.category === "heavy" && armor.strMin > scores.str && !["dwarf"].includes(c.race)) speed -= 10;
  if (clsLevel("barbarian") >= 5 && armor?.category !== "heavy") speed += 10;
  if (clsLevel("monk") >= 2 && !armor && !shield) speed += [0, 0, 10, 10, 10, 10, 15, 15, 15, 15, 20, 20, 20, 20, 25, 25, 25, 25, 30, 30, 30][clsLevel("monk")];

  // Spellcasting
  const spellcasting: SpellcastingView[] = [];
  for (const k of c.classes) {
    const ab = srd.classes[k.slug].spellAbility as Ab | null;
    if (!ab) continue;
    if (HALF_CASTERS.includes(k.slug) && k.level < 2) continue;
    const m = mods[ab];
    const v: SpellcastingView = {
      classSlug: k.slug, ability: ab, saveDc: 8 + pb + m, attack: pb + m, math: `DC 8 + ${pb} prof ${sign(m)} ${ab.toUpperCase()}; attack ${pb} prof ${sign(m)} ${ab.toUpperCase()}`,
      cantrips: cantripsKnown(k.slug, k.level), maxSpellLevel: k.slug === "warlock" ? pactSlotLevel(k.level) : maxSpellLevelFor(k.slug, k.level), alwaysPrepared: [], extraList: [],
    };
    if (["bard", "ranger", "sorcerer", "warlock"].includes(k.slug)) v.known = spellsKnownCount(k.slug, k.level);
    else v.prepared = preparedCount2014(k.slug, k.level, scores);
    if (k.slug === "wizard") v.spellbookMin = wizardSpellbookMin(k.level);
    if (k.slug === "bard") v.secrets = magicalSecretsCount(k);
    const sub = k.subclass && SUBCLASS_SPELLS[k.subclass];
    if (sub) for (const [l, sp] of Object.entries(sub)) if (k.level >= Number(l)) v.alwaysPrepared.push(...sp);
    if (k.slug === "druid" && k.subclass === "land") {
      const land = (k.featureChoices?.["circle-of-the-land"] ?? [])[0]?.replace("circle-of-the-land-", "");
      if (land && LAND_CIRCLE_SPELLS[land]) for (const [l, sp] of Object.entries(LAND_CIRCLE_SPELLS[land])) if (k.level >= Number(l)) v.alwaysPrepared.push(...sp);
    }
    if (k.slug === "warlock" && k.subclass === "fiend") for (const [l, sp] of Object.entries(FIEND_EXPANDED)) if (v.maxSpellLevel >= Number(l)) v.extraList.push(...sp);
    spellcasting.push(v);
  }
  // Slots
  const slotCasters = c.classes.filter((k) => FULL_CASTERS.includes(k.slug) || (HALF_CASTERS.includes(k.slug)));
  let casterLevel = 0;
  for (const k of slotCasters) casterLevel += FULL_CASTERS.includes(k.slug) ? k.level : Math.floor(k.level / 2);
  let slots: number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  if (slotCasters.length === 1) slots = [...levelRow(slotCasters[0].slug, slotCasters[0].level).slots];
  else if (slotCasters.length > 1) { const row = MULTICLASS_SLOT_TABLE[Math.min(20, casterLevel)]; slots = slots.map((_, i) => row[i] ?? 0); }
  if (slotCasters.length === 1) casterLevel = FULL_CASTERS.includes(slotCasters[0].slug) ? slotCasters[0].level : Math.floor(slotCasters[0].level / 2);
  const wl = byClass.get("warlock");
  const pact = wl ? { slots: levelRow("warlock", wl.level).slots.reduce((a, b) => a + b, 0), level: pactSlotLevel(wl.level) } : null;

  // Proficiencies
  const proficiencies = new Set<string>(fd.proficiencies);
  for (const k of c.classes.slice(1)) for (const p of srd.classes[k.slug].multiclassProficiencies) proficiencies.add(p);
  for (const p of race?.otherProficiencies ?? []) proficiencies.add(p);
  const languages = [...(race?.languages ?? [])];

  // Attacks
  const attacks: Derived["attacks"] = [];
  const profs = [...proficiencies].map((p) => p.toLowerCase());
  const archery = hasChoice(c, "fighter-fighting-style-archery") || hasChoice(c, "ranger-fighting-style-archery");
  for (const gw of g.weapons) {
    const item = gw.name;
    const slug = Object.keys(srd.weapons).find((w) => srd.weapons[w].name.toLowerCase() === item.toLowerCase());
    if (!slug) continue;
    const w = srd.weapons[slug];
    const finesse = w.properties.includes("finesse");
    const stat: Ab = w.ranged ? "dex" : finesse && mods.dex > mods.str ? "dex" : "str";
    const isProf = profs.includes(`${w.category} weapons`) || profs.some((p) => p.replace(/s$/, "") === w.name.toLowerCase() || p === `${w.name.toLowerCase()}s`) || (w.category === "simple" && clsLevel("monk") > 0);
    const arch = archery && w.ranged ? 2 : 0;
    const bonus = mods[stat] + (isProf ? pb : 0) + arch + gw.attack;
    const dmgMod = mods[stat] + gw.damage;
    attacks.push({ name: (gw as any).label ?? w.name, bonus, dice: w.damage, damageMod: dmgMod, damageType: w.damageType.toLowerCase(), damage: `${w.damage}${dmgMod ? ` ${sign(dmgMod)}` : ""} ${w.damageType.toLowerCase()}`, math: `${sign(mods[stat])} ${stat.toUpperCase()}${isProf ? ` + ${pb} prof` : " (not proficient)"}${arch ? " + 2 Archery" : ""}${gw.attack ? ` ${sign(gw.attack)} magic` : ""}` });
  }

  return {
    name: c.name, totalLevel: lvl, pb,
    classLine: c.classes.map((k) => `${srd.classes[k.slug].name} ${k.level}${k.subclass ? ` (${srd.classes[k.slug].subclass.name})` : k.customSubclass ? ` (${k.customSubclass})` : ""}`).join(" / "),
    abilities: scores, mods, abilityWhy: why, saves, skills, passivePerception, initiative, speed,
    maxHp, hpMath: parts.join("; "), hitDice, ac: best.ac, acMath: best.math,
    spellcasting, slots, pact, casterLevel, features: featureList(c), attacks,
    proficiencies: [...proficiencies], languages, levelHitDice, hpRolls,
  };
}
export function pactSlotLevel(warlockLevel: number) { return Math.min(5, Math.ceil(Math.max(1, warlockLevel) / 2)); }

// ---------------------------------------------------------------------------------------------
// Spell options

export function classSpellOptions(c: OfflineCharacter, classSlug: string, spellLevel?: number) {
  const k = c.classes.find((x) => x.slug === classSlug);
  if (!k) return [];
  const d = deriveSheet(c).spellcasting.find((s) => s.classSlug === classSlug);
  if (!d) return [];
  return srd.spells.filter((s) => (s.classes.includes(classSlug) || d.extraList.includes(s.slug)) && (spellLevel == null ? s.level >= 1 && s.level <= d.maxSpellLevel : s.level === spellLevel));
}

// ---------------------------------------------------------------------------------------------
// Validation (every save + every level-up runs this; the audit engine re-checks the numbers)

export function multiclassPrereq(slug: string, scores: Record<Ab, number>): string[] {
  const p = srd.classes[slug].multiclassPrereq;
  const miss: string[] = [];
  for (const [a, n] of p.all as [Ab, number][]) if (scores[a] < n) miss.push(`${a.toUpperCase()} ${n}`);
  if (p.any.length && !(p.any as [Ab, number][]).some(([a, n]) => scores[a] >= n)) miss.push((p.any as [Ab, number][]).map(([a, n]) => `${a.toUpperCase()} ${n}`).join(" or "));
  return miss;
}

export function validateBase(c: OfflineCharacter): string[] {
  const vals = ABS.map((a) => c.base[a]);
  if (vals.some((v) => !Number.isInteger(v))) return ["All six ability scores are required"];
  if (c.abilityMethod === "standard") return [...vals].sort((a, b) => b - a).join() === "15,14,13,12,10,8" ? [] : ["Standard array: use 15, 14, 13, 12, 10 and 8 once each"];
  if (c.abilityMethod === "pointbuy") {
    if (vals.some((v) => v < 8 || v > 15)) return ["Point buy scores are 8–15 before racial bonuses"];
    const spent = pointBuySpent(c.base);
    return spent > POINT_BUY_BUDGET ? [`Point buy: ${spent}/${POINT_BUY_BUDGET} points spent`] : [];
  }
  return vals.some((v) => v < 3 || v > 18) ? ["Rolled scores (4d6 drop lowest) are between 3 and 18"] : [];
}
export { POINT_BUY_COST, POINT_BUY_BUDGET, pointBuySpent };

export function validateCharacter(c: OfflineCharacter): string[] {
  const e: string[] = [];
  if (!c.name?.trim()) e.push("Give your character a name");
  e.push(...validateBase(c));
  const race = raceOf(c);
  if (!race && !c.customRace) e.push("Pick a race");
  if (race) {
    if (race.subraces.length && !race.subraces.some((s) => s.slug === c.subrace)) e.push(`Pick a ${race.name} subrace`);
    if (race.bonusOptions) {
      const ch = c.raceAbilityChoices ?? [];
      if (ch.length !== race.bonusOptions.choose || new Set(ch).size !== ch.length || ch.some((a) => !race.bonusOptions!.from.includes(a))) e.push(`${race.name}: pick ${race.bonusOptions.choose} different abilities for +${race.bonusOptions.amount}`);
    }
    if (c.race === "half-elf" && (c.raceSkillChoices ?? []).length !== 2) e.push("Half-Elf Skill Versatility: pick 2 skills");
    if (c.subrace === "high-elf") {
      const ok = c.raceCantrip && SPELL_BY_SLUG.get(c.raceCantrip)?.level === 0 && SPELL_BY_SLUG.get(c.raceCantrip)!.classes.includes("wizard");
      if (!ok) e.push("High Elf: pick one wizard cantrip");
    }
  }
  if (c.customRace) {
    const tot = ABS.reduce((n, a) => n + (c.customRace!.bonuses[a] ?? 0), 0);
    if (tot > 3 || ABS.some((a) => (c.customRace!.bonuses[a] ?? 0) > 2 || (c.customRace!.bonuses[a] ?? 0) < -2)) e.push(`${c.customRace.name}: race bonuses above +3 total don't match any 2014 race; check your book`);
  }
  if (!srd.backgrounds[c.background] && !c.customBackground) e.push("Pick a background");
  if (c.customBackground && c.customBackground.skills.length !== 2) e.push("A background gives exactly 2 skill proficiencies");
  if (!c.classes.length) return [...e, "Pick a class"];
  for (const k of c.classes) if (!srd.classes[k.slug]) e.push(`Unknown class ${k.slug}`);
  if (e.length) return e;

  const lvl = totalLevel(c);
  if (lvl > 20) e.push("Total level can't be over 20");
  if (c.hp.length !== lvl - 1) e.push(`Hit points: ${lvl - 1} level-ups recorded as ${c.hp.length}`);
  for (const k of c.classes) {
    const n = (k === c.classes[0] ? 1 : 0) + c.hp.filter((h) => h.classSlug === k.slug).length;
    if (n !== k.level) e.push(`${srd.classes[k.slug].name}: ${k.level} levels but ${n} recorded`);
  }
  for (const h of c.hp) {
    const d = srd.classes[h.classSlug]?.hitDie ?? 0;
    if (h.method === "roll" && !(Number.isInteger(h.roll) && h.roll! >= 1 && h.roll! <= d)) e.push(`HP roll ${h.roll} isn't possible on a d${d}`);
  }
  // Multiclass prereqs are checked against scores at the time; we keep the rule simple and exact: current scores must still qualify.
  if (c.classes.length > 1) {
    const { scores } = finalAbilities(c);
    for (const k of c.classes) { const m = multiclassPrereq(k.slug, scores); if (m.length) e.push(`Multiclass ${srd.classes[k.slug].name} needs ${m.join(", ")}`); }
  }
  // ASI
  const expected = c.classes.flatMap((k) => asiLevels(k.slug).filter((l) => l <= k.level).map((l) => `${k.slug}:${l}`));
  const got = c.asi.map((a) => a.at);
  for (const x of expected) if (!got.includes(x)) e.push(`Ability Score Improvement at ${x.replace(":", " level ")} not chosen`);
  for (const x of got) if (!expected.includes(x)) e.push(`No Ability Score Improvement at ${x.replace(":", " level ")}`);
  for (const a of c.asi) {
    const plus = Object.values(a.plus ?? {}).map(Number);
    if (a.kind === "asi") {
      const sum = plus.reduce((x, y) => x + y, 0);
      if (sum !== 2 || plus.some((p) => p < 0 || p > 2)) e.push(`ASI at ${a.at}: +2 to one ability or +1 to two`);
    } else if (a.kind === "feat") {
      const f = srd.feats[a.feat];
      if (!f) e.push(`Unknown feat ${a.feat}`);
    } else if (plus.reduce((x, y) => x + y, 0) > 1 && plus.length) {
      if (plus.reduce((x, y) => x + y, 0) > 2) e.push(`${a.name}: a feat gives at most +2 total ability increase (most give +1)`);
    }
  }
  // Ability cap: ASIs may not push past 20 (wasted points are a mistake worth flagging)
  {
    const raw = { ...c.base } as Record<Ab, number>;
    const { scores } = finalAbilities({ ...c, asi: [] });
    for (const a of ABS) raw[a] = scores[a];
    for (const s of c.asi) for (const a of ABS) { raw[a] += s.plus?.[a] ?? 0; if ((s.plus?.[a] ?? 0) > 0 && raw[a] > 20) e.push(`${a.toUpperCase()} would go over 20 at ${s.at}`); }
  }
  // Feat prereqs (checked against scores before that feat)
  for (const [i, s] of c.asi.entries()) if (s.kind === "feat" && srd.feats[s.feat]) {
    const { scores } = finalAbilities({ ...c, asi: c.asi.slice(0, i) });
    for (const [a, n] of srd.feats[s.feat].prereq) if (scores[a] < n) e.push(`${srd.feats[s.feat].name} needs ${a.toUpperCase()} ${n}`);
  }
  // Skills
  const first = c.classes[0];
  const fd = srd.classes[first.slug];
  if (first.skills.length !== fd.skillChoices.choose || first.skills.some((s) => !fd.skillChoices.from.includes(s))) e.push(`${fd.name}: pick ${fd.skillChoices.choose} skills from the class list`);
  for (const k of c.classes.slice(1)) {
    const g = MULTICLASS_SKILL[k.slug];
    const n = g ? g.choose : 0;
    if (k.skills.length !== n) e.push(`Multiclass ${srd.classes[k.slug].name}: ${n ? `pick ${n} skill` : "no skill proficiency"}`);
    if (g?.from === "class" && k.skills.some((s) => !srd.classes[k.slug].skillChoices.from.includes(s))) e.push(`Multiclass ${srd.classes[k.slug].name}: skill must be from its list`);
  }
  const allSkills = [...c.classes.flatMap((k) => k.skills), ...(c.customBackground?.skills ?? srd.backgrounds[c.background]?.skills ?? []), ...(raceOf(c)?.skills ?? []), ...(c.raceSkillChoices ?? []), ...(c.customRace?.skills ?? [])];
  const dup = allSkills.filter((s, i) => allSkills.indexOf(s) !== i);
  if (dup.length) e.push(`Duplicate skill proficiency: ${[...new Set(dup)].join(", ")} (pick another skill)`);
  for (const s of allSkills) if (!srd.skills[s]) e.push(`Unknown skill ${s}`);
  // Subclass + features with choices
  for (const k of c.classes) {
    const cd = srd.classes[k.slug];
    const need = k.level >= subclassLevel(k.slug);
    if (need && !k.subclass && !k.customSubclass) e.push(`${cd.name} ${k.level}: choose a subclass (from level ${subclassLevel(k.slug)})`);
    if (!need && (k.subclass || k.customSubclass)) e.push(`${cd.name} chooses a subclass at level ${subclassLevel(k.slug)}`);
    if (k.subclass && k.subclass !== cd.subclass.slug) e.push(`${k.subclass} isn't the SRD ${cd.name} subclass; enter it as a custom subclass`);
    for (let l = 1; l <= k.level; l++) {
      const r = levelRow(k.slug, l);
      for (const f of [...r.features, ...(k.subclass ? r.subclassFeatures : [])]) {
        if (EXPERTISE_FEATURES[f]) {
          const picks = k.expertise?.[f] ?? [];
          const ok = picks.length === EXPERTISE_FEATURES[f] && picks.every((p) => allSkills.includes(p) || (k.slug === "rogue" && p === "thieves-tools"));
          if (!ok) e.push(`${featureName(f)}: pick ${EXPERTISE_FEATURES[f]} proficient skills${k.slug === "rogue" ? " (or thieves' tools)" : ""}`);
        }
        const ch = srd.features[f]?.choice;
        if (ch && ch.options && ch.kind !== "invocations") {
          const n = FEATURE_PICKS[f] ?? ch.choose;
          const picks = k.featureChoices?.[f] ?? [];
          if (picks.length !== n || picks.some((p) => !ch.options!.some((o) => o.slug === p))) e.push(`${featureName(f)}: pick ${n}`);
        }
      }
    }
    if (k.slug === "warlock") {
      const n = Number((levelRow("warlock", k.level).classSpecific as any).invocations_known ?? 0);
      const picks = k.featureChoices?.["eldritch-invocations"] ?? [];
      if (picks.length !== n) e.push(`Eldritch Invocations: ${n} known, ${picks.length} picked`);
      for (const p of picks) {
        for (const pr of srd.features[p]?.prereq ?? []) {
          if (typeof pr === "number" && k.level < pr) e.push(`${featureName(p)} needs warlock level ${pr}`);
          if (typeof pr === "string" && pr.includes("/spells/") && !(k.cantrips ?? []).includes(pr.split("/").pop()!) && !(k.spells ?? []).includes(pr.split("/").pop()!)) e.push(`${featureName(p)} needs ${spellName(pr.split("/").pop()!)}`);
          if (typeof pr === "string" && pr.includes("/features/") && !Object.values(k.featureChoices ?? {}).flat().includes(pr.split("/").pop()!)) e.push(`${featureName(p)} needs ${featureName(pr.split("/").pop()!)}`);
        }
      }
      const arc = Object.entries(levelRow("warlock", k.level).classSpecific as any).filter(([key, v]) => key.startsWith("mystic_arcanum") && Number(v) > 0).map(([key]) => key.split("_").pop()!);
      for (const lv of arc) { const s = k.arcanum?.[lv]; if (!s || SPELL_BY_SLUG.get(s)?.level !== Number(lv) || !SPELL_BY_SLUG.get(s)!.classes.includes("warlock")) e.push(`Mystic Arcanum: pick a level-${lv} warlock spell`); }
    }
  }
  // Spells
  const d = deriveSheet(c);
  for (const sc of d.spellcasting) {
    const k = c.classes.find((x) => x.slug === sc.classSlug)!;
    const nm = srd.classes[k.slug].name;
    const can = k.cantrips ?? [];
    if (can.length !== sc.cantrips) e.push(`${nm}: ${sc.cantrips} cantrips known, ${can.length} picked`);
    for (const s of can) { const sp = SPELL_BY_SLUG.get(s); if (!sp || sp.level !== 0 || !sp.classes.includes(k.slug)) e.push(`${spellName(s)} isn't a ${nm} cantrip`); }
    const list = k.spells ?? [];
    const secrets = k.secrets ?? [];
    const onList = (s: string) => { const sp = SPELL_BY_SLUG.get(s); return !!sp && sp.level >= 1 && sp.level <= sc.maxSpellLevel && (sp.classes.includes(k.slug) || sc.extraList.includes(s)); };
    if (sc.known != null) {
      if (list.length !== sc.known) e.push(`${nm}: ${sc.known} spells known, ${list.length} picked`);
      for (const s of list) if (!onList(s)) e.push(`${spellName(s)} isn't a ${nm} spell of level ${sc.maxSpellLevel} or lower`);
    }
    if (k.slug === "bard") {
      if (secrets.length !== (sc.secrets ?? 0)) e.push(`Magical Secrets: ${sc.secrets} picks, ${secrets.length} chosen`);
      for (const s of secrets) { const sp = SPELL_BY_SLUG.get(s); if (!sp || sp.level > Math.max(sc.maxSpellLevel, 0)) e.push(`${spellName(s)}: Magical Secrets spells must be of a level you can cast`); }
    }
    if (sc.spellbookMin != null) {
      if (list.length < sc.spellbookMin) e.push(`Wizard spellbook: at least ${sc.spellbookMin} spells (6 at level 1 + 2 per level), has ${list.length}`);
      for (const s of list) if (!onList(s)) e.push(`${spellName(s)} isn't a wizard spell you can copy yet`);
    }
    if (sc.prepared != null) {
      const prep = k.prepared ?? [];
      if (prep.length > sc.prepared) e.push(`${nm}: ${sc.prepared} spells prepared max, ${prep.length} chosen`);
      for (const s of prep) {
        if (k.slug === "wizard" ? !list.includes(s) : !onList(s)) e.push(`${spellName(s)} can't be prepared as a ${nm} spell`);
        if (sc.alwaysPrepared.includes(s)) e.push(`${spellName(s)} is always prepared from your subclass; free that slot`);
      }
    }
    if (new Set(list).size !== list.length || new Set(can).size !== can.length) e.push(`${nm}: a spell is picked twice`);
  }
  // Armor
  const gg = gear(c);
  if ((gg as any).wornCount > 1) e.push("You can wear only one suit of armor");
  if (!(c as any).dmAllowExtraAttunement) {
    if (c.inventory && c.inventory.filter((i) => i.attuned).length > 3) e.push("You can be attuned to at most 3 magic items");
    if (c.inventory?.some((i) => i.attuned && !i.requiresAttunement)) e.push("Only items that require attunement can be attuned");
  }
  if (gg.armor) {
    const a = srd.armor[gg.armor];
    const p = d.proficiencies.map((x) => x.toLowerCase());
    if (!a) e.push("Unknown armor");
    else if (!p.includes("all armor") && !p.includes(`${a.category} armor`)) e.push(`Not proficient with ${a.category} armor (${a.name})`);
  }
  if (gg.shield && !d.proficiencies.map((x) => x.toLowerCase()).includes("shields")) e.push("Not proficient with shields");
  // Same engine as "Check my numbers"
  for (const l of auditDerived(c, d).lines) if (!l.ok) e.push(`Number check: ${l.fix}`);
  return e;
}

/** Run sheet-audit ("Check my numbers") over the derived numbers. Any mismatch is a bug and fails validation. */
export function auditDerived(c: OfflineCharacter, d = deriveSheet(c)): { lines: AuditLine[]; notes: AuditNote[]; ok: boolean } {
  const first = c.classes[0];
  const lines: AuditLine[] = [];
  const notes: AuditNote[] = [];
  const hpBonus: { amount: number; why: string }[] = [];
  if (c.subrace === "hill-dwarf") hpBonus.push({ amount: d.totalLevel, why: "Dwarven Toughness" });
  const sorc = c.classes.find((k) => k.slug === "sorcerer");
  if (sorc?.subclass === "draconic") hpBonus.push({ amount: sorc.level, why: "Draconic Resilience" });
  for (const s of c.asi) if (s.kind === "custom-feat" && s.hpPerLevel) hpBonus.push({ amount: s.hpPerLevel * d.totalLevel, why: s.name });
  const single = c.classes.length === 1;
  const sc0 = d.spellcasting.find((s) => s.classSlug === first.slug);
  const main = auditSheet({
    classSlug: first.slug, level: d.totalLevel, abilities: d.abilities, maxHp: d.maxHp,
    levelHitDice: d.levelHitDice, hpRolls: d.hpRolls as number[], hpBonus,
    proficiencyBonus: d.pb, spellSaveDc: sc0?.saveDc, spellAttack: sc0?.attack,
    preparedCount: single ? sc0?.prepared : undefined,
    subclassSlug: first.subclass ?? null,
  });
  // hpRolls holes (average) need to be undefined, not missing: auditSheet treats undefined as fixed average
  lines.push(...main.lines.filter((l) => single || l.field !== "Prepared Spells"));
  notes.push(...main.notes);
  for (const k of c.classes.slice(1)) {
    const sc = d.spellcasting.find((s) => s.classSlug === k.slug);
    if (!sc) continue;
    const a = auditSheet({ classSlug: k.slug, level: d.totalLevel, abilities: d.abilities, spellSaveDc: sc.saveDc, spellAttack: sc.attack });
    lines.push(...a.lines.filter((l) => l.field.startsWith("Spell")).map((l) => ({ ...l, field: `${srd.classes[k.slug].name} ${l.field}` })));
  }
  for (const sc of d.spellcasting) if (sc.prepared != null && !single) {
    const k = c.classes.find((x) => x.slug === sc.classSlug)!;
    const a = auditSheet({ classSlug: k.slug, level: k.level, abilities: d.abilities, preparedCount: sc.prepared });
    lines.push(...a.lines.filter((l) => l.field === "Prepared Spells").map((l) => ({ ...l, field: `${srd.classes[k.slug].name} Prepared Spells` })));
  }
  return { lines, notes, ok: lines.every((l) => l.ok) };
}

// ---------------------------------------------------------------------------------------------
// Level up

export type LevelUpStepPlan = {
  classSlug: string; newClassLevel: number; newTotal: number; isNewClass: boolean;
  blocked: string[];
  hitDie: number; average: number;
  features: { slug: string; name: string; text: string }[];
  subclassFeatures: { slug: string; name: string; text: string }[];
  needSubclass: boolean; subclassOption: { slug: string; name: string; flavor: string };
  asi: boolean;
  expertise: { feature: string; count: number }[];
  featureChoices: { feature: string; name: string; count: number; options: { slug: string; name: string; text: string }[] }[];
  invocations?: { total: number; add: number; options: { slug: string; name: string; text: string }[] };
  multiclassSkill?: { choose: number; from: string[] };
  multiclassProficiencies: string[];
  cantripsAdd: number; spellsKnownAdd: number; canReplaceKnown: boolean; spellbookAdd: number; preparedMax?: number;
  secretsAdd: number; arcanumLevel?: number;
  maxSpellLevel: number;
  pbBefore: number; pbAfter: number;
  slotsBefore: number[]; slotsAfter: number[];
};

export function planLevelUp(c: OfflineCharacter, classSlug: string): LevelUpStepPlan {
  const cur = c.classes.find((k) => k.slug === classSlug);
  const isNew = !cur;
  const lvl = (cur?.level ?? 0) + 1;
  const blocked: string[] = [];
  if (totalLevel(c) >= 20) blocked.push("Already level 20");
  const { scores } = finalAbilities(c);
  if (isNew) {
    for (const k of c.classes) { const m = multiclassPrereq(k.slug, scores); if (m.length) blocked.push(`To multiclass out of ${srd.classes[k.slug].name} you need ${m.join(", ")}`); }
    const m = multiclassPrereq(classSlug, scores);
    if (m.length) blocked.push(`To multiclass into ${srd.classes[classSlug].name} you need ${m.join(", ")}`);
  }
  const cd = srd.classes[classSlug];
  const r = levelRow(classSlug, lvl);
  const prev = lvl > 1 ? levelRow(classSlug, lvl - 1) : null;
  const before = deriveSheet(c);
  const sub = cur?.subclass === cd.subclass.slug;
  const needSubclass = lvl === subclassLevel(classSlug);
  const feats = r.features.filter((f) => !/ability-score-improvement/.test(f));
  const subFeats = sub || needSubclass ? r.subclassFeatures : [];
  const featureChoices: LevelUpStepPlan["featureChoices"] = [];
  for (const f of [...r.features, ...subFeats]) {
    const ch = srd.features[f]?.choice;
    if (ch?.options && ch.kind !== "invocations") featureChoices.push({ feature: f, name: featureName(f), count: FEATURE_PICKS[f] ?? ch.choose, options: ch.options.map((o) => ({ ...o, text: srd.features[o.slug]?.text ?? "" })) });
  }
  let invocations: LevelUpStepPlan["invocations"];
  if (classSlug === "warlock") {
    const tot = Number((r.classSpecific as any).invocations_known ?? 0), was = Number(((prev?.classSpecific as any)?.invocations_known) ?? 0);
    if (tot) invocations = { total: tot, add: tot - was, options: (srd.features["eldritch-invocations"].choice?.options ?? []).map((o) => ({ ...o, text: srd.features[o.slug]?.text ?? "" })) };
  }
  const known = ["bard", "ranger", "sorcerer", "warlock"].includes(classSlug);
  const after = (() => {
    const slots = [...before.slots];
    const sim: OfflineCharacter = JSON.parse(JSON.stringify(c));
    const k = sim.classes.find((x) => x.slug === classSlug);
    if (k) k.level++; else sim.classes.push({ slug: classSlug, level: 1, skills: [] });
    try { return deriveSheet(sim); } catch { return { ...before, slots }; }
  })();
  const arcKey = Object.entries(r.classSpecific as any).find(([key, v]) => key.startsWith("mystic_arcanum") && Number(v) > 0 && !Number((prev?.classSpecific as any)?.[key] ?? 0));
  const scAfter = after.spellcasting.find((s) => s.classSlug === classSlug);
  return {
    classSlug, newClassLevel: lvl, newTotal: totalLevel(c) + 1, isNewClass: isNew, blocked,
    hitDie: cd.hitDie, average: fixedHpPerLevel(cd.hitDie),
    features: feats.map((f) => ({ slug: f, name: featureName(f), text: srd.features[f]?.text ?? "" })),
    subclassFeatures: subFeats.map((f) => ({ slug: f, name: featureName(f), text: srd.features[f]?.text ?? "" })),
    needSubclass, subclassOption: cd.subclass, asi: asiLevels(classSlug).includes(lvl),
    expertise: [...r.features, ...subFeats].filter((f) => EXPERTISE_FEATURES[f]).map((f) => ({ feature: f, count: EXPERTISE_FEATURES[f] })),
    featureChoices, invocations,
    multiclassSkill: isNew && MULTICLASS_SKILL[classSlug] ? { choose: 1, from: MULTICLASS_SKILL[classSlug].from === "any" ? Object.keys(srd.skills) : cd.skillChoices.from } : undefined,
    multiclassProficiencies: isNew ? cd.multiclassProficiencies : [],
    cantripsAdd: r.cantrips - (prev?.cantrips ?? 0),
    spellsKnownAdd: known ? r.spellsKnown - (prev?.spellsKnown ?? 0) : 0,
    canReplaceKnown: known && lvl > 1,
    spellbookAdd: classSlug === "wizard" ? (lvl === 1 ? 6 : 2) : 0,
    preparedMax: scAfter?.prepared,
    secretsAdd: classSlug === "bard" ? ([10, 14, 18].includes(lvl) ? 2 : 0) + (cur?.subclass === "lore" && lvl === 6 ? 2 : 0) : 0,
    arcanumLevel: arcKey ? Number(arcKey[0].split("_").pop()) : undefined,
    maxSpellLevel: scAfter?.maxSpellLevel ?? 0,
    pbBefore: before.pb, pbAfter: pbFor(totalLevel(c) + 1),
    slotsBefore: before.slots, slotsAfter: after.slots,
  };
}

export type LevelUpPick = {
  classSlug: string;
  hp: { method: "average" | "roll"; roll?: number };
  subclass?: string | null; customSubclass?: string | null;
  asi?: AsiChoice;
  expertise?: Record<string, string[]>;
  featureChoices?: Record<string, string[]>;
  invocations?: string[]; // full new list
  multiclassSkills?: string[];
  cantripsAdd?: string[]; spellsAdd?: string[]; replace?: { out: string; in: string } | null;
  prepared?: string[];
  secretsAdd?: string[]; arcanum?: string;
};

/** Apply a level-up. Throws with the validation errors if the result would break any rule or number. */
export function applyOfflineLevelUp(c: OfflineCharacter, p: LevelUpPick): OfflineCharacter {
  const plan = planLevelUp(c, p.classSlug);
  if (plan.blocked.length) throw new LevelUpError(plan.blocked);
  const n: OfflineCharacter = JSON.parse(JSON.stringify(c));
  let k = n.classes.find((x) => x.slug === p.classSlug);
  if (!k) { k = { slug: p.classSlug, level: 0, skills: p.multiclassSkills ?? [] }; n.classes.push(k); }
  k.level++;
  if (n.pendingLevelUps) n.pendingLevelUps--;
  n.hp.push({ classSlug: p.classSlug, method: p.hp.method, roll: p.hp.method === "roll" ? p.hp.roll : undefined });
  if (plan.needSubclass) { k.subclass = p.subclass ?? null; k.customSubclass = p.subclass ? null : p.customSubclass ?? null; }
  if (plan.asi && p.asi) n.asi.push({ ...(p.asi as any), at: `${p.classSlug}:${k.level}` });
  k.expertise = { ...(k.expertise ?? {}), ...(p.expertise ?? {}) };
  k.featureChoices = { ...(k.featureChoices ?? {}), ...(p.featureChoices ?? {}) };
  if (p.invocations) k.featureChoices["eldritch-invocations"] = p.invocations;
  k.cantrips = [...(k.cantrips ?? []), ...(p.cantripsAdd ?? [])];
  k.spells = [...(k.spells ?? []), ...(p.spellsAdd ?? [])];
  if (p.replace && plan.canReplaceKnown) k.spells = k.spells.map((s) => (s === p.replace!.out ? p.replace!.in : s));
  if (p.prepared) k.prepared = p.prepared;
  if (p.secretsAdd) k.secrets = [...(k.secrets ?? []), ...p.secretsAdd];
  if (p.arcanum && plan.arcanumLevel) k.arcanum = { ...(k.arcanum ?? {}), [plan.arcanumLevel]: p.arcanum };
  const d = deriveSheet(n);
  n.currentHp = Math.min(d.maxHp, (c.currentHp ?? deriveSheet(c).maxHp) + (d.maxHp - deriveSheet(c).maxHp));
  n.updatedAt = new Date().toISOString();
  const errs = validateCharacter(n);
  if (errs.length) throw new LevelUpError(errs);
  return n;
}
export class LevelUpError extends Error { constructor(public errors: string[]) { super(errors[0]); } }

// ---------------------------------------------------------------------------------------------
// New character

export function blankCharacter(id = `oc_${Date.now().toString(36)}`): OfflineCharacter {
  return { v: 1, id, name: "", race: "human", subrace: null, background: "acolyte", abilityMethod: "standard", base: { str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 }, classes: [{ slug: "fighter", level: 1, skills: [] }], hp: [], asi: [], equipment: [], armor: null, shield: false };
}

/** Starting equipment from class choices + background. `picks[i]` = chosen option index for class option i; `anyPicks` fill "any X" slots. */
/** Sensible default for an unpicked "any … weapon" choice so a new hero is never weaponless. */
export function defaultAnyPick(part: string): string[] {
  const p = part.toLowerCase();
  const cat = /martial/.test(p) ? "martial" : /simple/.test(p) ? "simple" : null;
  if (!cat) return [];
  const melee = /melee/.test(p);
  const pool = Object.values(srd.weapons).filter((w: any) => String(w.category).toLowerCase().includes(cat) && (!melee || !/ranged/i.test(String((w as any).range ?? (w as any).category))));
  const pref = cat === "martial" ? ["Longsword", "Battleaxe", "Warhammer"] : ["Mace", "Spear", "Handaxe"];
  const first = pref.find((n) => pool.some((w: any) => w.name === n)) ?? (pool[0] as any)?.name;
  if (!first) return [];
  return /\btwo\b/.test(p) ? [first, first] : [first];
}
export function startingEquipment(classSlug: string, background: string, picks: number[], anyPicks: Record<number, string[]> = {}) {
  const cd = srd.classes[classSlug];
  const items: string[] = [...cd.startingEquipment];
  cd.equipmentOptions.forEach((o, i) => {
    const ch = o.choices[picks[i] ?? 0] ?? "";
    // Split on ", " only before a new item ("Crossbow, light" and "Clothes, common" are one item).
    for (const part of ch.split(/, (?=\d+ × |[A-Z]|any )/)) if (part.startsWith("any ")) items.push(...(anyPicks[i]?.filter(Boolean).length ? anyPicks[i] : defaultAnyPick(part)));
    else if (part) items.push(part);
  });
  const bg = srd.backgrounds[background];
  if (bg) items.push(...bg.equipment);
  return { items, gold: bg?.gold ?? 0 };
}

// ---------------------------------------------------------------------------------------------
// Export for a DM's game

export function toHostCharacterPayload(c: OfflineCharacter) {
  const d = deriveSheet(c);
  const all = c.classes.flatMap((k) => [...(k.cantrips ?? []), ...(k.spells ?? []), ...(k.secrets ?? [])]);
  return {
    name: c.name, classSlug: c.classes[0].slug, raceSlug: c.race, speciesSlug: c.race, lineageSlug: c.subrace ?? null,
    backgroundSlug: c.background, subclassSlug: c.classes[0].subclass ?? null,
    level: d.totalLevel, maxHp: d.maxHp, currentHp: c.currentHp ?? d.maxHp, ac: d.ac, abilities: d.abilities,
    skills: Object.entries(d.skills).filter(([, v]) => v.proficient).map(([s]) => s),
    savingThrows: ABS.filter((a) => d.saves[a].proficient), spells: [...new Set(all)],
    feats: c.asi.flatMap((a) => (a.kind === "feat" ? [a.feat] : [])), proficiencyBonus: d.pb, speed: d.speed,
    hitDie: srd.classes[c.classes[0].slug].hitDie, gold: c.gold ?? 0,
    inventory: c.equipment.map((name) => ({ name, qty: 1 })),
    offlineSheet: c,
  };
}
/** Compact text code for pasting into a DM's game (base64url JSON). */
export function encodeOfflineSheet(c: OfflineCharacter): string {
  const json = JSON.stringify(c);
  const b = typeof btoa === "function" ? btoa(unescape(encodeURIComponent(json))) : Buffer.from(json, "utf8").toString("base64");
  return "tfc1_" + b.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function decodeOfflineSheet(code: string): OfflineCharacter {
  const s = code.trim().replace(/^tfc1_/, "").replace(/-/g, "+").replace(/_/g, "/");
  const json = typeof atob === "function" ? decodeURIComponent(escape(atob(s))) : Buffer.from(s, "base64").toString("utf8");
  const c = JSON.parse(json);
  if (c?.v !== 1 || !Array.isArray(c.classes)) throw new Error("Not a Tableforge character code");
  return c;
}

// ---------------------------------------------------------------------------------------------
// Suggestions (also used by tests to walk every class 1→20). The player can change any pick.

const PRIMARY: Record<string, Ab[]> = {
  barbarian: ["str", "con", "dex"], bard: ["cha", "dex", "con"], cleric: ["wis", "con", "str"], druid: ["wis", "con", "dex"],
  fighter: ["str", "con", "dex"], monk: ["dex", "wis", "con"], paladin: ["str", "cha", "con"], ranger: ["dex", "wis", "con"],
  rogue: ["dex", "con", "int"], sorcerer: ["cha", "con", "dex"], warlock: ["cha", "con", "dex"], wizard: ["int", "con", "dex"],
};
export function suggestAsi(c: OfflineCharacter, cls: string): AsiChoice {
  const { scores } = finalAbilities(c);
  const order = [...(PRIMARY[cls] ?? []), ...ABS];
  const a = order.find((x) => scores[x] <= 18);
  if (a) return { kind: "asi", plus: { [a]: 2 } };
  const ones = order.filter((x) => scores[x] <= 19).filter((x, i, arr) => arr.indexOf(x) === i).slice(0, 2);
  return { kind: "asi", plus: Object.fromEntries(ones.map((x) => [x, 1])) };
}
function pickN<T>(arr: T[], n: number, taken: T[] = []) { return arr.filter((x) => !taken.includes(x)).slice(0, Math.max(0, n)); }

export function suggestLevelUp(c: OfflineCharacter, cls: string): LevelUpPick {
  const plan = planLevelUp(c, cls);
  const k = c.classes.find((x) => x.slug === cls);
  const sim: OfflineCharacter = JSON.parse(JSON.stringify(c));
  const sk = sim.classes.find((x) => x.slug === cls);
  if (sk) sk.level++; else sim.classes.push({ slug: cls, level: 1, skills: [] });
  if (plan.needSubclass) sim.classes.find((x) => x.slug === cls)!.subclass = srd.classes[cls].subclass.slug;
  const d = deriveSheet(sim);
  const sc = d.spellcasting.find((s) => s.classSlug === cls);
  const pick: LevelUpPick = { classSlug: cls, hp: { method: "average" } };
  if (plan.needSubclass) pick.subclass = srd.classes[cls].subclass.slug;
  if (plan.asi) pick.asi = suggestAsi(c, cls);
  const owned = [...c.classes.flatMap((x) => x.skills), ...(srd.backgrounds[c.background]?.skills ?? c.customBackground?.skills ?? []), ...(raceOf(c)?.skills ?? []), ...(c.raceSkillChoices ?? [])];
  if (plan.multiclassSkill) pick.multiclassSkills = pickN(plan.multiclassSkill.from, 1, owned);
  const ownedAfter = [...owned, ...(pick.multiclassSkills ?? [])];
  const used = Object.values(k?.expertise ?? {}).flat();
  pick.expertise = {};
  for (const e of plan.expertise) { const p = pickN(ownedAfter, e.count, used); pick.expertise[e.feature] = p; used.push(...p); }
  pick.featureChoices = {};
  const allChoices = Object.values(k?.featureChoices ?? {}).flat();
  for (const f of plan.featureChoices) pick.featureChoices[f.feature] = pickN(f.options.map((o) => o.slug), f.count, allChoices);
  const cantrips = srd.spells.filter((s) => s.level === 0 && s.classes.includes(cls)).map((s) => s.slug);
  if (plan.cantripsAdd > 0) pick.cantripsAdd = pickN(cantrips, plan.cantripsAdd, k?.cantrips ?? []);
  const opts = sc ? srd.spells.filter((s) => s.level >= 1 && s.level <= sc.maxSpellLevel && (s.classes.includes(cls) || sc.extraList.includes(s.slug))).sort((a, b) => b.level - a.level).map((s) => s.slug) : [];
  const learnedNow = [...(k?.spells ?? [])];
  if (plan.spellsKnownAdd > 0) pick.spellsAdd = pickN(opts, plan.spellsKnownAdd, learnedNow);
  if (plan.spellbookAdd > 0) pick.spellsAdd = pickN(opts, plan.spellbookAdd, learnedNow);
  if (plan.invocations) {
    const cur = k?.featureChoices?.["eldritch-invocations"] ?? [];
    const free = plan.invocations.options.filter((o) => !(srd.features[o.slug]?.prereq ?? []).length).map((o) => o.slug);
    pick.invocations = [...cur, ...pickN(free, plan.invocations.add, cur)];
  }
  if (plan.secretsAdd) pick.secretsAdd = pickN(srd.spells.filter((s) => s.level >= 1 && s.level <= (sc?.maxSpellLevel ?? 1)).sort((a, b) => b.level - a.level).map((s) => s.slug), plan.secretsAdd, [...learnedNow, ...(pick.spellsAdd ?? []), ...(k?.secrets ?? [])]);
  if (plan.arcanumLevel) pick.arcanum = srd.spells.find((s) => s.level === plan.arcanumLevel && s.classes.includes("warlock"))?.slug;
  if (sc?.prepared != null) {
    const pool = cls === "wizard" ? [...learnedNow, ...(pick.spellsAdd ?? [])] : opts;
    pick.prepared = pickN(pool, sc.prepared, sc.alwaysPrepared);
  }
  return pick;
}

/** A valid level-1 character for a class with suggested picks (the builder starts from this). */
export function suggestNewCharacter(cls: string, opts: Partial<OfflineCharacter> = {}): OfflineCharacter {
  const c: OfflineCharacter = { ...blankCharacter(), name: "Adventurer", ...opts, classes: [{ slug: cls, level: 0, skills: [] }], hp: [], asi: [] };
  const order = [...(PRIMARY[cls] ?? []), ...ABS].filter((x, i, a) => a.indexOf(x) === i);
  if (!opts.base) c.base = Object.fromEntries(order.map((a, i) => [a, [15, 14, 13, 12, 10, 8][i]])) as Record<Ab, number>;
  const bgSkills = srd.backgrounds[c.background]?.skills ?? [];
  const race = raceOf(c);
  const taken = [...bgSkills, ...(race?.skills ?? []), ...(c.raceSkillChoices ?? [])];
  const cd = srd.classes[cls];
  const skills = pickN(cd.skillChoices.from, cd.skillChoices.choose, taken);
  // Level 1 = a "level up" from 0 with no HP step
  const tmp: OfflineCharacter = { ...c, classes: [{ slug: cls, level: 1, skills }] };
  if (subclassLevel(cls) === 1) tmp.classes[0].subclass = cd.subclass.slug;
  const r = levelRow(cls, 1);
  const k = tmp.classes[0];
  const owned = [...skills, ...taken];
  k.expertise = {}; k.featureChoices = {};
  for (const f of [...r.features, ...(k.subclass ? r.subclassFeatures : [])]) {
    if (EXPERTISE_FEATURES[f]) k.expertise[f] = owned.slice(0, EXPERTISE_FEATURES[f]);
    const ch = srd.features[f]?.choice;
    if (ch?.options && ch.kind !== "invocations") k.featureChoices[f] = ch.options.slice(0, FEATURE_PICKS[f] ?? ch.choose).map((o) => o.slug);
  }
  const d = deriveSheet(tmp);
  const sc = d.spellcasting.find((s) => s.classSlug === cls);
  if (sc) {
    k.cantrips = srd.spells.filter((s) => s.level === 0 && s.classes.includes(cls)).slice(0, sc.cantrips).map((s) => s.slug);
    const opts1 = srd.spells.filter((s) => s.level === 1 && (s.classes.includes(cls) || sc.extraList.includes(s.slug))).map((s) => s.slug);
    if (sc.known != null) k.spells = opts1.slice(0, sc.known);
    if (sc.spellbookMin != null) k.spells = opts1.slice(0, 6);
    if (sc.prepared != null) k.prepared = pickN(cls === "wizard" ? k.spells! : opts1, sc.prepared, sc.alwaysPrepared);
  }
  if (c.subrace === "high-elf" && !c.raceCantrip) tmp.raceCantrip = "fire-bolt";
  tmp.currentHp = deriveSheet(tmp).maxHp;
  return tmp;
}
