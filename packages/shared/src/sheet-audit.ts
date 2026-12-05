/**
 * "Defend my numbers" — lessons from a real 2014 table (Durek the dwarf paladin, Maren the tiefling Death cleric).
 * Recomputes the rules-derived numbers on a sheet, shows the math, and flags mismatches the way a careful
 * rules checker would. Pure and offline: no model calls. See docs/tableforge-dnd-session-lessons.md.
 */
export type AuditAbility = "str" | "dex" | "con" | "int" | "wis" | "cha";
export type AuditLine = { field: string; value: number | string; math: string; source: string; ok: boolean; actual?: number | string; fix?: string };
export type AuditNote = { kind: "dm-approval" | "advice" | "warning"; text: string };

const abilityMod = (score: number) => Math.floor(((Number(score) || 10) - 10) / 2);
const profBonus = (level: number) => Math.ceil(Math.max(1, Math.min(20, level)) / 4) + 1;
/** Fixed level-up HP (2014 PHB p.15 / SRD 5.1 "Beyond 1st Level"): d6=4, d8=5, d10=6, d12=7. */
export const fixedHpPerLevel = (hitDie: number) => Math.floor(hitDie / 2) + 1;

export const CLASS_HIT_DIE: Record<string, number> = {
  barbarian: 12, fighter: 10, paladin: 10, ranger: 10, bard: 8, cleric: 8, druid: 8, monk: 8, rogue: 8, warlock: 8, sorcerer: 6, wizard: 6,
};
export const SPELL_ABILITY: Record<string, AuditAbility> = {
  bard: "cha", cleric: "wis", druid: "wis", paladin: "cha", ranger: "wis", sorcerer: "cha", warlock: "cha", wizard: "int",
};
/** Level the 2014 subclass is chosen (paladin oath at 3, cleric domain at 1 …). */
export const SUBCLASS_LEVEL_2014: Record<string, number> = {
  cleric: 1, sorcerer: 1, warlock: 1, druid: 2, wizard: 2, barbarian: 3, bard: 3, fighter: 3, monk: 3, paladin: 3, ranger: 3, rogue: 3,
};
/** Class priorities used to place rolled scores (primary first). */
export const CLASS_PRIORITY: Record<string, AuditAbility[]> = {
  barbarian: ["str", "con", "dex", "wis", "cha", "int"], bard: ["cha", "dex", "con", "wis", "int", "str"],
  cleric: ["wis", "con", "str", "dex", "cha", "int"], druid: ["wis", "con", "dex", "int", "cha", "str"],
  fighter: ["str", "con", "dex", "wis", "cha", "int"], monk: ["dex", "wis", "con", "str", "int", "cha"],
  paladin: ["str", "cha", "con", "wis", "dex", "int"], ranger: ["dex", "wis", "con", "str", "int", "cha"],
  rogue: ["dex", "con", "int", "wis", "cha", "str"], sorcerer: ["cha", "con", "dex", "wis", "int", "str"],
  warlock: ["cha", "con", "dex", "wis", "int", "str"], wizard: ["int", "con", "dex", "wis", "cha", "str"],
};

/** Prepared-spell count by the 2014 rules (domain/oath spells are extra and never count). */
export function preparedCount2014(classSlug: string, level: number, abilities: Record<string, number>): number {
  const ab = SPELL_ABILITY[classSlug];
  if (!ab) return 0;
  const m = abilityMod(abilities[ab] ?? 10);
  if (["cleric", "druid", "wizard"].includes(classSlug)) return Math.max(1, m + level);
  if (classSlug === "paladin") return level < 2 ? 0 : Math.max(1, m + Math.floor(level / 2));
  return 0; // known casters (bard, ranger, sorcerer, warlock) use the "spells known" table instead
}

/**
 * Place rolled scores by class priority, then add racial bonuses (capped at 20, PHB p.173).
 * Returns the scores plus one plain line per placement so players can explain them to the DM.
 */
