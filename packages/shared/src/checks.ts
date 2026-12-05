/**
 * Player-rolled checks (Phase 3.1). When the DM (human or AI) calls for a check, save or attack,
 * the engine — never the model — works out the roll from the character sheet: ability modifier,
 * proficiency (and expertise), and Advantage / Disadvantage from the call itself and from the
 * character's conditions. The phone shows this math on a tappable roll card.
 */
import { SKILL_ABILITY, ABILITY_NAMES, modOf, profBonusFor, type RollMode } from "./glossary";
import { toAbility, toSkill, type CheckType, type RulingCheck } from "./referee";
import type { Ability } from "./srd-chargen";

export type RollPart = { label: string; value: number };
export type RollMath = {
  /** Total modifier added to the d20. */
  bonus: number;
  /** "WIS +1", "Proficiency +2", "Exhaustion −2"… (zero parts omitted except the ability). */
  parts: RollPart[];
  /** Mode after combining the call's mode with conditions (Advantage + Disadvantage cancel). */
  mode: RollMode;
  /** Why the mode is what it is ("Poisoned: Disadvantage on ability checks"). */
  modeReasons: string[];
  /** A condition makes the roll fail automatically (e.g. Paralyzed: Str/Dex saves). */
  autoFail?: string | null;
  proficient: boolean;
  expertise: boolean;
};

type SheetLike = {
  abilities?: Partial<Record<string, number>>;
  level?: number;
  proficiencyBonus?: number;
  skills?: string[];
  expertise?: string[];
  savingThrows?: string[];
  conditions?: string[];
  exhaustion?: number;
};

export type RollKind = "check" | "save" | "attack";

/** Condition slug → level (exhaustion-3 → exhaustion / 3). */
function conditionSet(sheet: SheetLike): { has: (c: string) => boolean; exhaustion: number } {
  const list = (sheet.conditions ?? []).map((c) => String(c).toLowerCase().trim());
  let exhaustion = Math.max(0, Number(sheet.exhaustion) || 0);
  for (const c of list) {
    const m = c.match(/^exhaust(?:ion|ed)(?:[-_ ]?(\d))?$/);
    if (m) exhaustion = Math.max(exhaustion, m[1] ? Number(m[1]) : 1);
  }
  return { has: (c) => list.includes(c), exhaustion: Math.min(6, exhaustion) };
}

/**
 * Advantage / Disadvantage (and automatic failures) that a creature's conditions impose on its own
 * d20 rolls, per the edition's condition text (SRD 5.1 / 5.2.1).
 */
export function conditionRollEffects(
  sheet: SheetLike,
  kind: RollKind,
  ability: Ability | null,
  opts: { edition?: "2014" | "2024" } = {},
): { adv: string[]; dis: string[]; autoFail: string | null; exhaustionPenalty: number } {
  const c = conditionSet(sheet);
  const adv: string[] = [];
  const dis: string[] = [];
  let autoFail: string | null = null;
  const e2024 = opts.edition !== "2014";
  if (kind === "check") {
    if (c.has("helped")) adv.push("Helped: Advantage on the next attack or check");
    if (c.has("poisoned")) dis.push("Poisoned: Disadvantage on ability checks");
    if (c.has("frightened")) dis.push("Frightened: Disadvantage on ability checks while the source is in sight");
    if (!e2024 && c.exhaustion >= 1) dis.push(`Exhaustion ${c.exhaustion}: Disadvantage on ability checks`);
  }
  if (kind === "attack") {
    if (c.has("helped")) adv.push("Helped: Advantage on the next attack or check");
    if (c.has("poisoned")) dis.push("Poisoned: Disadvantage on attack rolls");
    if (c.has("frightened")) dis.push("Frightened: Disadvantage on attack rolls while the source is in sight");
    if (c.has("blinded")) dis.push("Blinded: Disadvantage on attack rolls");
    if (c.has("prone")) dis.push("Prone: Disadvantage on attack rolls");
    if (c.has("restrained")) dis.push("Restrained: Disadvantage on attack rolls");
    if (c.has("invisible")) adv.push("Invisible: Advantage on attack rolls");
    if (!e2024 && c.exhaustion >= 3) dis.push(`Exhaustion ${c.exhaustion}: Disadvantage on attack rolls`);
  }
  if (kind === "save") {
    if (c.has("restrained") && ability === "dex") dis.push("Restrained: Disadvantage on Dexterity saves");
    for (const k of ["paralyzed", "stunned", "unconscious", "petrified"]) {
      if (c.has(k) && (ability === "str" || ability === "dex")) autoFail = `${k[0].toUpperCase()}${k.slice(1)}: automatically fails Strength and Dexterity saves`;
    }
    if (!e2024 && c.exhaustion >= 3) dis.push(`Exhaustion ${c.exhaustion}: Disadvantage on saving throws`);
  }
  // 2024: each exhaustion level is −2 to every D20 Test.
  const exhaustionPenalty = e2024 && c.exhaustion > 0 ? -2 * c.exhaustion : 0;
  return { adv, dis, autoFail, exhaustionPenalty };
}

