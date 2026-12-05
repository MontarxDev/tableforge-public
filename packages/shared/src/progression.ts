/**
 * Character growth rules engine (pure; shared by host validation and the client wizard).
 *
 * SRD 5.2.1 ("2024") and SRD 5.1 ("2014"):
 *  - XP thresholds / Proficiency Bonus by total character level (Character Advancement table).
 *  - Gaining a level: choose a class (multiclassing needs 13+ in the primary abilities of the
 *    current classes AND the new one), roll the class Hit Die or take the fixed value
 *    (die/2 + 1) + Con modifier (minimum 1), record class features from the class table,
 *    choose a subclass at the subclass level, Ability Score Improvement / feat, spells.
 *  - Multiclass spell slots: full casters add their levels; Paladin/Ranger add half
 *    (2024 rounds up, 2014 rounds down); Eldritch Knight / Arcane Trickster a third (down).
 *    Pact Magic stays separate. One spellcasting class → that class's own table.
 *  - Raising Constitution raises the HP maximum by 1 per character level (retroactive).
 */
import { abilityMod, ABILITIES, type Ability } from "./srd-chargen";
import { ALL_SKILLS, featSubSpec, validateFeatSub, type FeatSubChoice } from "./origin";
import { spellcastingProfile, type Edition, type SpellcastingProfile, type SpellbookState } from "./spellbook";
type Ent = { slug: string; name: string; data: any; textMarkdown?: string };

export type ClassLevel = { slug: string; level: number; subclassSlug?: string | null; hitDie?: number };

export const XP_THRESHOLDS = [0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000];

export function levelForXp(xp: number): number {
  let lvl = 1;
  for (let i = 0; i < XP_THRESHOLDS.length; i++) if (xp >= XP_THRESHOLDS[i]) lvl = i + 1;
  return lvl;
}
export const xpForLevel = (level: number) => XP_THRESHOLDS[Math.max(1, Math.min(20, level)) - 1];
export const profBonusForTotal = (level: number) => Math.ceil(Math.max(1, Math.min(20, level)) / 4) + 1;

/** Multiclass Spellcaster table (identical in SRD 5.1 and 5.2.1): caster level → slots per spell level 1..9. */
export const MULTICLASS_SLOTS: number[][] = [
  [],
  [2],
  [3],
  [4, 2],
  [4, 3],
  [4, 3, 2],
  [4, 3, 3],
  [4, 3, 3, 1],
  [4, 3, 3, 2],
  [4, 3, 3, 3, 1],
  [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1],
  [4, 3, 3, 3, 2, 1],
  [4, 3, 3, 3, 2, 1, 1],
  [4, 3, 3, 3, 2, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 2, 1, 1],
];

const FULL = new Set(["bard", "cleric", "druid", "sorcerer", "wizard"]);
const HALF = new Set(["paladin", "ranger"]);
const THIRD_SUBCLASSES = new Set(["eldritch-knight", "arcane-trickster"]);

export function subclassLevelFor(edition: Edition, classSlug: string) {
  if (edition === "2024") return 3;
  return ({ cleric: 1, sorcerer: 1, warlock: 1, druid: 2, wizard: 2 } as Record<string, number>)[classSlug] ?? 3;
}

/** The sheet's class levels (older sheets only have classSlug/level/subclassSlug). */
export function classLevels(sheet: { classSlug: string; level: number; subclassSlug?: string | null; hitDie?: number; classes?: ClassLevel[] }): ClassLevel[] {
  if (Array.isArray(sheet.classes) && sheet.classes.length) return sheet.classes.map((c) => ({ ...c }));
  return [{ slug: sheet.classSlug, level: Math.max(1, sheet.level || 1), subclassSlug: sheet.subclassSlug ?? null, hitDie: sheet.hitDie }];
}
export const totalLevel = (classes: ClassLevel[]) => classes.reduce((n, c) => n + c.level, 0);

export type PrereqCheck = { ok: boolean; missing: string[] };
const ABBR: Record<string, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };

function prereqsOf(cls: Ent): Array<{ ability: string; min: number }> {
  return Array.isArray(cls.data?.multiclassPrereqs) ? cls.data.multiclassPrereqs : [];
}
function meets(cls: Ent, abilities: Record<string, number>): string[] {
  const p = prereqsOf(cls);
  const miss = p.filter((r) => (abilities[r.ability] ?? 10) < r.min);
  if (!miss.length) return [];
  // SRD 5.1 Fighter is "Strength 13 or Dexterity 13"; data lists none (2024 has none either).
  return miss.map((r) => `${cls.name}: ${ABBR[r.ability] ?? r.ability} ${r.min}+`);
}

/** Multiclassing prerequisites: your current classes AND the new class. */
export function multiclassCheck(current: Ent[], next: Ent, abilities: Record<string, number>): PrereqCheck {
  if (current.some((c) => c.slug === next.slug)) return { ok: true, missing: [] };
  const missing = [...current.flatMap((c) => meets(c, abilities)), ...meets(next, abilities)];
  return { ok: missing.length === 0, missing };
}