export function assignRolledScores(rolls: number[], classSlug: string, racial: Partial<Record<AuditAbility, number>> = {}) {
  const order = CLASS_PRIORITY[classSlug] ?? ["str", "dex", "con", "int", "wis", "cha"];
  const sorted = [...rolls].map(Number).sort((a, b) => b - a);
  const scores = {} as Record<AuditAbility, number>;
  const why: string[] = [];
  order.forEach((ab, i) => {
    const base = sorted[i] ?? 10;
    const bonus = racial[ab] ?? 0;
    scores[ab] = Math.min(20, base + bonus);
    why.push(`${ab.toUpperCase()} ${scores[ab]} (${abilityMod(scores[ab]) >= 0 ? "+" : ""}${abilityMod(scores[ab])}): rolled ${base}${bonus ? ` + ${bonus} racial` : ""}${base + bonus > 20 ? ", capped at 20" : ""}`);
  });
  return { scores, why };
}

/**
 * Options still outside the free SRD and not in the house pack.
 * Death Domain, Toll the Dead, the three paladin oaths, Mountain Dwarf, Soldier, and Charlatan are house content.
 */
const NON_SRD: Record<string, string> = {};
/** Spells a class can't take in 2014 even though the name sounds right (seen at the table: Shield on a paladin). */
const NOT_ON_LIST: Record<string, string[]> = { paladin: ["shield", "healing-word", "guiding-bolt", "sanctuary"], cleric: ["shield", "hunters-mark"] };

export type AuditInput = {
  classSlug: string; level: number; abilities: Record<string, number>;
  maxHp?: number; hitDie?: number; hpRolls?: (number | undefined)[]; tough?: boolean;
  /** Multiclass: the hit die of each level in the order taken (level 1 first). Overrides hitDie per level. */
  levelHitDice?: number[];
  /** Extra HP from SRD traits (Dwarven Toughness, Draconic Resilience …). */
  hpBonus?: { amount: number; why: string }[];
  proficiencyBonus?: number; spellSaveDc?: number; spellAttack?: number; preparedCount?: number;
  weapons?: { name: string; finesse?: boolean; ranged?: boolean; attackBonus?: number }[];
  options?: string[]; spells?: string[]; subclassSlug?: string | null;
};