/** Advantage + Disadvantage cancel (SRD): one or more of each → a straight roll. */
export function combineModes(base: RollMode | undefined, adv: number, dis: number): RollMode {
  const a = adv + (base === "advantage" ? 1 : 0);
  const d = dis + (base === "disadvantage" ? 1 : 0);
  if (a && d) return "normal";
  if (a) return "advantage";
  if (d) return "disadvantage";
  return "normal";
}

const ABBR = (a: string) => a.toUpperCase();

/**
 * The full roll for a check / save from the sheet. `classSaves` are the class's saving-throw
 * proficiencies when the sheet doesn't list them. `mode` / `modeReason` are the DM's call.
 */
export function rollMathFor(
  sheet: SheetLike,
  check: Pick<RulingCheck, "type" | "ability" | "skill">,
  opts: { classSaves?: string[]; mode?: RollMode; modeReason?: string | null; edition?: "2014" | "2024" } = {},
): RollMath {
  const ability = check.ability;
  const pb = sheet.proficiencyBonus ?? profBonusFor(sheet.level);
  const parts: RollPart[] = [{ label: ABBR(ability), value: modOf(sheet.abilities?.[ability]) }];
  let proficient = false;
  let expertise = false;
  if (check.type === "save") {
    const saves = (sheet.savingThrows?.length ? sheet.savingThrows : opts.classSaves ?? []).map((s) => String(s).toLowerCase().slice(0, 3));
    proficient = saves.includes(ability);
    if (proficient) parts.push({ label: "Proficiency", value: pb });
  } else if (check.type === "skill" && check.skill) {
    const skill = check.skill.toLowerCase();
    proficient = (sheet.skills ?? []).some((s) => String(s).toLowerCase() === skill);
    expertise = proficient && (sheet.expertise ?? []).some((s) => String(s).toLowerCase() === skill);
    if (proficient) parts.push({ label: expertise ? "Expertise" : "Proficiency", value: expertise ? pb * 2 : pb });
    const peace = (sheet as { houseMarks?: { peaceUntil?: number } }).houseMarks?.peaceUntil ?? 0;
    if (skill === "persuasion" && peace > Date.now()) parts.push({ label: "Emissary of Peace", value: 5 });
  }
  const fx = conditionRollEffects(sheet, check.type === "save" ? "save" : "check", ability, { edition: opts.edition });
  if (fx.exhaustionPenalty) parts.push({ label: "Exhaustion", value: fx.exhaustionPenalty });
  const modeReasons: string[] = [];
  if (opts.mode && opts.mode !== "normal") modeReasons.push(`${opts.mode === "advantage" ? "Advantage" : "Disadvantage"}: ${opts.modeReason || "the DM's call"}`);
  modeReasons.push(...fx.adv, ...fx.dis);
  const mode = combineModes(opts.mode, fx.adv.length, fx.dis.length);
  if (mode === "normal" && (fx.adv.length || fx.dis.length || (opts.mode && opts.mode !== "normal"))) modeReasons.push("Advantage and Disadvantage cancel out");
  return { bonus: parts.reduce((n, p) => n + p.value, 0), parts, mode, modeReasons, autoFail: check.type === "save" ? fx.autoFail : null, proficient, expertise };
}