/** Does this class have its Spellcasting (not Pact Magic) feature at this class level? */
export function hasSlotCasting(cls: Ent, level: number) {
  if (!cls.data?.spellcasting || cls.slug === "warlock") return false;
  const row = (cls.data?.levels ?? []).find((l: any) => l.level === level)?.spellcasting;
  if (!row) return false;
  for (let i = 1; i <= 9; i++) if (Number(row[`spell_slots_level_${i}`]) > 0) return true;
  return false;
}

export function casterLevelContribution(edition: Edition, cls: ClassLevel): number {
  if (FULL.has(cls.slug)) return cls.level;
  if (HALF.has(cls.slug)) return edition === "2024" ? Math.ceil(cls.level / 2) : Math.floor(cls.level / 2);
  if (cls.subclassSlug && THIRD_SUBCLASSES.has(cls.subclassSlug)) return Math.floor(cls.level / 3);
  return 0;
}

/** Spell slots for the whole character (null when the single-class table applies). */
export function multiclassSlots(edition: Edition, classes: ClassLevel[], getClass: (slug: string) => Ent | undefined): { casterLevel: number; slots: Record<string, number> } | null {
  const casters = classes.filter((c) => {
    const e = getClass(c.slug);
    return e && hasSlotCasting(e, c.level);
  });
  if (casters.length < 2) return null;
  const lvl = Math.min(20, casters.reduce((n, c) => n + casterLevelContribution(edition, c), 0));
  const slots: Record<string, number> = {};
  (MULTICLASS_SLOTS[lvl] ?? []).forEach((n, i) => n > 0 && (slots[String(i + 1)] = n));
  return { casterLevel: lvl, slots };
}

// ----------------------------------------------------------------------------------------------
// Feats

export type FeatInfo = { slug: string; name: string; category: string | null; ok: boolean; reason?: string; abilityOptions: Ability[]; abilityMax: number; repeatable: boolean };

/** "Increase your Strength or Dexterity score by 1, to a maximum of 20" → options. */
export function featAbilityIncrease(feat: Ent): { options: Ability[]; max: number } {
  const t = String(feat.textMarkdown ?? "");
  const m = t.match(/Increase (one ability score of your choice|your ([A-Za-z, ]+?) score) by 1, to a maximum of (\d+)/i);
  if (!m) return { options: [], max: 20 };
  const max = Number(m[3]) || 20;
  if (/one ability score/i.test(m[1])) return { options: [...ABILITIES], max };
  const names = (m[2] ?? "").toLowerCase();
  const options = ABILITIES.filter((a) => names.includes(ABBR[a].toLowerCase()));
  return { options, max };
}

export function featEligibility(edition: Edition, feat: Ent, ctx: { totalLevel: number; abilities: Record<string, number>; feats: string[]; slot: "asi" | "epic" | "fighting-style" | "origin" }): FeatInfo {
  const d = feat.data ?? {};
  const cat: string | null = d.category ?? null;
  const inc = featAbilityIncrease(feat);
  const base = { slug: feat.slug, name: feat.name, category: cat, abilityOptions: inc.options, abilityMax: inc.max, repeatable: Boolean(d.repeatable) };
  const no = (reason: string) => ({ ...base, ok: false, reason });
  if (!d.repeatable && ctx.feats.includes(feat.slug)) return no("Already taken");
  if (edition === "2024") {
    if (ctx.slot === "fighting-style") return cat === "fighting-style" ? { ...base, ok: true } : no("Not a Fighting Style feat");
    if (ctx.slot === "origin") return cat === "origin" ? { ...base, ok: true } : no("Not an Origin feat");
    if (cat === "epic-boon" && ctx.totalLevel < 19) return no("Level 19+");
    if (cat === "fighting-style") return no("Only with the Fighting Style feature");
    const lvl = String(d.prerequisite ?? "").match(/Level (\d+)\+/);
    if (lvl && ctx.totalLevel < Number(lvl[1])) return no(`Level ${lvl[1]}+`);
    const opt = String(d.prerequisiteOptions ?? "");
    const ab = opt.match(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)(?: or (Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma))? (\d+)\+/);
    if (ab) {
      const need = Number(ab[3]);
      const keys = [ab[1], ab[2]].filter(Boolean).map((n) => ABILITIES.find((a) => ABBR[a] === n)!);
      if (!keys.some((k) => (ctx.abilities[k] ?? 10) >= need)) return no(opt);
    }
    return { ...base, ok: true };
  }
  // SRD 5.1: optional feats in place of an ASI; prerequisite like "STR 13".
  const pm = String(d.prerequisite ?? "").match(/\b(STR|DEX|CON|INT|WIS|CHA)\s*(\d+)/i);
  if (pm && (ctx.abilities[pm[1].toLowerCase()] ?? 10) < Number(pm[2])) return no(`${pm[1].toUpperCase()} ${pm[2]}+`);
  return { ...base, ok: true };
}

// ----------------------------------------------------------------------------------------------
// Level-up plan

export type FeatureView = { name: string; text: string; source: string; level: number };
export type LevelUpPlan = {
  edition: Edition;
  classSlug: string;
  className: string;
  isNewClass: boolean;
  prereqs: PrereqCheck;
  fromLevel: number;
  toLevel: number;
  classLevel: number;
  hitDie: number;
  conMod: number;
  hpAverage: number;
  hpMax: number;
  bonusHpPerLevel: number;
  proficiencyBonus: number;
  proficiencyBonusUp: boolean;
  features: FeatureView[];
  subclass: { required: boolean; current: string | null; options: Array<{ slug: string; name: string; summary: string }> };
  asi: { kind: "asi" | "epic" } | null;
  fightingStyle: { options: Array<{ slug: string; name: string; text: string }> } | null;
  expertise: { count: number; options: string[] } | null;
  multiclassGains: string[];
  multiclassSkill: { count: number; options: string[] } | null;
  slotsBefore: Record<string, number>;
  notes: string[];
};

