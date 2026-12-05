import type { Ability } from "./srd-chargen";

/**
 * Origin sub-choices at character creation (SRD 5.2.1 species/background/origin feats; SRD 5.1 races):
 * species skill picks (Skillful, Keen Senses, Skill Versatility), the 2024 human's Versatile origin feat,
 * and feat sub-choices (Magic Initiate list + spellcasting ability, Skilled's three skills).
 */
type Ent = { slug: string; name: string; data: any };

export const ALL_SKILLS = ["Acrobatics", "Animal Handling", "Arcana", "Athletics", "Deception", "History", "Insight", "Intimidation", "Investigation", "Medicine", "Nature", "Perception", "Performance", "Persuasion", "Religion", "Sleight of Hand", "Stealth", "Survival"];


export type SpeciesSkillRule = { fixed: string[]; choose: number; options: string[]; label: string };

export function speciesSkillRule(edition: "2024" | "2014", speciesSlug: string): SpeciesSkillRule {
  const none = { fixed: [], choose: 0, options: [], label: "" };
  if (edition === "2024") {
    if (speciesSlug === "elf") return { fixed: [], choose: 1, options: ["Insight", "Perception", "Survival"], label: "Keen Senses" };
    if (speciesSlug === "human") return { fixed: [], choose: 1, options: ALL_SKILLS, label: "Skillful" };
    return none;
  }
  if (speciesSlug === "elf") return { fixed: ["Perception"], choose: 0, options: [], label: "Keen Senses" };
  if (speciesSlug === "half-orc") return { fixed: ["Intimidation"], choose: 0, options: [], label: "Menacing" };
  if (speciesSlug === "half-elf") return { fixed: [], choose: 2, options: ALL_SKILLS, label: "Skill Versatility" };
  return none;
}

/** 2024 human: Versatile grants an Origin feat of your choice. */
export const speciesOriginFeat = (edition: "2024" | "2014", speciesSlug: string) => edition === "2024" && speciesSlug === "human";

export const MAGIC_INITIATE_ABILITIES: Ability[] = ["int", "wis", "cha"];
export const MAGIC_INITIATE_LIST_OPTIONS = ["cleric", "druid", "wizard"];

export type FeatSubChoice = { list?: string | null; ability?: Ability | null; skills?: string[] };
export type FeatSubSpec = { list?: string[]; fixedList?: string | null; ability?: Ability[]; skills?: number };

/** What a feat asks you to choose when you gain it. */
/** First unused skills from `options`, skipping ones already taken. */
export function pickUnusedSkills(need: number, options: string[], taken: string[]): string[] {
  const have = new Set(taken);
  return options.filter((s) => !have.has(s) && ALL_SKILLS.includes(s)).slice(0, need);
}

/**
 * Default species-skill and feat sub-picks so a first-time 2024 hero can be created after naming.
 * Keeps any current feat choices that are still valid; fills in the rest.
 */
export function suggestOriginPicks(input: {
  edition: "2024" | "2014";
  speciesSlug: string;
  background: Ent;
  originFeat?: string | null;
  baseSkills: string[];
  speciesSkills?: string[];
  featChoices?: Record<string, FeatSubChoice>;
}): { speciesSkills: string[]; featChoices: Record<string, FeatSubChoice> } {
  const rule = speciesSkillRule(input.edition, input.speciesSlug);
  const taken = [...input.baseSkills];
  const currentSpecies = input.speciesSkills ?? [];
  const speciesOk =
    rule.choose > 0 &&
    currentSpecies.length === rule.choose &&
    new Set(currentSpecies).size === currentSpecies.length &&
    currentSpecies.every((s) => rule.options.includes(s) && !taken.includes(s));
  const speciesSkills = rule.choose ? (speciesOk ? currentSpecies : pickUnusedSkills(rule.choose, rule.options, taken)) : [];
  taken.push(...speciesSkills);

  const bgFeat: string | null = input.background.data?.feat ?? null;
  const slugs: string[] = [];
  if (bgFeat) slugs.push(bgFeat);
  if (speciesOriginFeat(input.edition, input.speciesSlug) && input.originFeat && input.originFeat !== bgFeat) slugs.push(input.originFeat);

  const featChoices: Record<string, FeatSubChoice> = {};
  for (const slug of slugs) {
    const fixed = slug === bgFeat ? (input.background.data?.featNote ?? null) : null;
    const spec = featSubSpec(slug, fixed);
    if (!spec) continue;
    const cur = input.featChoices?.[slug] ?? {};
    const next: FeatSubChoice = {};
    if (spec.list) next.list = spec.fixedList ?? cur.list ?? spec.list[0];
    if (spec.ability) next.ability = cur.ability && spec.ability.includes(cur.ability) ? cur.ability : spec.ability[0];
    if (spec.skills) {
      const keep = (cur.skills ?? []).filter((s) => ALL_SKILLS.includes(s) && !taken.includes(s));
      const uniq = [...new Set(keep)];
      next.skills = uniq.length === spec.skills ? uniq : [...uniq, ...pickUnusedSkills(spec.skills - uniq.length, ALL_SKILLS, [...taken, ...uniq])];
      taken.push(...(next.skills ?? []));
    }
    featChoices[slug] = next;
  }
  return { speciesSkills, featChoices };
}

