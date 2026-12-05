/**
 * Tableforge house rules for 2014 tables.
 * Mechanics only. The words are ours. This is not the SRD and it is not text from a published book.
 * Death Domain, Toll the Dead, Oath of the Ancients, Mountain Dwarf, Soldier, and Charlatan live here.
 */

export const HOUSE_SOURCE = "tableforge-house";

export type ResourcePool = { used: number; max: number };
export type LayPool = { left: number; max: number };
export type ClassResourcePools = {
  channelDivinity: ResourcePool;
  layOnHands: LayPool;
  divineSense: ResourcePool;
};

type ClassBit = { slug: string; level: number };

function classBits(sheet: { classSlug?: string; level?: number; classes?: ClassBit[] }): ClassBit[] {
  if (sheet.classes?.length) return sheet.classes.map((c) => ({ slug: c.slug, level: c.level }));
  if (!sheet.classSlug) return [];
  return [{ slug: sheet.classSlug, level: sheet.level ?? 1 }];
}

/** 2014 Channel Divinity uses: cleric 1 at 2, 2 at 6, 3 at 18. Paladin 1 from 3rd level. */
export function channelDivinityMax(classSlug: string, level: number): number {
  if (classSlug === "cleric") return level >= 18 ? 3 : level >= 6 ? 2 : level >= 2 ? 1 : 0;
  if (classSlug === "paladin") return level >= 3 ? 1 : 0;
  return 0;
}

export function resourceCaps(sheet: { classSlug?: string; level?: number; classes?: ClassBit[]; abilities?: Record<string, number> }): ClassResourcePools {
  const bits = classBits(sheet);
  let channel = 0;
  let lay = 0;
  let sense = 0;
  const cha = Math.floor(((sheet.abilities?.cha ?? 10) - 10) / 2);
  for (const c of bits) {
    channel = Math.max(channel, channelDivinityMax(c.slug, c.level));
    if (c.slug === "paladin") {
      lay = 5 * c.level;
      sense = Math.max(1, 1 + cha);
    }
  }
  return {
    channelDivinity: { used: 0, max: channel },
    layOnHands: { left: lay, max: lay },
    divineSense: { used: 0, max: sense },
  };
}

export function syncClassResources(sheet: {
  classSlug?: string;
  level?: number;
  classes?: ClassBit[];
  abilities?: Record<string, number>;
  resources?: ClassResourcePools;
}): ClassResourcePools {
  const caps = resourceCaps(sheet);
  const prev = sheet.resources;
  const layMax = caps.layOnHands.max;
  const layPrevMax = prev?.layOnHands?.max ?? layMax;
  const layLeft = Math.min(layMax, (prev?.layOnHands?.left ?? layMax) + Math.max(0, layMax - layPrevMax));
  return {
    channelDivinity: { max: caps.channelDivinity.max, used: Math.min(prev?.channelDivinity?.used ?? 0, caps.channelDivinity.max) },
    layOnHands: { max: layMax, left: layLeft },
    divineSense: { max: caps.divineSense.max, used: Math.min(prev?.divineSense?.used ?? 0, caps.divineSense.max) },
  };
}

export function rechargeResources(pools: ClassResourcePools, kind: "short" | "long"): ClassResourcePools {
  if (kind === "short") return { ...pools, channelDivinity: { ...pools.channelDivinity, used: 0 } };
  return {
    channelDivinity: { ...pools.channelDivinity, used: 0 },
    layOnHands: { max: pools.layOnHands.max, left: pools.layOnHands.max },
    divineSense: { ...pools.divineSense, used: 0 },
  };
}

export function spendChannelUse(pools: ClassResourcePools): { pools: ClassResourcePools; error?: string } {
  if (pools.channelDivinity.used >= pools.channelDivinity.max) return { pools, error: "No Channel Divinity left" };
  return { pools: { ...pools, channelDivinity: { ...pools.channelDivinity, used: pools.channelDivinity.used + 1 } } };
}

/** Lay on Hands: spend hit points from the pool, or 5 to end one disease or one poison. */
export function spendLayOnHands(pools: ClassResourcePools, amount: number, cure = false): { pools: ClassResourcePools; healed: number; cured: boolean; error?: string } {
  const cost = cure ? 5 : Math.max(0, Math.floor(amount));
  if (cost <= 0) return { pools, healed: 0, cured: false, error: "Spend at least 1 point" };
  if (pools.layOnHands.left < cost) return { pools, healed: 0, cured: false, error: "Not enough Lay on Hands" };
  return {
    pools: { ...pools, layOnHands: { ...pools.layOnHands, left: pools.layOnHands.left - cost } },
    healed: cure ? 0 : cost,
    cured: cure,
  };
}