function cleanText(t: string) {
  return String(t ?? "")
    .split(/\n\[[^\]]+\]\n/)[0]
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .trim()
    .slice(0, 900);
}

const SUBCLASS_PLACEHOLDER = /(\bSubclass$|\bfeature$|^Primal Path$|^Bard College$|^Divine Domain$|^Druid Circle$|^Martial Archetype$|^Monastic Tradition$|^Sacred Oath$|^Ranger Archetype$|^Roguish Archetype$|^Sorcerous Origin$|^Otherworldly Patron$|^Arcane Tradition$)/;


const MC_GAINS: Record<Edition, Record<string, { gains: string[]; skill?: { count: number; fromClass: boolean } }>> = {
  "2024": {
    barbarian: { gains: ["Martial weapons", "Shields"] },
    bard: { gains: ["One Musical Instrument", "Light armor"], skill: { count: 1, fromClass: false } },
    cleric: { gains: ["Light and Medium armor", "Shields"] },
    druid: { gains: ["Light armor", "Shields"] },
    fighter: { gains: ["Martial weapons", "Light and Medium armor", "Shields"] },
    monk: { gains: [] },
    paladin: { gains: ["Martial weapons", "Light and Medium armor", "Shields"] },
    ranger: { gains: ["Martial weapons", "Light and Medium armor", "Shields"], skill: { count: 1, fromClass: true } },
    rogue: { gains: ["Thieves' Tools", "Light armor"], skill: { count: 1, fromClass: true } },
    sorcerer: { gains: [] },
    warlock: { gains: ["Light armor"] },
    wizard: { gains: [] },
  },
  "2014": {
    barbarian: { gains: ["Shields", "Simple and Martial weapons"] },
    bard: { gains: ["Light armor", "One musical instrument"], skill: { count: 1, fromClass: false } },
    cleric: { gains: ["Light and Medium armor", "Shields"] },
    druid: { gains: ["Light and Medium armor", "Shields (druids will not wear metal)"] },
    fighter: { gains: ["Light and Medium armor", "Shields", "Simple and Martial weapons"] },
    monk: { gains: ["Simple weapons", "Shortswords"] },
    paladin: { gains: ["Light and Medium armor", "Shields", "Simple and Martial weapons"] },
    ranger: { gains: ["Light and Medium armor", "Shields", "Simple and Martial weapons"], skill: { count: 1, fromClass: true } },
    rogue: { gains: ["Light armor", "Thieves' tools"], skill: { count: 1, fromClass: true } },
    sorcerer: { gains: [] },
    warlock: { gains: ["Light armor", "Simple weapons"] },
    wizard: { gains: [] },
  },
};

export type PlanInput = {
  edition: Edition;
  sheet: { classSlug: string; level: number; subclassSlug?: string | null; hitDie?: number; classes?: ClassLevel[]; abilities: Record<string, number>; skills?: string[]; expertise?: string[]; speciesSlug?: string; lineageSlug?: string | null; feats?: string[]; fightingStyles?: string[] };
  classSlug: string;
  getClass: (slug: string) => Ent | undefined;
  subclassesFor: (classSlug: string) => Ent[];
  getSubclass: (slug: string) => Ent | undefined;
};