export function featSubSpec(slug: string, fixedList?: string | null): FeatSubSpec | null {
  if (slug === "magic-initiate") return { list: MAGIC_INITIATE_LIST_OPTIONS, fixedList: fixedList ? fixedList.toLowerCase() : null, ability: MAGIC_INITIATE_ABILITIES };
  if (slug === "skilled") return { skills: 3 };
  return null;
}

export function validateFeatSub(featName: string, spec: FeatSubSpec, sub: FeatSubChoice | undefined, haveSkills: string[]): string[] {
  const errors: string[] = [];
  const s = sub ?? {};
  if (spec.list) {
    const list = spec.fixedList ?? s.list;
    if (!list || !spec.list.includes(list)) errors.push(`${featName}: choose the Cleric, Druid, or Wizard spell list`);
    else if (spec.fixedList && s.list && s.list !== spec.fixedList) errors.push(`${featName}: your background sets the ${spec.fixedList} list`);
  }
  if (spec.ability && (!s.ability || !spec.ability.includes(s.ability))) errors.push(`${featName}: choose Intelligence, Wisdom, or Charisma as the spellcasting ability`);
  if (spec.skills) {
    const picks = s.skills ?? [];
    if (picks.length !== spec.skills || new Set(picks).size !== picks.length) errors.push(`${featName}: choose ${spec.skills} different skills`);
    else if (picks.some((p) => !ALL_SKILLS.includes(p))) errors.push(`${featName}: unknown skill`);
    else if (picks.some((p) => haveSkills.includes(p))) errors.push(`${featName}: pick skills you aren't already proficient in`);
  }
  return errors;
}

export type OriginInput = {
  edition: "2024" | "2014";
  background: Ent;
  species: Ent;
  /** Catalog feats (to check the Versatile pick is an Origin feat). */
  feats: Ent[];
  originFeat?: string | null;
  featChoices?: Record<string, FeatSubChoice>;
  speciesSkills?: string[];
  /** Skills already granted (background + class picks). */
  baseSkills: string[];
};

export type OriginResult = {
  errors: string[];
  feats: string[];
  /** Extra skills from species and feats (not background/class). */
  extraSkills: string[];
  featChoices: Record<string, FeatSubChoice>;
  magicInitiateList: string | null;
};

export function resolveOrigin(input: OriginInput): OriginResult {
  const errors: string[] = [];
  const bgFeat: string | null = input.background.data?.feat ?? null;
  const feats: string[] = bgFeat ? [bgFeat] : [];
  const rule = speciesSkillRule(input.edition, input.species.slug);
  let skills = [...new Set(input.baseSkills)];
  const extra: string[] = [];
  for (const f of rule.fixed) if (!skills.includes(f)) (skills.push(f), extra.push(f));
  if (rule.choose) {
    const picks = (input.speciesSkills ?? []).filter(Boolean);
    if (picks.length !== rule.choose || new Set(picks).size !== picks.length) errors.push(`${rule.label}: choose ${rule.choose} skill${rule.choose > 1 ? "s" : ""}`);
    else if (picks.some((p) => !rule.options.includes(p))) errors.push(`${rule.label}: choose from ${rule.options.join(", ")}`);
    else if (picks.some((p) => skills.includes(p))) errors.push(`${rule.label}: pick a skill you aren't already proficient in`);
    else for (const p of picks) (skills.push(p), extra.push(p));
  }
  if (speciesOriginFeat(input.edition, input.species.slug)) {
    const f = input.feats.find((x) => x.slug === input.originFeat);
    if (!input.originFeat) errors.push("Versatile: choose an Origin feat");
    else if (!f || f.data?.category !== "origin") errors.push("Versatile: that isn't an Origin feat");
    else if (feats.includes(f.slug)) errors.push(`Versatile: your background already gives ${f.name}; pick a different Origin feat`);
    else feats.push(f.slug);
  } else if (input.originFeat) errors.push("Only the human Versatile trait grants an extra Origin feat");
  const featChoices: Record<string, FeatSubChoice> = {};
  let magicInitiateList: string | null = null;
  for (const slug of feats) {
    const fixed = slug === bgFeat ? (input.background.data?.featNote ?? null) : null;
    const spec = featSubSpec(slug, fixed);
    if (!spec) continue;
    const name = input.feats.find((x) => x.slug === slug)?.name ?? slug;
    const sub = input.featChoices?.[slug];
    const errs = validateFeatSub(name, spec, sub, skills);
    errors.push(...errs);
    if (errs.length) continue;
    const clean: FeatSubChoice = {};
    if (spec.list) magicInitiateList = clean.list = spec.fixedList ?? sub!.list!;
    if (spec.ability) clean.ability = sub!.ability!;
    if (spec.skills) {
      clean.skills = [...sub!.skills!];
      for (const p of clean.skills) (skills.push(p), extra.push(p));
    }
    featChoices[slug] = clean;
  }
  skills = [...new Set(skills)];
  return { errors, feats, extraSkills: extra, featChoices, magicInitiateList };
}