export function spendDivineSense(pools: ClassResourcePools): { pools: ClassResourcePools; error?: string } {
  if (pools.divineSense.used >= pools.divineSense.max) return { pools, error: "No Divine Sense left" };
  return { pools: { ...pools, divineSense: { ...pools.divineSense, used: pools.divineSense.used + 1 } } };
}

/** Touch of Death: extra necrotic on a melee hit, 5 + twice the cleric level. */
export function touchOfDeathDamage(clericLevel: number): number {
  return 5 + 2 * Math.max(1, clericLevel);
}

/**
 * Divine Smite. 2d8 radiant, +1d8 per slot level above 1st, maximum 5d8,
 * plus 1d8 against an undead or a fiend (that die sits on top of the cap). A critical hit doubles the dice.
 */
export function smiteDice(slotLevel: number, opts: { undeadOrFiend?: boolean; crit?: boolean } = {}): { count: number; faces: 8; type: "radiant" } {
  const slot = Math.max(1, Math.min(9, Math.floor(slotLevel)));
  const base = Math.min(5, 1 + slot);
  const extra = opts.undeadOrFiend ? 1 : 0;
  const count = (base + extra) * (opts.crit ? 2 : 1);
  return { count, faces: 8, type: "radiant" };
}

export function lowestSlotLevel(remaining: Record<string, number>): number | null {
  for (let i = 1; i <= 9; i++) if ((remaining[String(i)] ?? 0) > 0) return i;
  return null;
}

export function spendSpellSlot<S extends { slotsUsed?: Record<string, number> }>(state: S, level: number): S {
  const slotsUsed = { ...(state.slotsUsed ?? {}) };
  const key = String(level);
  slotsUsed[key] = (slotsUsed[key] ?? 0) + 1;
  return { ...state, slotsUsed };
}

/** Toll the Dead: 1 die at 1st, 2 at 5th, 3 at 11th, 4 at 17th. d12 if the target is missing any hit points, otherwise d8. */
export function tollDamageDice(casterLevel: number, missingHp: boolean): { count: number; faces: 8 | 12 } {
  const count = casterLevel >= 17 ? 4 : casterLevel >= 11 ? 3 : casterLevel >= 5 ? 2 : 1;
  return { count, faces: missingHp ? 12 : 8 };
}

export function isNecromancyCantrip(spell: { data?: Record<string, unknown> }): boolean {
  return Number(spell.data?.level ?? 0) === 0 && /necro/i.test(String(spell.data?.school ?? ""));
}

/**
 * Reaper: a necromancy cantrip may catch a second creature within 5 feet.
 * Improved Reaper (cleric 17): the same for a necromancy spell of 1st through 5th level.
 */
export function reaperAllows(subclassSlug: string | null | undefined, spell: { data?: Record<string, unknown> }, targetCount: number, betweenFt: number, clericLevel = 1): boolean {
  if (subclassSlug !== "death-domain" && subclassSlug !== "death") return false;
  if (targetCount !== 2 || betweenFt > 5) return false;
  const level = Number(spell.data?.level ?? 0);
  if (!/necro/i.test(String(spell.data?.school ?? ""))) return false;
  if (level === 0) return true;
  return clericLevel >= 17 && level >= 1 && level <= 5;
}

/** Destroy Undead: at these cleric levels, a failed save destroys undead of this CR or lower. */
export function destroyUndeadCr(clericLevel: number): number | null {
  if (clericLevel >= 17) return 4;
  if (clericLevel >= 14) return 3;
  if (clericLevel >= 11) return 2;
  if (clericLevel >= 8) return 1;
  if (clericLevel >= 5) return 0.5;
  return null;
}

export function turnUndeadOutcome(input: { distFt: number; canPerceive: boolean; saveTotal: number; dc: number; cr: number; clericLevel: number }): "out-of-range" | "unaware" | "saved" | "destroyed" | "turned" {
  if (input.distFt > 30) return "out-of-range";
  if (!input.canPerceive) return "unaware";
  if (input.saveTotal >= input.dc) return "saved";
  const cap = destroyUndeadCr(input.clericLevel);
  if (cap != null && input.cr <= cap) return "destroyed";
  return "turned";
}

/** Turn the Faithless: fey and fiends, Wisdom save, turned on a failure. No destroy. */
export function turnFaithlessOutcome(input: { distFt: number; canPerceive: boolean; kind: string; saveTotal: number; dc: number }): "out-of-range" | "unaware" | "not-that-kind" | "saved" | "turned" {
  if (input.distFt > 30) return "out-of-range";
  if (!/\b(fey|fiend)\b/i.test(input.kind)) return "not-that-kind";
  if (!input.canPerceive) return "unaware";
  if (input.saveTotal >= input.dc) return "saved";
  return "turned";
}