export function levelUpPlan(p: PlanInput): LevelUpPlan {
  const classes = classLevels(p.sheet as any);
  const cls = p.getClass(p.classSlug);
  if (!cls) throw new Error(`Unknown class ${p.classSlug}`);
  const fromLevel = totalLevel(classes);
  if (fromLevel >= 20) throw new Error("Already level 20");
  const existing = classes.find((c) => c.slug === cls.slug);
  const isNewClass = !existing;
  const currentEnts = classes.map((c) => p.getClass(c.slug)).filter(Boolean) as Ent[];
  const prereqs = isNewClass ? multiclassCheck(currentEnts, cls, p.sheet.abilities) : { ok: true, missing: [] };
  const classLevel = (existing?.level ?? 0) + 1;
  const hitDie = Number(cls.data?.hitDie) || 8;
  const conMod = abilityMod(Number(p.sheet.abilities?.con ?? 10));
  const toughness = hasToughness(p.sheet) ? 1 : 0;
  const row = (cls.data?.levels ?? []).find((l: any) => l.level === classLevel) ?? { features: [] };
  const subNeed = subclassLevelFor(p.edition, cls.slug);
  const currentSub = existing?.subclassSlug ?? null;
  const subRequired = classLevel === subNeed && !currentSub;
  const subEnt = currentSub ? p.getSubclass(currentSub) : undefined;
  const features: FeatureView[] = [];
  const featText = (name: string) => (cls.data?.features ?? []).find((f: any) => f.name === name && (f.level ?? classLevel) <= classLevel)?.text ?? "";
  for (const name of row.features ?? []) {
    if (SUBCLASS_PLACEHOLDER.test(name) && classLevel !== subNeed) {
      for (const f of (subEnt?.data?.features ?? []).filter((f: any) => f.level === classLevel)) features.push({ name: f.name, text: cleanText(f.text), source: subEnt!.name, level: classLevel });
      if (!subEnt) features.push({ name, text: "Your subclass grants a feature at this level.", source: cls.name, level: classLevel });
      continue;
    }
    if (/^Fighting Style: /.test(name)) continue;
    features.push({ name, text: cleanText(featText(name)), source: cls.name, level: classLevel });
  }
  // Subclass features already active in the subclass entity at this level (2014 subclass-level features).
  if (subEnt && !(row.features ?? []).some((n: string) => SUBCLASS_PLACEHOLDER.test(n))) {
    for (const f of (subEnt.data?.features ?? []).filter((f: any) => f.level === classLevel)) features.push({ name: f.name, text: cleanText(f.text), source: subEnt.name, level: classLevel });
  }
  const names: string[] = row.features ?? [];
  const asi = names.includes("Ability Score Improvement") ? { kind: "asi" as const } : names.includes("Epic Boon") ? { kind: "epic" as const } : null;
  let fightingStyle: LevelUpPlan["fightingStyle"] = null;
  if (names.includes("Fighting Style")) {
    const opts = (cls.data?.features ?? []).filter((f: any) => /^Fighting Style: /.test(f.name)).map((f: any) => ({ slug: slugify(f.name.replace(/^Fighting Style: /, "")), name: f.name.replace(/^Fighting Style: /, ""), text: cleanText(f.text) }));
    fightingStyle = { options: opts };
  }
  let expertise: LevelUpPlan["expertise"] = null;
  {
    const have = new Set(p.sheet.expertise ?? []);
    const prof = (p.sheet.skills ?? []).filter((s) => !have.has(s));
    if (names.includes("Expertise")) expertise = { count: 2, options: prof };
    // SRD 5.2.1: Wizard "Scholar" (one of six knowledge skills) and Ranger "Deft Explorer" (one skill) grant Expertise too.
    else if (p.edition === "2024" && names.includes("Scholar")) expertise = { count: 1, options: prof.filter((s) => ["Arcana", "History", "Investigation", "Medicine", "Nature", "Religion"].includes(s)) };
    else if (p.edition === "2024" && names.includes("Deft Explorer")) expertise = { count: 1, options: prof };
  }
  const mc = MC_GAINS[p.edition][cls.slug] ?? { gains: [] };
  const multiclassGains = isNewClass && classes.length ? [`${cls.name} Hit Point Die (d${hitDie})`, ...mc.gains] : [];
  const multiclassSkill = isNewClass && classes.length && mc.skill ? { count: mc.skill.count, options: (mc.skill.fromClass ? (cls.data?.skillChoices?.options ?? []) : ALL_SKILLS).filter((s: string) => !(p.sheet.skills ?? []).includes(s)) } : null;
  const notes: string[] = [];
  if (isNewClass && classes.length) notes.push(`Multiclassing into ${cls.name}: you gain only some of its starting proficiencies, and its level 1 features.`);
  const pbNew = profBonusForTotal(fromLevel + 1);
  return {
    edition: p.edition,
    classSlug: cls.slug,
    className: cls.name,
    isNewClass,
    prereqs,
    fromLevel,
    toLevel: fromLevel + 1,
    classLevel,
    hitDie,
    conMod,
    hpAverage: Math.max(1, Math.floor(hitDie / 2) + 1 + conMod) + toughness,
    hpMax: Math.max(1, hitDie + conMod) + toughness,
    bonusHpPerLevel: toughness,
    proficiencyBonus: pbNew,
    proficiencyBonusUp: pbNew > profBonusForTotal(fromLevel),
    features,
    subclass: {
      required: subRequired,
      current: currentSub,
      options: subRequired ? p.subclassesFor(cls.slug).map((s) => ({ slug: s.slug, name: s.name, summary: String(s.data?.summary ?? s.data?.description ?? "").slice(0, 220) })) : [],
    },
    asi,
    fightingStyle,
    expertise,
    multiclassGains,
    multiclassSkill,
    slotsBefore: {},
    notes,
  };
}

function hasToughness(sheet: PlanInput["sheet"]) {
  return (sheet.speciesSlug === "dwarf" && !sheet.lineageSlug) || sheet.lineageSlug === "hill-dwarf" || (sheet.speciesSlug === "dwarf" && sheet.lineageSlug === "hill-dwarf");
}

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// ----------------------------------------------------------------------------------------------
// Apply

export type LevelUpChoices = {
  classSlug: string;
  hp: { method: "average" | "roll"; roll?: number };
  subclassSlug?: string | null;
  asi?: { mode: "asi"; plus: Partial<Record<Ability, number>> } | { mode: "feat"; feat: string; ability?: Ability | null; sub?: FeatSubChoice } | null;
  fightingStyle?: string | null;
  expertise?: string[];
  skill?: string | null;
};

export type GrowthSheet = PlanInput["sheet"] & { maxHp: number; currentHp: number; proficiencyBonus?: number; level: number; featChoices?: Record<string, any>; levelHistory?: LevelRecord[]; proficiencies?: string[] };
export type LevelRecord = { level: number; classSlug: string; classLevel: number; hp: number; method: "average" | "roll" | "max"; roll?: number; choices?: Record<string, any>; at?: string };