export function auditSheet(c: AuditInput): { lines: AuditLine[]; notes: AuditNote[]; ok: boolean } {
  const lines: AuditLine[] = [];
  const notes: AuditNote[] = [];
  const lvl = Math.max(1, Math.min(20, c.level || 1));
  const pb = profBonus(lvl);
  const mod = (a: AuditAbility) => abilityMod(c.abilities[a] ?? 10);
  const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
  const push = (field: string, value: number, math: string, source: string, actual?: number) => {
    const ok = actual == null || Number(actual) === value;
    lines.push({ field, value, math, source, ok, actual, fix: ok ? undefined : `${field} should be ${value}, sheet says ${actual}` });
  };

  for (const a of ["str", "dex", "con", "int", "wis", "cha"] as AuditAbility[]) {
    const s = c.abilities[a] ?? 10;
    if (s > 20) notes.push({ kind: "warning", text: `${a.toUpperCase()} ${s} is over the cap of 20 (PHB p.173).` });
  }
  push("Proficiency Bonus", pb, `level ${lvl} → ${sign(pb)}`, "PHB p.15 / SRD 5.1 Beyond 1st Level", c.proficiencyBonus);

  const hd = c.hitDie ?? CLASS_HIT_DIE[c.classSlug] ?? 8;
  const con = mod("con");
  const per = fixedHpPerLevel(hd);
  const rolls = c.hpRolls ?? [];
  const dieAt = (l: number) => c.levelHitDice?.[l - 1] ?? hd;
  let hp = dieAt(1) + con;
  const parts = [`level 1: ${dieAt(1)} (max d${dieAt(1)}) ${sign(con)} CON`];
  for (let l = 2; l <= lvl; l++) {
    const r = rolls[l - 2];
    const d = dieAt(l);
    hp += Math.max(1, (r ?? fixedHpPerLevel(d)) + con);
    parts.push(`level ${l}: ${r != null ? `rolled ${r}` : `fixed ${fixedHpPerLevel(d)}`}${c.levelHitDice ? ` on d${d}` : ""} ${sign(con)} CON`);
  }
  if (c.tough) (hp += 2 * lvl), parts.push(`Tough +${2 * lvl}`);
  for (const b of c.hpBonus ?? []) if (b.amount) (hp += b.amount), parts.push(`${b.why} +${b.amount}`);
  push("Hit Point Maximum", hp, parts.join("; "), `PHB p.15: d${hd} fixed average is ${per} unless you roll`, c.maxHp);

  const sa = SPELL_ABILITY[c.classSlug];
  const casts = sa && !(c.classSlug === "paladin" && lvl < 2) && !(c.classSlug === "ranger" && lvl < 2);
  if (casts) {
    const m = mod(sa);
    push("Spell Save DC", 8 + pb + m, `8 + ${pb} prof ${sign(m)} ${sa.toUpperCase()}`, "PHB p.205", c.spellSaveDc);
    push("Spell Attack", pb + m, `${pb} prof ${sign(m)} ${sa.toUpperCase()}`, "PHB p.205", c.spellAttack);
    const prep = preparedCount2014(c.classSlug, lvl, c.abilities);
    if (prep) {
      const math = c.classSlug === "paladin" ? `${sign(m)} CHA + half of level ${lvl} (${Math.floor(lvl / 2)}), min 1` : `${sign(m)} ${sa.toUpperCase()} + level ${lvl}, min 1`;
      push("Prepared Spells", prep, `${math}; domain/oath spells are extra`, c.classSlug === "paladin" ? "PHB p.84" : c.classSlug === "cleric" ? "PHB p.58" : "PHB", c.preparedCount);
    }
  } else if (sa && lvl < 2) {
    notes.push({ kind: "advice", text: `${c.classSlug} spellcasting starts at level 2 (2014).` });
  }

  let bestWeapon = -99;
  for (const w of c.weapons ?? []) {
    const stat: AuditAbility = w.ranged ? "dex" : w.finesse && mod("dex") > mod("str") ? "dex" : "str";
    const v = pb + mod(stat);
    bestWeapon = Math.max(bestWeapon, v);
    push(`${w.name} attack`, v, `${pb} prof ${sign(mod(stat))} ${stat.toUpperCase()}${w.finesse ? " (finesse: better of STR/DEX)" : ""}`, "PHB p.194", w.attackBonus);
  }
  if (casts && bestWeapon > -99 && pb + mod(sa!) >= bestWeapon + 2) {
    notes.push({ kind: "advice", text: `Spell attacks (${sign(pb + mod(sa!))}) beat every weapon (${sign(bestWeapon)}); swapping weapons won't help. Lead with spells and keep the weapon as backup.` });
  }

  const sub = SUBCLASS_LEVEL_2014[c.classSlug];
  if (sub && lvl < sub && c.subclassSlug) notes.push({ kind: "warning", text: `${c.classSlug} picks a subclass at level ${sub} (2014); treat ${c.subclassSlug} as a plan for now.` });
  for (const o of [...(c.options ?? []), ...(c.spells ?? []), c.subclassSlug ?? ""]) {
    if (NON_SRD[o]) notes.push({ kind: "dm-approval", text: `${NON_SRD[o]} is outside the SRD: your DM's call.` });
  }
  for (const s of c.spells ?? []) {
    if (NOT_ON_LIST[c.classSlug]?.includes(s)) notes.push({ kind: "warning", text: `${s} is not on the 2014 ${c.classSlug} spell list.` });
  }
  return { lines, notes, ok: lines.every((l) => l.ok) && !notes.some((n) => n.kind === "warning") };
}