/** Nature's Wrath: the creature picks Strength or Dexterity. Failure restrains it. */
export function naturesWrathRestrained(saveTotal: number, dc: number): boolean {
  return saveTotal < dc;
}

/** Temp HP does not stack. Keep the higher pool. */
export function higherTempHp(current: number, incoming: number): number {
  return Math.max(0, Math.floor(current) || 0, Math.floor(incoming) || 0);
}

/** 2014 exhaustion, cumulative. Level 6 is death. */
export const EXHAUSTION_2014 = [
  "",
  "Disadvantage on ability checks",
  "Speed halved",
  "Disadvantage on attack rolls and saving throws",
  "Hit point maximum halved",
  "Speed reduced to 0",
  "Death",
];

export function exhaustionEffects(level: number): string[] {
  const n = Math.max(0, Math.min(6, Math.floor(level)));
  return EXHAUSTION_2014.slice(1, n + 1);
}

export function exhaustionSpeed(speedFt: number, level: number): number {
  const n = Math.floor(level);
  if (n >= 5) return 0;
  if (n >= 2) return Math.floor(speedFt / 2);
  return speedFt;
}

export function effectiveMaxHp(maxHp: number, level: number): number {
  if (Math.floor(level) >= 4) return Math.max(1, Math.floor(maxHp / 2));
  return maxHp;
}

/** A long rest removes one level only when the creature had food and drink. */
export function restExhaustion(level: number, food: boolean): number {
  const n = Math.max(0, Math.floor(level));
  if (!food || n <= 0) return n;
  return n - 1;
}

export type AttuneItem = { attuned?: boolean; requiresAttunement?: boolean; equipped?: boolean; bonusAc?: number; name?: string };

export function attunedCount(items: AttuneItem[] | undefined): number {
  return (items ?? []).filter((i) => i.attuned).length;
}

export function setItemAttuned<T extends AttuneItem>(items: T[], index: number, on: boolean): { items: T[]; error?: string } {
  const item = items[index];
  if (!item) return { items, error: "No such item" };
  if (on && !item.requiresAttunement) return { items, error: "That item does not require attunement" };
  if (on && !item.attuned && attunedCount(items) >= 3) return { items, error: "You can be attuned to at most 3 items" };
  const next = items.map((it, i) => (i === index ? { ...it, attuned: on } : it));
  return { items: next };
}

/** A bonus applies only when the item does not need attunement, or it is attuned. */
export function itemGrantsBonus(item: AttuneItem): boolean {
  return !item.requiresAttunement || !!item.attuned;
}

export function attunedAcBonus(items: AttuneItem[] | undefined): number {
  return (items ?? []).reduce((n, it) => n + (itemGrantsBonus(it) && it.requiresAttunement ? Number(it.bonusAc ?? 0) : 0), 0);
}

export function lineageProficiencies(lineageSlug: string | null | undefined): string[] {
  if (lineageSlug === "mountain-dwarf") return ["light armor", "medium armor"];
  return [];
}

export function deathDomainProficiency(subclassSlug: string | null | undefined): string[] {
  if (subclassSlug === "death-domain" || subclassSlug === "death") return ["martial weapons"];
  return [];
}

export function perceives(conditions: string[] | undefined): boolean {
  const names = (conditions ?? []).map((c) => c.toLowerCase());
  const blind = names.includes("blinded");
  const deaf = names.includes("deafened");
  return !(blind && deaf);
}

export function creatureKind(type: string | null | undefined): string {
  return String(type ?? "").toLowerCase();
}

export function isUndeadOrFiend(type: string | null | undefined): boolean {
  return /\b(undead|fiend)\b/i.test(String(type ?? ""));
}

export type HouseMarks = {
  undyingUsed?: boolean;
  elderRounds?: number;
  angelRounds?: number;
  vowTargetId?: string | null;
  vowRounds?: number;
  /** Epoch ms. +5 on Charisma (Persuasion) until then. */
  peaceUntil?: number;
  redemptionStruck?: string[];
  /** Soul of Vengeance: the next melee attack against this id does not spend the action. */
  freeMelee?: string | null;
};

type SheetBits = { classSlug?: string; level?: number; classes?: ClassBit[]; subclassSlug?: string | null; houseMarks?: HouseMarks };