/** Validate choices against the plan; returns errors (empty = OK). */
export function validateLevelUp(p: PlanInput, plan: LevelUpPlan, c: LevelUpChoices, feats: Ent[]): string[] {
  const errors: string[] = [];
  if (!plan.prereqs.ok) errors.push(`Multiclassing needs ${plan.prereqs.missing.join(", ")}`);
  if (c.hp?.method === "roll") {
    if (!Number.isInteger(c.hp.roll) || c.hp.roll! < 1 || c.hp.roll! > plan.hitDie) errors.push(`Hit Die roll must be 1–${plan.hitDie}`);
  } else if (c.hp?.method !== "average") errors.push("Choose Roll or Average for hit points");
  if (plan.subclass.required) {
    if (!c.subclassSlug) errors.push(`Choose a ${plan.className} subclass`);
    else if (!plan.subclass.options.some((o) => o.slug === c.subclassSlug)) errors.push(`${c.subclassSlug} is not a ${plan.className} subclass`);
  } else if (c.subclassSlug && c.subclassSlug !== plan.subclass.current) errors.push("No subclass choice at this level");
  if (plan.asi) {
    const a = c.asi;
    if (!a) errors.push(plan.asi.kind === "epic" ? "Choose an Epic Boon (or another feat)" : "Choose an Ability Score Improvement or a feat");
    else if (a.mode === "asi") {
      if (plan.edition === "2024" && plan.asi.kind === "epic") {
        // Ability Score Improvement feat is allowed for an Epic Boon slot ("another feat you qualify for").
      }
      const vals = Object.entries(a.plus ?? {}).filter(([, v]) => Number(v) > 0);
      const sum = vals.reduce((n, [, v]) => n + Number(v), 0);
      if (sum !== 2 || vals.some(([, v]) => Number(v) > 2) || vals.length > 2) errors.push("Ability Score Improvement: +2 to one score or +1 to two");
      for (const [k, v] of vals) {
        if (!ABILITIES.includes(k as Ability)) errors.push(`Unknown ability ${k}`);
        else if ((p.sheet.abilities[k] ?? 10) + Number(v) > 20) errors.push(`${k.toUpperCase()} can't go above 20`);
      }
    } else if (a.mode === "feat") {
      const f = feats.find((x) => x.slug === a.feat);
      if (!f) errors.push(`Unknown feat ${a.feat}`);
      else {
        const info = featEligibility(plan.edition, f, { totalLevel: plan.toLevel, abilities: p.sheet.abilities, feats: p.sheet.feats ?? [], slot: plan.asi.kind === "epic" ? "epic" : "asi" });
        if (!info.ok) errors.push(`${f.name}: ${info.reason}`);
        if (f.slug === "ability-score-improvement") errors.push("Pick the Ability Score Improvement option instead");
        if (info.abilityOptions.length) {
          if (!a.ability || !info.abilityOptions.includes(a.ability)) errors.push(`${f.name}: choose which ability increases (${info.abilityOptions.map((x) => x.toUpperCase()).join("/")})`);
          else if ((p.sheet.abilities[a.ability] ?? 10) + 1 > info.abilityMax) errors.push(`${a.ability.toUpperCase()} is already at ${info.abilityMax}`);
        }
        const spec = featSubSpec(f.slug);
        if (spec) {
          if (f.slug === "magic-initiate" && (p.sheet.feats ?? []).includes("magic-initiate")) errors.push("Tableforge tracks one Magic Initiate list per character — pick another feat");
          else errors.push(...validateFeatSub(f.name, spec, a.sub, [...(p.sheet.skills ?? [])]));
        }
      }
    }
  } else if (c.asi) errors.push("No Ability Score Improvement at this level");
  if (plan.fightingStyle) {
    const have = p.sheet.fightingStyles ?? [];
    if (plan.edition === "2024") {
      const f = c.fightingStyle ? feats.find((x) => x.slug === c.fightingStyle && x.data?.category === "fighting-style") : null;
      if (!f) errors.push("Choose a Fighting Style feat");
      else if ((p.sheet.feats ?? []).includes(f.slug)) errors.push(`You already have ${f.name}`);
    } else {
      if (!c.fightingStyle || !plan.fightingStyle.options.some((o) => o.slug === c.fightingStyle)) errors.push("Choose a Fighting Style");
      else if (have.includes(c.fightingStyle)) errors.push("You can't take the same Fighting Style twice");
    }
  }
  if (plan.expertise) {
    const ex = c.expertise ?? [];
    const need = Math.min(plan.expertise.count, plan.expertise.options.length);
    if (ex.length !== need || new Set(ex).size !== ex.length || ex.some((s) => !plan.expertise!.options.includes(s))) errors.push(`Expertise: choose ${need} skills you're proficient in`);
  }
  if (plan.multiclassSkill) {
    if (!c.skill || !plan.multiclassSkill.options.includes(c.skill)) errors.push(`Choose a ${plan.className} skill proficiency`);
  }
  return errors;
}