/** "WIS +1 · Proficiency +2 = +3" */
export function rollMathLine(m: Pick<RollMath, "parts" | "bonus">): string {
  const f = (n: number) => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);
  const shown = m.parts.filter((p, i) => i === 0 || p.value !== 0);
  return `${shown.map((p) => `${p.label} ${f(p.value)}`).join(" · ")}${shown.length > 1 ? ` = ${f(m.bonus)}` : ""}`;
}

export type CheckRequestInput = {
  /** "Perception", "wis", "Dexterity saving throw", "athletics check"… */
  check?: string;
  skill?: string;
  ability?: string;
  type?: string;
  dc?: number | string;
};

/**
 * Parse a DM's / model's loose description of a check into a RulingCheck shape (no DC yet).
 * "Perception" → skill/wis; "Dex save" → save/dex; "Strength (Athletics)" → skill athletics/str;
 * "Intelligence check" → ability/int. Null when nothing recognisable is named.
 */
export function parseCheckSpec(input: CheckRequestInput): { type: CheckType; ability: Ability; skill?: string } | null {
  const text = [input.check, input.skill, input.ability, input.type].filter((x) => typeof x === "string" && x.trim()).join(" ").trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  const saveWord = /\bsav(?:e|es|ing)\b|\bst\b/.test(lower) || String(input.type ?? "").toLowerCase() === "save";
  let skill: string | null = toSkill(input.skill) ?? null;
  if (!skill) {
    for (const s of Object.keys(SKILL_ABILITY)) if (new RegExp(`\\b${s.toLowerCase().replace(/ /g, "\\s*")}\\b`).test(lower)) skill = s;
  }
  let ability: Ability | null = toAbility(input.ability) ?? null;
  if (!ability) {
    const m = lower.match(/\b(str(?:ength)?|dex(?:terity)?|con(?:stitution)?|int(?:elligence)?|wis(?:dom)?|cha(?:risma)?)\b/);
    if (m) ability = toAbility(m[1]);
  }
  if (saveWord && ability) return { type: "save", ability };
  if (skill) return { type: "skill", ability: ability ?? (SKILL_ABILITY[skill] as Ability), skill };
  if (ability) return { type: saveWord ? "save" : "ability", ability };
  return null;
}

const SKILL_RE = new RegExp(`\\b(${Object.keys(SKILL_ABILITY).join("|")})\\b`, "i");
const PC_CHECK_RE = /\b(check|save|saving throw|sav(?:e|ing))\b/i;
const MONSTER_RE = /\b(monster|enemy|foe|goblin|orc|kobold|wolf|bandit|skeleton|zombie|npc|creature|guard|cultist|specter|rat|boss)\b/i;

/**
 * A roll_dice call that is really a player character's check / save (B19: the model rolled for the
 * PC with invented modifiers). Returns the PC it names (or the acting PC) and the parsed check.
 */
export function pcCheckFromRoll(
  args: { expr?: string; reason?: string },
  pcs: { id: string; name: string }[],
  actingId: string | null,
): { characterId: string; check: { type: CheckType; ability: Ability; skill?: string }; dc: number | null } | null {
  const expr = String(args.expr ?? "");
  const reason = String(args.reason ?? "");
  if (!/^\s*(1d20|d20|2d20)/i.test(expr)) return null;
  if (!(PC_CHECK_RE.test(reason) || SKILL_RE.test(reason))) return null;
  if (/\b(attack|to hit|initiative|damage|death save)\b/i.test(reason)) return null;
  const named = pcs.find((p) => new RegExp(`\\b${p.name.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(reason));
  if (!named && MONSTER_RE.test(reason)) return null;
  const who = named ?? pcs.find((p) => p.id === actingId) ?? null;
  if (!who) return null;
  const check = parseCheckSpec({ check: reason });
  if (!check) return null;
  const dcm = reason.match(/\bDC\s*(\d{1,2})\b/i);
  return { characterId: who.id, check, dc: dcm ? Number(dcm[1]) : null };
}

export const abilityLong = (a: Ability) => ABILITY_NAMES[a] ?? a;
