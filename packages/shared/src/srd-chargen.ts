import { lineageProficiencies } from "./house-2014";
import type { InventoryItem, SheetJson } from "./types";

/**
 * SRD character creation math (SRD 5.2.1 "Character Creation" / SRD 5.1 "Beyond 1st Level").
 * Pure: callers pass catalog entity data (from /api/catalogs/:id/entities?summary=1).
 */
export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8] as const;
export const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type Ability = (typeof ABILITIES)[number];

export const abilityMod = (score: number) => Math.floor((score - 10) / 2);
export const proficiencyBonusForLevel = (level: number) => Math.ceil(Math.max(1, level) / 4) + 1;

type Ent = { slug: string; name: string; data: any };
export type KitItem = { slug: string; name: string; qty: number };

export type SrdCharacterInput = {
  catalogId: string;
  edition: "2024" | "2014";
  level?: number;
  cls: Ent;
  species: Ent;
  lineageSlug?: string | null;
  background: Ent;
  /** Ability scores before background/species increases (e.g. standard array assignment). */
  baseAbilities: Record<Ability, number>;
  /** 2024: background increases — +2 one / +1 another, or +1 to all three listed abilities. */
  backgroundBonus?: { plus2: Ability; plus1: Ability } | "all";
  classKit?: number;
  backgroundKit?: number;
  skills?: string[];
  spells?: string[];
  /** slug -> item summary (category, baseAc, armorType, dexBonus, maxDexBonus) */
  itemInfo?: (slug: string) => any | undefined;
};

export function applyAbilityIncreases(input: SrdCharacterInput): Record<Ability, number> {
  const out = { ...input.baseAbilities };
  if (input.edition === "2024") {
    const allowed: Ability[] = input.background.data?.abilityScores ?? [];
    const bonus = input.backgroundBonus ?? "all";
    if (bonus === "all") for (const a of allowed) out[a] = Math.min(20, out[a] + 1);
    else {
      if (!allowed.includes(bonus.plus2) || !allowed.includes(bonus.plus1) || bonus.plus2 === bonus.plus1) {
        throw new Error(`Background ${input.background.name} increases only ${allowed.join(", ")} (+2/+1 to two different ones)`);
      }
      out[bonus.plus2] = Math.min(20, out[bonus.plus2] + 2);
      out[bonus.plus1] = Math.min(20, out[bonus.plus1] + 1);
    }
  } else {
    const bonuses = [...(input.species.data?.abilityBonuses ?? [])];
    const lineage = (input.species.data?.lineages ?? []).find((l: any) => l.slug === input.lineageSlug);
    if (lineage?.abilityBonuses) bonuses.push(...lineage.abilityBonuses);
    for (const b of bonuses) out[b.ability as Ability] = Math.min(20, (out[b.ability as Ability] ?? 10) + b.bonus);
  }
  return out;
}

export function startingKit(input: SrdCharacterInput): { items: KitItem[]; gold: number } {
  const items: KitItem[] = [];
  let gold = 0;
  const fillChoiceItems = (desc: string | null | undefined, got: KitItem[]): KitItem[] => {
    const d = String(desc ?? "");
    const slugs = new Set(got.map((i) => i.slug));
    const add = [...got];
    const push = (slug: string, name: string, qty = 1) => {
      if (!slugs.has(slug)) {
        add.push({ slug, name, qty });
        slugs.add(slug);
      }
    };
    // 5e-database often stores "any martial weapon" as an empty category pick, leaving a fighter/paladin with only a shield.
    if (/martial weapon and a shield/i.test(d) && slugs.has("shield") && add.every((i) => i.slug === "shield")) push("longsword", "Longsword");
    if (/holy symbol/i.test(d) && add.length === 0) push("amulet", "Holy Symbol (Amulet)");
    if (/druidic focus/i.test(d) && add.length === 0) push("sprig-of-mistletoe", "Druidic Focus (Sprig of Mistletoe)");
    if (/arcane focus/i.test(d) && add.length === 0) push("orb", "Arcane Focus (Orb)");
    if (/any simple weapon/i.test(d) && add.length === 0) push("dagger", "Dagger");
    return add;
  };
  const addKit = (opts: any, idx: number) => {
    const kit = opts?.options?.[idx] ?? opts?.options?.[0];
    const filled = fillChoiceItems(opts?.desc, kit?.items ?? []);
    items.push(...filled);
    gold += kit?.gp ?? 0;
  };
  const c = input.cls.data ?? {};
  const b = input.background.data ?? {};
  if (Array.isArray(c.startingEquipmentOptions)) for (const o of c.startingEquipmentOptions.slice(0, 1)) addKit(o, input.classKit ?? 0);
  if (Array.isArray(c.startingEquipmentFixed)) items.push(...c.startingEquipmentFixed);
  if (Array.isArray(c.startingEquipmentChoices)) for (const o of c.startingEquipmentChoices) addKit(o, 0);
  if (Array.isArray(b.equipmentOptions)) for (const o of b.equipmentOptions.slice(0, 1)) addKit(o, input.backgroundKit ?? 0);
  if (Array.isArray(b.equipmentFixed)) items.push(...b.equipmentFixed);
  if (typeof b.gold === "number") gold += b.gold;
  // merge duplicates
  const merged = new Map<string, KitItem>();
  for (const it of items) {
    const prev = merged.get(it.slug);
    merged.set(it.slug, prev ? { ...prev, qty: prev.qty + it.qty } : { ...it });
  }
  return { items: [...merged.values()], gold };
}