/** Apply a validated level-up. Spellbook changes are applied separately by the caller. */
export function applyLevelUp<S extends GrowthSheet>(sheet: S, plan: LevelUpPlan, c: LevelUpChoices, feats: Ent[]): S {
  const classes = classLevels(sheet as any);
  const idx = classes.findIndex((x) => x.slug === plan.classSlug);
  if (idx >= 0) classes[idx] = { ...classes[idx], level: plan.classLevel, hitDie: plan.hitDie, subclassSlug: c.subclassSlug ?? classes[idx].subclassSlug ?? null };
  else classes.push({ slug: plan.classSlug, level: 1, hitDie: plan.hitDie, subclassSlug: c.subclassSlug ?? null });
  const abilities = { ...sheet.abilities };
  const featsOut = [...(sheet.feats ?? [])];
  const featChoices = { ...(sheet.featChoices ?? {}) };
  if (c.asi?.mode === "asi") for (const [k, v] of Object.entries(c.asi.plus)) abilities[k] = Math.min(20, (abilities[k] ?? 10) + Number(v || 0));
  const fa = c.asi;
  if (fa && fa.mode === "feat") {
    const f = feats.find((x) => x.slug === fa.feat)!;
    featsOut.push(f.slug);
    if (fa.ability) {
      const max = featAbilityIncrease(f).max;
      abilities[fa.ability] = Math.min(max, (abilities[fa.ability] ?? 10) + 1);
      featChoices[`${f.slug}@${plan.toLevel}`] = { ability: fa.ability };
    }
    if (featSubSpec(f.slug) && fa.sub) featChoices[featChoices[f.slug] ? `${f.slug}@${plan.toLevel}` : f.slug] = { ...fa.sub, ...(fa.ability ? { abilityIncrease: fa.ability } : {}) } as any;
  }
  let fightingStyles = [...(sheet.fightingStyles ?? [])];
  if (plan.fightingStyle && c.fightingStyle) {
    if (plan.edition === "2024") featsOut.push(c.fightingStyle);
    else fightingStyles = [...fightingStyles, c.fightingStyle];
  }
  // HP: roll or fixed value + Con; Con increases are retroactive (1 HP per character level).
  const conBefore = abilityMod(Number(sheet.abilities?.con ?? 10));
  const conAfter = abilityMod(Number(abilities.con ?? 10));
  const base = c.hp.method === "roll" ? Number(c.hp.roll) : Math.floor(plan.hitDie / 2) + 1;
  const gain = Math.max(1, base + conBefore) + plan.bonusHpPerLevel + (conAfter - conBefore) * plan.toLevel;
  const primary = classes[0];
  const skills = [...(sheet.skills ?? [])];
  if (c.skill && !skills.includes(c.skill)) skills.push(c.skill);
  if (fa && fa.mode === "feat" && fa.feat === "skilled") for (const sk of fa.sub?.skills ?? []) if (!skills.includes(sk)) skills.push(sk);
  const expertise = [...new Set([...(sheet.expertise ?? []), ...(c.expertise ?? [])])];
  const proficiencies = [...new Set([...(sheet.proficiencies ?? []), ...plan.multiclassGains.filter((g) => !/Hit Point Die/.test(g))])];
  if ((c.subclassSlug === "death-domain" || c.subclassSlug === "death") && !proficiencies.some((p) => /martial weapons/i.test(p))) proficiencies.push("martial weapons");
  const record: LevelRecord = { level: plan.toLevel, classSlug: plan.classSlug, classLevel: plan.classLevel, hp: gain, method: c.hp.method, roll: c.hp.method === "roll" ? c.hp.roll : undefined, choices: { subclass: c.subclassSlug ?? undefined, asi: c.asi ?? undefined, fightingStyle: c.fightingStyle ?? undefined, expertise: c.expertise, skill: c.skill ?? undefined } };
  return {
    ...sheet,
    classes,
    classSlug: primary.slug,
    subclassSlug: primary.subclassSlug ?? null,
    hitDie: primary.hitDie ?? sheet.hitDie,
    level: plan.toLevel,
    abilities,
    feats: featsOut,
    featChoices,
    fightingStyles,
    skills,
    expertise,
    proficiencies,
    maxHp: sheet.maxHp + gain,
    currentHp: sheet.currentHp + gain,
    proficiencyBonus: plan.proficiencyBonus,
    levelHistory: [...(sheet.levelHistory ?? []), record],
  };
}

/** Class primary abilities from structured data, or parsed from "Strength or Dexterity" text. */
export function primaryAbilitiesOf(data: { primaryAbility?: string[] | null; primaryAbilityText?: string | null } | null | undefined): Ability[] {
  const listed = (data?.primaryAbility ?? []).filter((a): a is Ability => (ABILITIES as readonly string[]).includes(a));
  if (listed.length) return listed;
  const text = String(data?.primaryAbilityText ?? "").toLowerCase();
  if (!text) return [];
  return ABILITIES.filter((a) => text.includes(ABBR[a].toLowerCase()));
}

export type LevelUpRecommendation = {
  choices: LevelUpChoices;
  reasons: { hp: string; subclass?: string; asi?: string; style?: string; expertise?: string; skill?: string };
};