export function classLevelOf(sheet: SheetBits, slug: string): number {
  const hit = sheet.classes?.find((c) => c.slug === slug);
  if (hit) return hit.level;
  if (sheet.classSlug === slug) return sheet.level ?? 1;
  return 0;
}

export function subclassIs(sheet: SheetBits, slug: string): boolean {
  return sheet.subclassSlug === slug;
}

/** Aura of Warding: 10 feet from paladin 7, 30 from 18. */
export function auraWardingFt(paladinLevel: number): number {
  if (paladinLevel >= 18) return 30;
  if (paladinLevel >= 7) return 10;
  return 0;
}

/** Divine Strike: 1d8 necrotic at cleric 8, 2d8 at 14. Once each turn. */
export function divineStrikeDice(clericLevel: number): number {
  if (clericLevel >= 14) return 2;
  if (clericLevel >= 8) return 1;
  return 0;
}

/** Necrotic from cleric spells and Channel Divinity ignores resistance. Not weapon riders. */
export function ignoresNecroticResistance(sheet: SheetBits, source: "spell" | "channel" | "weapon"): boolean {
  if (source === "weapon") return false;
  return classLevelOf(sheet, "cleric") >= 6 && (sheet.subclassSlug === "death-domain" || sheet.subclassSlug === "death");
}

/** Drop to 1 instead of 0, once per long rest, unless the hit kills outright. */
export function undyingSentinel(input: { hpBefore: number; damage: number; maxHp: number; used: boolean }): { hp: number; triggered: boolean } {
  const hp = Math.max(0, input.hpBefore - Math.max(0, input.damage));
  if (input.used || hp > 0) return { hp, triggered: false };
  const max = Math.max(1, input.maxHp);
  const overflow = input.hpBefore <= 0 ? input.damage : input.damage - Math.max(0, input.hpBefore);
  if (overflow >= max) return { hp: 0, triggered: false };
  return { hp: 1, triggered: true };
}

export function elderSaveDisadvantage(distFt: number): boolean {
  return distFt <= 10;
}

export function protectiveSpiritHeal(hp: number, maxHp: number, paladinLevel: number, die: number): number {
  if (paladinLevel < 15 || hp <= 0 || hp > Math.floor(maxHp / 2)) return 0;
  return Math.max(0, Math.floor(die)) + Math.floor(paladinLevel / 2);
}

export function abjureOutcome(saved: boolean): "frightened" | "slowed" {
  return saved ? "slowed" : "frightened";
}

export function rebukeDamage(dealt: number, saved: boolean): number {
  const n = Math.max(0, Math.floor(dealt));
  return saved ? Math.floor(n / 2) : n;
}

export function relentlessMoveFt(speedFt: number): number {
  return Math.floor(Math.max(0, speedFt) / 2);
}

export function redemptionBacklash(damageTaken: number): number {
  return Math.floor(Math.max(0, damageTaken) / 2);
}

/** Concealment drops while Turn the Faithless holds. */
export function revealTrueForm(conditions: string[]): string[] {
  const hide = /polymorph|shapechange|disguise|illusion|wild-shape|altered/i;
  const next = conditions.filter((c) => !hide.test(c) && c.toLowerCase() !== "revealed");
  return [...next, "revealed"];
}

export function restHouseMarks(marks: HouseMarks | undefined, kind: "short" | "long"): HouseMarks {
  if (kind !== "long") return { ...(marks ?? {}) };
  return { ...(marks ?? {}), undyingUsed: false, elderRounds: 0, angelRounds: 0, vowTargetId: null, vowRounds: 0, peaceUntil: 0, redemptionStruck: [] };
}

export const COOL_DCS = [10, 15, 20] as const;