/** AC from carried armor (SRD armor table) or class Unarmored Defense, else 10 + Dex. */
export function computeArmorClass(clsSlug: string, abilities: Record<Ability, number>, items: KitItem[], itemInfo?: (slug: string) => any) {
  const dex = abilityMod(abilities.dex);
  let body: any = null;
  let shield = 0;
  for (const it of items) {
    const info = itemInfo?.(it.slug);
    if (!info || info.category !== "armor" || info.baseAc == null) continue;
    if (info.armorType === "shield") shield = Math.max(shield, info.baseAc);
    else if (!body || info.baseAc > body.baseAc) body = info;
  }
  let ac: number;
  if (body) {
    const cap = body.armorType === "medium" ? (body.maxDexBonus ?? 2) : body.maxDexBonus;
    ac = body.baseAc + (body.dexBonus === false || body.armorType === "heavy" ? 0 : cap != null && cap > 0 ? Math.min(dex, cap) : dex);
  } else if (clsSlug === "barbarian") ac = 10 + dex + abilityMod(abilities.con);
  else if (clsSlug === "monk" && !shield) ac = 10 + dex + abilityMod(abilities.wis);
  else ac = 10 + dex;
  return ac + shield;
}

export function buildSrdSheet(input: SrdCharacterInput): SheetJson {
  const level = input.level ?? 1;
  const abilities = applyAbilityIncreases(input);
  const hitDie: number = input.cls.data?.hitDie ?? 8;
  const con = abilityMod(abilities.con);
  // Level 1: max hit die + Con; later levels use the fixed average (die/2 + 1) + Con.
  // Dwarven Toughness (2024 dwarf; 2014 hill dwarf): +1 HP per level.
  const lineage = (input.species.data?.lineages ?? []).find((l: any) => l.slug === input.lineageSlug);
  const traitNames = [...(input.species.data?.traits ?? []), ...(lineage?.traits ?? [])].map((t: any) => String(t?.name ?? ""));
  const toughness = traitNames.some((n) => /^Dwarven Toughness/i.test(n)) ? level : 0;
  const maxHp = Math.max(1, hitDie + con + (level - 1) * (hitDie / 2 + 1 + con)) + toughness;
  const kit = startingKit(input);
  const inventory: InventoryItem[] = kit.items.map((i) => {
    const info = input.itemInfo?.(i.slug);
    const armorType = info?.armorType as string | undefined;
    const isWornArmor = info?.category === "armor" || Boolean(armorType);
    return {
      slug: i.slug,
      name: i.name,
      qty: i.qty,
      category: info?.category,
      // Starting armor and shields are worn, so AC math matches the sheet total.
      ...(isWornArmor ? { equipped: true } : {}),
    };
  });
  const bgSkills: string[] = input.background.data?.skillProficiencies ?? [];
  const skills = [...new Set([...bgSkills, ...(input.skills ?? [])])];
  const allowed: string[] = input.cls.data?.skillChoices?.options ?? [];
  const chosen = (input.skills ?? []).filter((s) => !bgSkills.includes(s));
  const need = input.cls.data?.skillChoices?.choose ?? 0;
  if (chosen.some((s) => allowed.length && !allowed.includes(s))) {
    throw new Error(`${input.cls.name} skill choices must come from: ${allowed.join(", ")}`);
  }
  if (need && chosen.length > need) throw new Error(`${input.cls.name} chooses ${need} skills`);
  const speed = input.species.data?.speed ?? 30;
  return {
    catalogId: input.catalogId,
    classSlug: input.cls.slug,
    level,
    maxHp,
    currentHp: maxHp,
    ac: computeArmorClass(input.cls.slug, abilities, kit.items, input.itemInfo),
    abilities,
    gold: kit.gold,
    inventory,
    conditions: [],
    speciesSlug: input.species.slug,
    lineageSlug: input.lineageSlug ?? null,
    backgroundSlug: input.background.slug,
    subclassSlug: null,
    skills,
    savingThrows: input.cls.data?.savingThrows ?? [],
    spells: input.spells ?? [],
    feats: input.background.data?.feat ? [input.background.data.feat] : [],
    proficiencyBonus: proficiencyBonusForLevel(level),
    speed,
    hitDie,
    proficiencies: lineageProficiencies(input.lineageSlug),
  };
}

/** Spellcasting counts at a level from the class levels table (2024: prepared_spells; 2014: spells_known/prepared by formula). */
export function spellAllowance(cls: Ent, level: number, abilities?: Record<Ability, number>) {
  const row = (cls.data?.levels ?? []).find((l: any) => l.level === level);
  const sc = row?.spellcasting;
  if (!sc && !cls.data?.spellcasting) return { cantrips: 0, spells: 0, maxSpellLevel: 0 };
  const slots = sc ? Object.entries(sc).filter(([k, v]) => k.startsWith("spell_slots_level_") && Number(v) > 0) : [];
  const maxSpellLevel = slots.length ? Math.max(...slots.map(([k]) => Number(k.split("_").pop()))) : 0;
  let spells = sc?.prepared_spells ?? sc?.spells_known ?? 0;
  if (!spells && maxSpellLevel && abilities && cls.data?.spellcasting?.ability) {
    // SRD 5.1 prepared casters: ability modifier + class level (minimum 1)
    const half = ["paladin"].includes(cls.slug) ? Math.floor(level / 2) : level;
    spells = Math.max(1, abilityMod(abilities[cls.data.spellcasting.ability as Ability]) + half);
  }
  return { cantrips: sc?.cantrips_known ?? 0, spells, maxSpellLevel };
}