/** Beginner-friendly picks: average HP, the first subclass, and +2 to the class's primary ability. */
export function recommendLevelUp(plan: LevelUpPlan, sheet: PlanInput["sheet"], primaryAbility: string[] = []): LevelUpRecommendation {
  const choices = autoChoices(plan, sheet, primaryAbility);
  const reasons: LevelUpRecommendation["reasons"] = {
    hp: `Take the average (${plan.hpAverage}) — a steady gain, recommended while you're learning.`,
  };
  if (choices.subclassSlug) {
    const name = plan.subclass.options.find((o) => o.slug === choices.subclassSlug)?.name ?? choices.subclassSlug;
    reasons.subclass = `${name} is a solid first subclass — you can still pick a different one.`;
  }
  if (choices.asi?.mode === "asi" && choices.asi.plus) {
    const bits = Object.entries(choices.asi.plus)
      .filter(([, v]) => Number(v) > 0)
      .map(([k, v]) => `${ABBR[k] ?? k} +${v}`);
    if (bits.length) reasons.asi = `Raise ${bits.join(" and ")} — your class's primary ${bits.length > 1 ? "abilities" : "ability"}.`;
  }
  if (choices.fightingStyle) {
    const name =
      plan.fightingStyle?.options.find((o) => o.slug === choices.fightingStyle)?.name ??
      (choices.fightingStyle === "defense" ? "Defense" : choices.fightingStyle);
    reasons.style = `${name} is a reliable default Fighting Style.`;
  }
  if (choices.expertise?.length) reasons.expertise = `Suggested expertise: ${choices.expertise.join(", ")}.`;
  if (choices.skill) reasons.skill = `Suggested skill: ${choices.skill}.`;
  return { choices, reasons };
}

/** Defaults for a quick (DM "skip the wizard") level-up: average HP, first subclass, +2 to the best primary ability. */
export function autoChoices(plan: LevelUpPlan, sheet: PlanInput["sheet"], primaryAbility: string[] = []): LevelUpChoices {
  const c: LevelUpChoices = { classSlug: plan.classSlug, hp: { method: "average" } };
  if (plan.subclass.required) c.subclassSlug = plan.subclass.options[0]?.slug ?? null;
  if (plan.asi) {
    const order = [...primaryAbility, "con", "dex", "str", "wis", "int", "cha"].filter((a, i, arr) => arr.indexOf(a) === i) as Ability[];
    const a2 = order.find((a) => (sheet.abilities[a] ?? 10) <= 18);
    if (a2) c.asi = { mode: "asi", plus: { [a2]: 2 } };
    else {
      const a1 = order.filter((a) => (sheet.abilities[a] ?? 10) <= 19).slice(0, 2);
      c.asi = a1.length === 2 ? { mode: "asi", plus: { [a1[0]]: 1, [a1[1]]: 1 } } : null;
    }
  }
  if (plan.fightingStyle) c.fightingStyle = plan.edition === "2024" ? "defense" : plan.fightingStyle.options.find((o) => !(sheet.fightingStyles ?? []).includes(o.slug))?.slug ?? null;
  if (plan.expertise) c.expertise = plan.expertise.options.slice(0, Math.min(plan.expertise.count, plan.expertise.options.length));
  if (plan.multiclassSkill) c.skill = plan.multiclassSkill.options[0] ?? null;
  return c;
}

// ----------------------------------------------------------------------------------------------
// Ability score generation

export const POINT_BUY_COST: Record<number, number> = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };
export const POINT_BUY_BUDGET = 27;
export type AbilityMethod = "standard" | "pointbuy" | "roll";

export function pointBuySpent(scores: Record<string, number>): number {
  return ABILITIES.reduce((n, a) => n + (POINT_BUY_COST[scores[a]] ?? 999), 0);
}

/** Validate base scores (before background/species increases) for a generation method. */
export function validateBaseAbilities(method: AbilityMethod, scores: Record<string, number>, rolled?: number[] | null): string[] {
  const vals = ABILITIES.map((a) => Number(scores[a]));
  if (vals.some((v) => !Number.isInteger(v))) return ["All six ability scores are required"];
  const sorted = [...vals].sort((a, b) => b - a).join();
  if (method === "standard") return sorted === "15,14,13,12,10,8" ? [] : ["Standard array: assign 15, 14, 13, 12, 10 and 8 once each"];
  if (method === "pointbuy") {
    if (vals.some((v) => v < 8 || v > 15)) return ["Point buy scores are 8–15 before increases"];
    const spent = pointBuySpent(scores);
    return spent > POINT_BUY_BUDGET ? [`Point buy: ${spent}/${POINT_BUY_BUDGET} points spent`] : [];
  }
  if (!rolled || rolled.length !== 6) return ["Roll your ability scores first"];
  return sorted === [...rolled].sort((a, b) => b - a).join() ? [] : ["Rolled scores must match your six rolls"];
}

/** 4d6, drop the lowest. */
export function roll4d6DropLowest(rng: () => number = Math.random): { dice: number[]; total: number; dropped: number } {
  const dice = Array.from({ length: 4 }, () => 1 + Math.floor(rng() * 6));
  const dropped = Math.min(...dice);
  return { dice, dropped, total: dice.reduce((a, b) => a + b, 0) - dropped };
}

// ----------------------------------------------------------------------------------------------
// Spellcasting for the whole character (multiclass aware)