/** A logged, bounded DM call. It never names hit points, slots, or a changed rule result. */
export function ruleOfCoolPlan(input: { op: string; who: string; ability?: string; dc?: number; note?: string }): { ok: true; op: "advantage" | "inspiration" | "stunt"; line: string; ability?: string; dc?: number } | { ok: false; error: string } {
  const who = String(input.who ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!who) return { ok: false, error: "Name the character" };
  const note = String(input.note ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const tail = note ? ` (${note})` : "";
  if (input.op === "advantage") return { ok: true, op: "advantage", line: `Rule of cool: ${who} has advantage on the next roll${tail}` };
  if (input.op === "inspiration") return { ok: true, op: "inspiration", line: `Rule of cool: ${who} is inspired${tail}` };
  if (input.op === "stunt") {
    const ability = String(input.ability ?? "").toLowerCase().slice(0, 3);
    if (!["str", "dex", "con", "int", "wis", "cha"].includes(ability)) return { ok: false, error: "Name the ability: str, dex, con, int, wis, or cha" };
    const dc = Number(input.dc);
    if (!(COOL_DCS as readonly number[]).includes(dc)) return { ok: false, error: "Set the DC to 10 (easy), 15 (medium), or 20 (hard)" };
    return { ok: true, op: "stunt", ability, dc, line: `Rule of cool: ${who} attempts a stunt — ${ability.toUpperCase()} check DC ${dc}${tail}` };
  }
  return { ok: false, error: "Use advantage, inspiration, or stunt" };
}

/** Dock profiles for house Channel Divinity and oath actions. */
export function houseFeatureProfiles(sheet: SheetBits & { abilities?: Record<string, number> }): { label: string; slug: string; kind: "single" | "self"; rangeFt: number; cost: "action" | "bonus" | "reaction"; note: string; shape?: "sphere"; sizeFt?: number; selfOrigin?: boolean }[] {
  const out: { label: string; slug: string; kind: "single" | "self"; rangeFt: number; cost: "action" | "bonus" | "reaction"; note: string; shape?: "sphere"; sizeFt?: number; selfOrigin?: boolean }[] = [];
  const pal = classLevelOf(sheet, "paladin");
  const sub = sheet.subclassSlug ?? "";
  if (sub === "oath-of-the-ancients" && pal >= 3) {
    out.push({ label: "Nature's Wrath", slug: "natures-wrath", kind: "single", rangeFt: 10, cost: "action", note: "Channel Divinity. The creature picks Strength or Dexterity. Failure restrains it; it repeats that save at the end of each of its turns." });
    out.push({ label: "Turn the Faithless", slug: "turn-the-faithless", kind: "self", rangeFt: 0, cost: "action", shape: "sphere", sizeFt: 30, selfOrigin: true, note: "Channel Divinity. Fey and fiends within 30 feet that can see or hear you make a Wisdom save or are turned, and a hidden true form is shown." });
  }
  if (sub === "oath-of-the-ancients" && pal >= 20) {
    out.push({ label: "Elder Champion", slug: "elder-champion", kind: "self", rangeFt: 0, cost: "action", note: "Once per long rest, for 1 minute: regain 10 hit points at the start of each of your turns, and enemies within 10 feet have disadvantage on saves against your paladin spells and Channel Divinity." });
  }
  if (sub === "oath-of-vengeance" && pal >= 3) {
    out.push({ label: "Abjure Enemy", slug: "abjure-enemy", kind: "single", rangeFt: 60, cost: "action", note: "Channel Divinity. Wisdom save. Fiends and undead roll it at disadvantage. Failure: frightened and speed 0. Success: speed halved. Either ends when it takes damage." });
    out.push({ label: "Vow of Enmity", slug: "vow-of-enmity", kind: "single", rangeFt: 10, cost: "bonus", note: "Channel Divinity. Advantage on your attacks against that creature for 1 minute, or until it drops to 0." });
  }
  if (sub === "oath-of-vengeance" && pal >= 15) {
    out.push({ label: "Soul of Vengeance", slug: "soul-of-vengeance", kind: "single", rangeFt: 5, cost: "reaction", note: "When the creature under your Vow attacks, make one melee weapon attack against it if it is within reach." });
  }
  if (sub === "oath-of-vengeance" && pal >= 20) {
    out.push({ label: "Avenging Angel", slug: "avenging-angel", kind: "self", rangeFt: 0, cost: "action", note: "Once per long rest, for 1 hour: fly 60 feet. The first time an enemy enters 30 feet or starts its turn there, it makes a Wisdom save or is frightened until it takes damage. Attacks against that frightened creature have advantage." });
  }
  if (sub === "oath-of-redemption" && pal >= 3) {
    out.push({ label: "Emissary of Peace", slug: "emissary-of-peace", kind: "self", rangeFt: 0, cost: "bonus", note: "Channel Divinity. +5 on Charisma (Persuasion) checks for 10 minutes." });
    out.push({ label: "Rebuke the Violent", slug: "rebuke-the-violent", kind: "single", rangeFt: 30, cost: "reaction", note: "When a creature you can see within 30 feet damages another with an attack, it makes a Wisdom save or takes radiant damage equal to what it just dealt. Success: half." });
  }
  if (sub === "oath-of-redemption" && pal >= 7) {
    out.push({ label: "Aura of the Guardian", slug: "aura-of-the-guardian", kind: "single", rangeFt: pal >= 18 ? 30 : 10, cost: "reaction", note: "When a creature in the aura takes damage, you can take that damage instead. It is not reduced." });
  }
  return out;
}