/**
 * The primary class drives the spellbook lists (cantrips/known/prepared). Every other spellcasting
 * class adds two pick lists sized exactly as if single-classed at its class level (SRD: "determine
 * what spells you know and can prepare for each class individually"): `mc:<class>:cantrips` and
 * `mc:<class>:spells` (levels 1..that class's own highest slot level). Slots come from the
 * Multiclass Spellcaster table when two or more classes have Spellcasting; Pact Magic is separate.
 */
export function characterSpellProfile(input: {
  edition: Edition;
  sheet: { classSlug: string; level: number; subclassSlug?: string | null; classes?: ClassLevel[]; abilities: Record<string, number>; lineageSlug?: string | null; speciesSlug?: string | null; feats?: string[] };
  getClass: (slug: string) => Ent | undefined;
  background?: Ent | null;
  options?: SpellbookState["options"];
}): SpellcastingProfile {
  const classes = classLevels(input.sheet as any);
  const primary = classes[0];
  const pEnt = input.getClass(primary.slug);
  if (!pEnt) throw new Error(`Unknown class ${primary.slug}`);
  const total = totalLevel(classes);
  const base = spellcastingProfile({
    edition: input.edition,
    cls: pEnt as any,
    level: primary.level,
    abilities: input.sheet.abilities,
    subclassSlug: primary.subclassSlug ?? null,
    lineageSlug: input.sheet.lineageSlug ?? null,
    speciesSlug: input.sheet.speciesSlug ?? null,
    feats: input.sheet.feats ?? [],
    background: (input.background as any) ?? null,
    options: input.options,
  });
  // Species spells unlock by character level (3rd/5th), not class level.
  if (classes.length > 1 || total !== primary.level) {
    const lin = spellcastingProfile({ edition: input.edition, cls: pEnt as any, level: total, abilities: input.sheet.abilities, subclassSlug: null, lineageSlug: input.sheet.lineageSlug ?? null, speciesSlug: input.sheet.speciesSlug ?? null, feats: [], background: null, options: input.options });
    for (const g of lin.grants) if (g.freeCast && !base.grants.some((x) => x.slug === g.slug)) base.grants.push(g);
  }
  if (classes.length < 2) return base;
  const profile: SpellcastingProfile = { ...base, grants: [...base.grants], pools: [...base.pools], notes: [...base.notes], slots: { ...base.slots } };
  let firstCaster: SpellcastingProfile | null = base.isCaster ? base : null;
  const slotClasses: Array<{ slug: string; own: Record<string, number> }> = [];
  if (hasSlotCasting(pEnt, primary.level)) slotClasses.push({ slug: primary.slug, own: base.slots });
  for (const c of classes.slice(1)) {
    const e = input.getClass(c.slug);
    if (!e?.data?.spellcasting) continue;
    const sp = spellcastingProfile({ edition: input.edition, cls: e as any, level: c.level, abilities: input.sheet.abilities, subclassSlug: c.subclassSlug ?? null, options: input.options });
    if (!firstCaster) firstCaster = sp;
    if (hasSlotCasting(e, c.level)) slotClasses.push({ slug: c.slug, own: sp.slots });
    if (sp.pact) profile.pact = sp.pact;
    for (const g of sp.grants) if (!profile.grants.some((x) => x.slug === g.slug)) profile.grants.push({ ...g });
    if (sp.cantripsMax > 0) profile.pools.push({ key: `mc:${c.slug}:cantrips`, label: `${e.name} cantrips`, list: c.slug, count: sp.cantripsMax, maxLevel: 0, source: e.name });
    const count = sp.mode === "known" ? sp.knownMax : sp.preparedMax;
    const top = sp.pact ? sp.pact.level : sp.maxSpellLevel;
    if (count > 0 && top > 0) profile.pools.push({ key: `mc:${c.slug}:spells`, label: `${e.name} spells (level 1–${top})`, list: c.slug, count, maxLevel: top, minLevel: 1, source: e.name });
    profile.notes.push(`${e.name} ${c.level}: ${sp.cantripsMax ? `${sp.cantripsMax} cantrips, ` : ""}${count} ${sp.mode === "known" ? "spells known" : "prepared spells"} up to level ${top || "—"} (${e.name} spell list).`);
  }
  if (slotClasses.length >= 2) {
    const mc = multiclassSlots(input.edition, classes, input.getClass)!;
    profile.slots = mc.slots;
    profile.notes.push(`Multiclass spellcaster level ${mc.casterLevel}: spell slots from the Multiclass Spellcaster table. Pick each class's spells as if single-classed; you can cast them with any slot.`);
  } else if (slotClasses.length === 1) profile.slots = { ...slotClasses[0].own };
  else profile.slots = {};
  if (!profile.isCaster && firstCaster) {
    profile.ability = firstCaster.ability;
    profile.abilityMod = firstCaster.abilityMod;
    profile.attackBonus = firstCaster.attackBonus;
    profile.saveDC = firstCaster.saveDC;
  }
  profile.proficiencyBonus = profBonusForTotal(total);
  if (profile.ability) {
    profile.attackBonus = profile.proficiencyBonus + profile.abilityMod;
    profile.saveDC = 8 + profile.proficiencyBonus + profile.abilityMod;
  }
  profile.hasSpells = profile.hasSpells || profile.pools.length > 0 || Boolean(profile.pact);
  return profile;
}
