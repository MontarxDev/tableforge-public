/**
 * a tactical CRPG-style map previews ("aim mode"): what an attack or spell would cover before the
 * player confirms it, how far a token can still move, and the turn's resource bar. Pure helpers —
 * the client draws them, the host re-checks them, and the engine still adjudicates every roll.
 */
import {
  CELL_FT,
  findPath,
  footprint,
  hasLineOfSight3d,
  hpStatus,
  isPassable,
  moveField,
  enterCostFt,
  spellArea,
  templateCells,
  terrainAt,
  type AreaTemplate,
  type BattleMap,
  type MapToken,
  type TemplateShape,
} from "./battlemap";
import { economyOf, type CombatState } from "./combat";
import { diceAverage, extractDiceExpr, formatAverage } from "./dice";
import { spellMechanics, spellSaveFromText, type SpellEntity } from "./spellbook";
import { spellTargeting } from "./spell-resolution";
import { attackAdvSources, attackOdds, coverBetween, formatSaveOddsSummary, rangedNearbyFoe, saveAdvSources, saveFailOdds, type AimOdds } from "./chance";

export type AimKind = "area" | "single" | "melee" | "ranged" | "self";
export type AimProfile = {
  kind: AimKind;
  label: string;
  slug?: string | null;
  weapon?: string | null;
  /** How far from the actor the aim point may be (ft). 0 = the area starts at the actor. */
  rangeFt: number;
  /** Ranged weapons: long range (attacks beyond normal range have Disadvantage). */
  longFt?: number | null;
  shape?: TemplateShape;
  sizeFt?: number;
  widthFt?: number;
  /** Cones / lines / Self areas start at the actor and point toward the aim point. */
  selfOrigin?: boolean;
  save?: { ability: string; dc: number | null } | null;
  attack?: boolean;
  level?: number;
  /** Which part of the turn it uses. */
  cost?: "action" | "bonus" | "reaction";
  /** Expected harm, from the spell or weapon data — shown before the player confirms. */
  damage?: string | null;
  damageType?: string | null;
  heal?: string | null;
  /** True when a successful save still takes half the damage. */
  halfOnSave?: boolean;
  /** True when range, area, or damage had to be inferred or filled in with a fallback. The DM can correct it. */
  provisional?: boolean;
  provisionalNotes?: string;
  /** Attack bonus (weapon or spell), when known — used for the hit-chance preview. */
  attackBonus?: number | null;
  /** First-class dock actions that aren't a weapon or a spell. */
  special?: "shove" | "help" | "feature";
  /** Extra line on the aim chip (contest rules, save DC, Help effect). */
  note?: string;
  /** Creatures the caster may choose. Area spells leave this unset. */
  pickLimit?: number | null;
  /** Extra creatures or shots for each slot level above the spell's level. */
  pickExtra?: number;
  /** Darts, rays, or beams. The same creature may be chosen more than once. */
  volley?: number | null;
  selfOnly?: boolean;
};

export function shoveAimProfile(opts: { edition?: "2014" | "2024"; saveDc?: number | null; vsPassive?: boolean } = {}): AimProfile {
  const edition = opts.edition ?? "2014";
  const note =
    edition === "2024"
      ? `Unarmed Strike shove — Strength or Dexterity save${opts.saveDc != null ? ` DC ${opts.saveDc}` : ""} (push 5 ft or knock prone)`
      : opts.vsPassive
        ? "Athletics vs the target's passive Athletics or Acrobatics (push 5 ft or knock prone)"
        : "Athletics contest vs Athletics or Acrobatics (push 5 ft or knock prone)";
  return { kind: "melee", label: "Shove", slug: "shove", special: "shove", rangeFt: 5, attack: false, cost: "action", note };
}

export function helpAimProfile(): AimProfile {
  return { kind: "melee", label: "Help", slug: "help", special: "help", rangeFt: 5, attack: false, cost: "action", note: "Give an ally Advantage, distract a foe, or stabilise a downed ally" };
}

const ABIL: Record<string, string> = { strength: "str", dexterity: "dex", constitution: "con", intelligence: "int", wisdom: "wis", charisma: "cha" };

/** "150 feet" / "Self (15-foot cone)" / "Touch" / "1 mile" → feet. */
export function rangeFt(range: unknown): { ft: number | null; self: boolean; touch: boolean } {
  const r = String(range ?? "").toLowerCase();
  if (r.startsWith("self")) {
    const m = /(\d+)[- ]?(foot|feet|ft)/.exec(r);
    return { ft: m ? Number(m[1]) : 0, self: true, touch: false };
  }
  if (r.startsWith("touch")) return { ft: 5, self: false, touch: true };
  const ft = /(\d[\d,]*)\s*(feet|foot|ft)/.exec(r);
  if (ft) return { ft: Number(ft[1].replace(/,/g, "")), self: false, touch: false };
  const mi = /(\d+)\s*mile/.exec(r);
  if (mi) return { ft: Number(mi[1]) * 5280, self: false, touch: false };
  return { ft: null, self: false, touch: false };
}


/** "8d6 fire (avg 28; half on a save)" / "heals 2d8+3 (avg 12)" from a profile. */
export function formatAimHarm(profile: Pick<AimProfile, "damage" | "damageType" | "heal" | "halfOnSave">): string {
  if (profile.heal) {
    const parsed = extractDiceExpr(profile.heal) ?? { expr: profile.heal, rest: "" };
    const avg = diceAverage(parsed.expr);
    return `heals ${profile.heal}${avg != null ? ` (avg ${formatAverage(avg)})` : ""}`;
  }
  const raw = profile.damage;
  if (!raw) return "";
  const parsed = extractDiceExpr(raw) ?? { expr: raw, rest: "" };
  const expr = parsed.expr;
  const typ = (profile.damageType || parsed.rest || "").trim();
  const avg = diceAverage(expr);
  const half = profile.halfOnSave ? "; half on a save" : "";
  const avgBit = avg != null ? ` (avg ${formatAverage(avg)}${half})` : (profile.halfOnSave ? " (half on a save)" : "");
  return `${expr}${typ ? ` ${typ}` : ""}${avgBit}`;
}

/** True when the spell uses a combat area (cone, sphere, line, cube, wall, emanation, square). */
export function expectsCombatArea(spell: { data?: any; textMarkdown?: string; name?: string }): boolean {
  if (spell.data?.areaOfEffect?.type && spell.data?.areaOfEffect?.size) return true;
  const t = String(spell.textMarkdown ?? "").replace(/(\d)foot\b/gi, "$1-foot");
  if (/\b\d+-foot(?:-radius)?(?:,\s*\d+-foot(?:-high)?)?[- ](?:sphere|cone|cube|line|cylinder|emanation)\b/i.test(t)) return true;
  if (/\b\d+-foot squares?\b/i.test(t)) return true;
  if (/\beach creature in (?:a |the |that )?(?:area|line|cone|sphere|cube|cylinder|wall|emanation)\b/i.test(t)) return true;
  if (/\bwall of\b/i.test(`${spell.name ?? ""} ${t}`) && /\bfeet long\b/i.test(t)) return true;
  if (/emanation around you|in a \d+-foot [Ee]manation/i.test(t)) return true;
  if (/spreading to a radius of \d+ feet|radius (?:of |up to )\d+ feet/i.test(t)) return true;
  return false;
}

/** True when the spell deals damage or heals, so the preview should show expected harm. */
export function expectsHarm(spell: { data?: any; textMarkdown?: string }): boolean {
  const d = spell.data ?? {};
  if (d.damage || d.damageAtSlotLevel || d.damageAtCharacterLevel || d.healAtSlotLevel || d.attackType) return true;
  const t = String(spell.textMarkdown ?? "");
  if (/(?:takes|deals|dealing)\s+(?:an extra\s+)?\d+d\d+|takes \d+d\d+ damage|damage equal to \d+d\d+|\d+d\d+\s+damage of the chosen type/i.test(t)) return true;
  if (/regains? (?:a number of )?Hit Points equal to/i.test(t)) return true;
  return false;
}

function withProvisional<T extends AimProfile>(profile: T, notes: string[]): T {
  if (!notes.length) return profile;
  return { ...profile, provisional: true, provisionalNotes: notes.join(" ") };
}

/** Aim profile for a spell (shape, range and damage from structured data, then the spell text, then a marked fallback). */
export function spellAimProfile(spell: { slug?: string; name?: string; data?: any; textMarkdown?: string }, opts: { saveDc?: number | null; attackBonus?: number | null; castLevel?: number; casterLevel?: number; abilityMod?: number } = {}): AimProfile {
  const d = spell.data ?? {};
  const text = String(spell.textMarkdown ?? "");
  const notes: string[] = [];
  let r = rangeFt(d.range);
  if (r.ft == null && !r.self && !r.touch) {
    const fromText = rangeFt(text.match(/range[:\s]+([^\n]+)/i)?.[1] ?? "");
    if (fromText.ft != null || fromText.self || fromText.touch) r = fromText;
    else { r = { ft: 30, self: false, touch: false }; notes.push("Range estimated at 30 feet."); }
  }
  let area = spellArea(spell as any);
  if (area?.inferred) notes.push("Area size was read from loose wording; the DM can correct it.");
  if (!area && expectsCombatArea(spell)) {
    area = r.self ? { shape: "emanation", sizeFt: 15, inferred: true } : { shape: "sphere", sizeFt: 20, inferred: true };
    notes.push(`Area estimated as a ${area.sizeFt}-foot ${area.shape}. The DM can correct it.`);
  }
  const entity: SpellEntity = { slug: spell.slug ?? "", name: spell.name ?? spell.slug ?? "Spell", data: d, textMarkdown: spell.textMarkdown };
  const mech = spellMechanics(entity, opts.castLevel, opts.casterLevel != null ? { level: opts.casterLevel, abilityMod: opts.abilityMod } : undefined);
  let damage = mech.damage;
  let heal = mech.heal;
  if (!damage && !heal && expectsHarm(spell)) {
    const extracted = extractDiceExpr(text.split(/Using a Higher-Level Spell Slot|At Higher Levels|Cantrip Upgrade/i)[0] ?? text);
    if (extracted && /damage|hit points/i.test(text)) {
      damage = extracted.expr;
      notes.push("Damage dice were read from the spell text.");
    } else {
      damage = "1d6";
      notes.push("Damage estimated at 1d6; the DM can correct it.");
    }
  }
  const saveM = spellSaveFromText(text);
  const conditionalSaveOnly = !saveM && /held or worn by a hostile creature/i.test(text);
  const saveAb = conditionalSaveOnly ? null : mech.save ?? (d.save?.ability ? String(d.save.ability).slice(0, 3).toLowerCase() : saveM ? ABIL[saveM[1].toLowerCase()] : null);
  const save = saveAb ? { ability: saveAb, dc: opts.saveDc ?? null } : null;
  const attack = Boolean(mech.attack ?? d.attackType) || /(make|makes) a (ranged|melee) spell attack/i.test(text);
  const cast = String(d.castingTime ?? d.casting_time ?? "").toLowerCase();
  const cost: AimProfile["cost"] = cast.includes("bonus") ? "bonus" : cast.includes("reaction") ? "reaction" : "action";
  const halfOnSave = Boolean(damage && save && /half as much damage|half damage/i.test(text));
  const base = { label: spell.name ?? spell.slug ?? "Spell", slug: spell.slug ?? null, save, attack, level: Number(d.level ?? 0), cost, damage, damageType: mech.damageType, heal, halfOnSave };
  let profile: AimProfile;
  if (area) {
    const selfOrigin = r.self && area.shape !== "emanation";
    if (area.shape === "emanation") profile = { ...base, kind: "self", rangeFt: 0, shape: "emanation", sizeFt: area.sizeFt };
    else profile = { ...base, kind: "area", rangeFt: selfOrigin ? 0 : r.ft ?? 0, shape: area.shape, sizeFt: area.sizeFt, ...(area.widthFt ? { widthFt: area.widthFt } : {}), selfOrigin: selfOrigin || (area.shape === "line" && r.self) };
  } else if (r.touch) profile = { ...base, kind: "melee", rangeFt: 5 };
  else if (r.self) profile = { ...base, kind: "self", rangeFt: 0 };
  else profile = { ...base, kind: "single", rangeFt: r.ft ?? 30 };
  if (opts.attackBonus != null && Number.isFinite(opts.attackBonus)) profile.attackBonus = opts.attackBonus;
  const rule = spellTargeting(entity, opts.castLevel, opts.casterLevel);
  profile.pickLimit = rule.area || rule.selfOnly ? null : rule.limit;
  profile.pickExtra = rule.extraPerSlot;
  profile.volley = rule.volley?.count ?? null;
  profile.selfOnly = rule.selfOnly;
  return withProvisional(profile, notes);
}

export type AimCoverage = {
  profile: AimProfile;
  needsArea: boolean;
  needsHarm: boolean;
  missing: string[];
  ok: boolean;
};

/** What a preview still lacks after parsing and fallbacks (should be empty for a complete profile). */
export function assessSpellAim(spell: { slug?: string; name?: string; data?: any; textMarkdown?: string }, opts?: Parameters<typeof spellAimProfile>[1]): AimCoverage {
  const profile = spellAimProfile(spell, opts);
  const needsArea = expectsCombatArea(spell);
  const needsHarm = expectsHarm(spell);
  const missing: string[] = [];
  if (profile.rangeFt == null || !Number.isFinite(profile.rangeFt)) missing.push("range");
  if (needsArea && !(profile.shape && profile.sizeFt)) missing.push("area");
  if (needsHarm && !profile.damage && !profile.heal) missing.push("damage");
  return { profile, needsArea, needsHarm, missing, ok: missing.length === 0 };
}

/** Aim profile for a class or subclass feature (Second Wind, Lay on Hands, a Channel Divinity, etc.). */
export function featureAimProfile(feature: { name: string; slug?: string; text?: string; level?: number | string }, opts: { classLevel?: number; abilityMod?: number } = {}): AimProfile | null {
  const text = String(feature.text ?? "");
  if (!text.trim()) return null;
  const cost: AimProfile["cost"] = /bonus action/i.test(text) ? "bonus" : /reaction/i.test(text) ? "reaction" : /as a (?:magic )?action|take a magic action/i.test(text) ? "action" : undefined;
  const area = spellArea({ textMarkdown: text });
  let heal: string | null = null;
  const healDice = text.match(/regains? (?:a number of )?Hit Points equal to (\d+d\d+)(?: plus your (\w+) level)?/i);
  if (healDice) {
    const lvl = opts.classLevel;
    heal = healDice[2] && lvl != null ? `${healDice[1].replace(/\s+/g, "")}+${lvl}` : healDice[1].replace(/\s+/g, "") + (healDice[2] ? "+level" : "");
  } else {
    const pool = text.match(/restore a total number of Hit Points equal to (?:five times|5 times) your (?:\w+ )?level/i);
    if (pool) heal = opts.classLevel != null ? String(5 * opts.classLevel) : "5×level";
  }
  const dmgM = text.match(/extra (\d+d\d+)(?:\s+(Acid|Bludgeoning|Cold|Fire|Force|Lightning|Necrotic|Piercing|Poison|Psychic|Radiant|Slashing|Thunder))? damage/i)
    ?? text.match(/(\d+d\d+)\s+(Acid|Bludgeoning|Cold|Fire|Force|Lightning|Necrotic|Piercing|Poison|Psychic|Radiant|Slashing|Thunder)\s+damage/i);
  const damage = dmgM ? dmgM[1].replace(/\s+/g, "") : null;
  const damageType = dmgM?.[2] ? dmgM[2].toLowerCase() : null;
  const saveM = text.match(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/i);
  const save = saveM ? { ability: ABIL[saveM[1].toLowerCase()], dc: null as number | null } : null;
  const touch = /\btouch\b|creature you (?:can )?touch|within 5 feet/i.test(text) && !area;
  const self = /yourself|you regain|around you|emanation around you/i.test(text) && !touch;
  // Skip purely narrative or always-on riders with no targetable action, area, heal, or self burst.
  if (!area && !heal && !damage && !save && !cost) return null;
  if (!area && !heal && !damage && !save && cost && !/within \d+ feet|creature you|target/i.test(text)) return null;
  const r = touch ? 5 : area && !self ? (rangeFt(text.match(/within (\d+) feet/i)?.[0] ?? "") .ft ?? 30) : 0;
  const base: AimProfile = {
    label: feature.name,
    slug: feature.slug ?? null,
    kind: area ? (self || area.shape === "emanation" ? "self" : "area") : touch ? "melee" : self || r === 0 ? "self" : "single",
    rangeFt: area && area.shape !== "emanation" && !self ? r : touch ? 5 : 0,
    shape: area?.shape,
    sizeFt: area?.sizeFt,
    widthFt: area?.widthFt,
    selfOrigin: Boolean(area && (self || area.shape === "emanation" || area.shape === "cone" || area.shape === "line")),
    save,
    damage,
    damageType,
    heal,
    halfOnSave: Boolean(damage && save && /half as much damage|half damage/i.test(text)),
    cost: cost ?? "action",
    provisional: Boolean(area?.inferred) || (heal === "5×level"),
    provisionalNotes: area?.inferred ? "Area size was read from the feature text; the DM can correct it." : heal === "5×level" ? "Healing uses the feature's pool; the DM can set the amount." : undefined,
  };
  return base;
}

/** Aim profile for a weapon (SRD item data): melee reach 5 ft (10 with Reach), ranged normal/long, thrown. */
export function weaponAimProfile(item: { name: string; slug?: string; data?: any }, opts: { thrown?: boolean; damage?: string | null; damageType?: string | null } = {}): AimProfile {
  const d = item.data ?? {};
  const props: string[] = (d.properties ?? []).map((p: any) => String(p).toLowerCase());
  const parsed = opts.damage ? extractDiceExpr(String(opts.damage)) : null;
  const harm = { damage: parsed?.expr ?? opts.damage ?? (d.damage ? String(d.damage) : null), damageType: opts.damageType ?? (parsed?.rest || null) ?? d.damageType ?? null };
  if (d.weaponRange === "ranged" || (opts.thrown && d.throwRange)) {
    const rg = d.weaponRange === "ranged" ? d.range : d.throwRange;
    return { kind: "ranged", label: item.name, weapon: item.name, slug: item.slug ?? null, rangeFt: Number(rg?.normal ?? 80), longFt: Number(rg?.long ?? rg?.normal ?? 80), attack: true, cost: "action", ...harm };
  }
  return { kind: "melee", label: item.name, weapon: item.name, slug: item.slug ?? null, rangeFt: props.includes("reach") ? 10 : 5, attack: true, cost: "action", ...harm };
}

const centre = (t: Pick<MapToken, "x" | "y" | "size">) => ({ x: t.x + (t.size || 1) / 2, y: t.y + (t.size || 1) / 2 });

/** Distance (ft) between two creatures' spaces: 5e grid (every square incl. diagonals is 5 ft), edge to edge. */
export function tokenGapFt(a: Pick<MapToken, "x" | "y" | "size">, b: Pick<MapToken, "x" | "y" | "size">) {
  const ax1 = a.x + (a.size || 1) - 1, ay1 = a.y + (a.size || 1) - 1, bx1 = b.x + (b.size || 1) - 1, by1 = b.y + (b.size || 1) - 1;
  const dx = Math.max(0, b.x - ax1, a.x - bx1);
  const dy = Math.max(0, b.y - ay1, a.y - by1);
  return Math.max(dx, dy) * CELL_FT;
}

/** Feet from the actor's space to a grid point (cell corner / centre), counted in whole squares. */
export function pointGapFt(a: Pick<MapToken, "x" | "y" | "size">, p: { x: number; y: number }) {
  const n = a.size || 1;
  const dx = Math.max(0, a.x - p.x, p.x - (a.x + n));
  const dy = Math.max(0, a.y - p.y, p.y - (a.y + n));
  return Math.ceil(Math.max(dx, dy) - 1e-6) * CELL_FT;
}

/** Pull an aim point back inside the range (the player can only drag it so far). */
export function clampAimPoint(actor: Pick<MapToken, "x" | "y" | "size">, p: { x: number; y: number }, rangeFtMax: number, bounds?: { cols: number; rows: number }) {
  let q = { ...p };
  if (bounds) q = { x: Math.max(0, Math.min(bounds.cols, q.x)), y: Math.max(0, Math.min(bounds.rows, q.y)) };
  if (pointGapFt(actor, q) <= rangeFtMax) return { point: q, clamped: false };
  const c = centre(actor);
  // Binary search along the line from the actor to the point for the farthest legal spot.
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const t = { x: c.x + (q.x - c.x) * mid, y: c.y + (q.y - c.y) * mid };
    if (pointGapFt(actor, t) <= rangeFtMax) lo = mid;
    else hi = mid;
  }
  const t = { x: c.x + (q.x - c.x) * lo, y: c.y + (q.y - c.y) * lo };
  // Spheres snap to grid corners (5e point of origin); keep it legal after snapping.
  const snapped = { x: Math.round(t.x), y: Math.round(t.y) };
  return { point: pointGapFt(actor, snapped) <= rangeFtMax ? snapped : t, clamped: true };
}

export type AimAffected = { id: string; name: string; kind: MapToken["kind"]; ally: boolean; combatantId?: string | null; distFt: number; odds?: AimOdds | null };
export type AimPreview = {
  profile: AimProfile;
  point: { x: number; y: number };
  clamped: boolean;
  template: AreaTemplate | null;
  cells: { x: number; y: number }[];
  affected: AimAffected[];
  count: number;
  /** Single-target / weapon: the creature under the point. */
  target: AimAffected | null;
  band: "normal" | "long" | "out" | "self";
  distFt: number;
  /** False when a wall, closed door, or other blocker sits between the actor and the target. */
  hasLos: boolean;
  ok: boolean;
  reason?: string;
  /** "3 creatures · DEX save DC 15" */
  summary: string;
  /** Hit chance against the primary target, or save-fail odds for an area. */
  odds?: AimOdds | null;
};

const isEnemy = (actor: MapToken, o: MapToken) => (actor.kind === "pc" || actor.kind === "npc" ? o.kind === "monster" : o.kind === "pc" || o.kind === "npc");

/** Everything the map shows for an aimed action at a grid point (cell units, may be fractional). */
export function aimPreview(m: BattleMap, actor: MapToken, profile: AimProfile, raw: { x: number; y: number }): AimPreview {
  const live = (t: MapToken) => !t.hidden && (t.status ?? hpStatus(t.hp, t.maxHp)) !== "down";
  const toAff = (t: MapToken): AimAffected => ({ id: t.id, name: t.name, kind: t.kind, ally: !isEnemy(actor, t), combatantId: t.combatantId ?? null, distFt: tokenGapFt(actor, t) });
  const ab = (s?: { ability: string; dc: number | null } | null) => (s ? ` · ${s.ability.toUpperCase()} save${s.dc ? ` DC ${s.dc}` : ""}` : "");
  const bonus = profile.attackBonus;
  const withAttackOdds = (t: MapToken, band: AimPreview["band"], aff: AimAffected): AimAffected => {
    const sources = attackAdvSources(actor, t, profile, band);
    if ((profile.kind === "ranged" || profile.kind === "single") && rangedNearbyFoe(m, actor, (o) => isEnemy(actor, o))) {
      sources.push({ label: "Enemy nearby", kind: "dis" });
    }
    const cover = coverBetween(m, actor, t);
    const odds = attackOdds({ attackBonus: bonus, ac: t.ac, sources, cover });
    return { ...aff, odds };
  };
  const withSaveOdds = (t: MapToken, aff: AimAffected): AimAffected => {
    const ability = profile.save?.ability ?? "dex";
    const sources = saveAdvSources(t, ability);
    const odds = saveFailOdds({ dc: profile.save?.dc, saveBonus: t.saveBonuses?.[ability] ?? t.saveBonuses?.[ability.slice(0, 3)], sources, name: t.name });
    return { ...aff, odds };
  };
  if (profile.kind === "area" || profile.kind === "self") {
    const c = centre(actor);
    let point = raw, clamped = false;
    let tpl: AreaTemplate;
    if (profile.shape === "emanation" || profile.kind === "self" && !profile.shape) {
      tpl = { id: "aim", shape: "emanation", sizeFt: profile.sizeFt ?? 5, ox: actor.x, oy: actor.y, tokenId: actor.id, label: profile.label, spellSlug: profile.slug ?? null };
      point = c;
    } else if (profile.selfOrigin || profile.shape === "cone" || profile.shape === "line") {
      // Starts at the caster's edge and points toward the drag; the drag only sets direction.
      const ang = Math.atan2(raw.y - c.y, raw.x - c.x);
      const dir = Math.round(((ang * 180) / Math.PI) / 15) * 15;
      const half = (actor.size || 1) / 2;
      const ox = c.x + Math.cos((dir * Math.PI) / 180) * half;
      const oy = c.y + Math.sin((dir * Math.PI) / 180) * half;
      // A ranged line/cone (rare) still starts within range of the caster.
      tpl = { id: "aim", shape: profile.shape!, sizeFt: profile.sizeFt!, ...(profile.widthFt ? { widthFt: profile.widthFt } : {}), ox, oy, dir, label: profile.label, spellSlug: profile.slug ?? null };
      point = { x: ox + Math.cos((dir * Math.PI) / 180) * (profile.sizeFt! / CELL_FT), y: oy + Math.sin((dir * Math.PI) / 180) * (profile.sizeFt! / CELL_FT) };
    } else {
      const r = clampAimPoint(actor, profile.shape === "sphere" || profile.shape === "cylinder" ? { x: Math.round(raw.x), y: Math.round(raw.y) } : raw, profile.rangeFt, m);
      point = r.point; clamped = r.clamped;
      if (profile.shape === "cube") {
        const ang = Math.atan2(point.y - c.y, point.x - c.x);
        const dir = Math.round(((ang * 180) / Math.PI) / 90) * 90;
        tpl = { id: "aim", shape: "cube", sizeFt: profile.sizeFt!, ox: point.x, oy: point.y, dir, label: profile.label, spellSlug: profile.slug ?? null };
      } else tpl = { id: "aim", shape: profile.shape ?? "sphere", sizeFt: profile.sizeFt ?? 5, ox: point.x, oy: point.y, label: profile.label, spellSlug: profile.slug ?? null };
    }
    const cells = templateCells(m, tpl);
    const set = new Set(cells.map((k) => `${k.x},${k.y}`));
    const hit = m.tokens.filter((t) => live(t) && t.kind !== "object" && footprint(t).some((k) => set.has(`${k.x},${k.y}`)));
    const affected = hit.map((t) => (profile.save ? withSaveOdds(t, toAff(t)) : toAff(t)));
    const allies = affected.filter((a) => a.ally).length;
    const distFt = profile.kind === "self" || profile.selfOrigin ? 0 : pointGapFt(actor, point);
    const origin = { x: Math.floor(point.x), y: Math.floor(point.y), z: 0 };
    const hasLos = profile.selfOrigin || profile.kind === "self" || hasLineOfSight3d(m, { x: actor.x, y: actor.y, z: actor.elevationFt ?? 0 }, origin);
    const harm = formatAimHarm(profile);
    const est = profile.provisional ? " · estimated (the DM can correct this)" : "";
    const saveOdds = affected.map((a) => a.odds).filter((o): o is NonNullable<typeof o> => Boolean(o));
    const saveBit = formatSaveOddsSummary(saveOdds);
    const names = affected.map((a) => `${a.name}${a.ally ? " (ally)" : ""}`).join(", ");
    const summary = `In the area: ${names || "nobody"}. ${affected.length} creature${affected.length === 1 ? "" : "s"}${allies ? ` (${allies} all${allies === 1 ? "y" : "ies"}!)` : ""}${harm ? ` · ${harm}` : ""}${ab(profile.save)}${saveBit ? ` (${saveBit})` : ""}${profile.rangeFt ? ` · ${distFt}/${profile.rangeFt} ft` : ""}${hasLos ? "" : " · no line of sight"}${profile.note ? ` · ${profile.note}` : ""}${est}`;
    return { profile, point, clamped, template: tpl, cells, affected, count: affected.length, target: null, band: profile.rangeFt ? "normal" : "self", distFt, hasLos, ok: hasLos, reason: hasLos ? undefined : "No line of sight to that point", summary, odds: saveOdds[0] ?? null };
  }
  // Single target (weapon or spell): the creature under the point, in reach / range.
  const cell = { x: Math.floor(raw.x), y: Math.floor(raw.y) };
  const under = m.tokens.find((t) => live(t) && t.id !== actor.id && footprint(t).some((k) => k.x === cell.x && k.y === cell.y)) ?? null;
  const distFt = under ? tokenGapFt(actor, under) : pointGapFt(actor, { x: cell.x + 0.5, y: cell.y + 0.5 });
  const long = profile.longFt ?? profile.rangeFt;
  const band: AimPreview["band"] = distFt <= profile.rangeFt ? "normal" : distFt <= long ? "long" : "out";
  const hasLos = !under || hasLineOfSight3d(m, { x: actor.x, y: actor.y, z: actor.elevationFt ?? 0 }, { x: under.x, y: under.y, z: under.elevationFt ?? 0 });
  let target = under ? toAff(under) : null;
  let odds: AimOdds | null = null;
  if (under && target) {
    if (profile.attack) {
      target = withAttackOdds(under, band, target);
      odds = target.odds ?? null;
    } else if (profile.save) {
      target = withSaveOdds(under, target);
      odds = target.odds ?? null;
    }
  }
  const ok = Boolean(target) && band !== "out" && hasLos;
  const reason = !target
    ? "Pick a creature"
    : !hasLos
      ? `No line of sight (${distFt} ft)`
      : band === "out"
        ? `Out of range (${distFt} ft — ${profile.kind === "melee" ? `reach ${profile.rangeFt} ft` : `max ${long} ft`})`
        : undefined;
  const harm = formatAimHarm(profile);
  const est = profile.provisional ? " · estimated (the DM can correct this)" : "";
  const hitBit = hasLos && band !== "out" && odds ? ` · ${odds.label}` : "";
  const summary = target
    ? `${target.name} · ${distFt} ft${!hasLos ? " · no line of sight" : ""}${band === "long" && !odds ? " · long range: Disadvantage" : ""}${!odds && profile.attack ? " · attack roll" : ""}${hitBit}${harm ? ` · ${harm}` : ""}${ab(profile.save)}${profile.note ? ` · ${profile.note}` : ""}${est}`
    : `${profile.kind === "melee" ? `Reach ${profile.rangeFt} ft` : `Range ${profile.rangeFt}${profile.longFt && profile.longFt > profile.rangeFt ? `/${profile.longFt}` : ""} ft`}${harm ? ` · ${harm}` : ""}${est}`;
  return { profile, point: { x: cell.x + 0.5, y: cell.y + 0.5 }, clamped: false, template: null, cells: [], affected: target ? [target] : [], count: target ? 1 : 0, target, band, distFt, hasLos, ok, reason, summary, odds };
}

/**
 * Every square the token can still reach this turn and what it costs (5 ft a square, diagonals too;
 * difficult terrain and hazards double; walls, obstacles and enemies block; no ending on a creature).
 */
export function reachableCells(m: BattleMap, token: MapToken, budgetFt: number): Map<string, number> {
  const out = new Map<string, number>();
  if (budgetFt <= 0) return out;
  const size = token.size || 1;
  const enemy = (o: MapToken) => isEnemy(token, o);
  const occ = new Map<string, MapToken>();
  for (const o of m.tokens) if (o.id !== token.id && (o.status ?? hpStatus(o.hp, o.maxHp)) !== "down") for (const c of footprint(o)) occ.set(`${c.x},${c.y}`, o);
  const passThrough = (x: number, y: number) => footprint({ x, y, size }).every((c) => isPassable(terrainAt(m, c.x, c.y)) && (!occ.get(`${c.x},${c.y}`) || !enemy(occ.get(`${c.x},${c.y}`)!)));
  const canEnd = (x: number, y: number) => footprint({ x, y, size }).every((c) => !occ.has(`${c.x},${c.y}`));
  const field = moveField(m);
  const dist = new Map<string, number>([[`${token.x},${token.y}`, 0]]);
  const open: [number, number, number][] = [[0, token.x, token.y]];
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
    const [d, x, y] = open.splice(bi, 1)[0];
    if (d > (dist.get(`${x},${y}`) ?? Infinity)) continue;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx + size > m.cols || ny + size > m.rows) continue;
        if (!passThrough(nx, ny)) continue;
        if (dx && dy && !isPassable(terrainAt(m, x + dx, y)) && !isPassable(terrainAt(m, x, y + dy))) continue;
        const nd = d + enterCostFt(m, field, footprint({ x: nx, y: ny, size }));
        if (nd > budgetFt) continue;
        const k = `${nx},${ny}`;
        if (nd < (dist.get(k) ?? Infinity)) { dist.set(k, nd); open.push([nd, nx, ny]); }
      }
  }
  for (const [k, v] of dist) { const [x, y] = k.split(",").map(Number); if (v > 0 && canEnd(x, y)) out.set(k, v); }
  return out;
}

/** Path preview to a square with its cost (the host's findPath, so what you see is what the engine charges). */
export function movePreview(m: BattleMap, token: MapToken, to: { x: number; y: number }, leftFt: number) {
  const p = findPath(m, token, to.x, to.y, leftFt);
  return { ok: p.ok, costFt: p.costFt, path: p.path, leftAfterFt: Math.max(0, leftFt - p.costFt), error: p.error };
}

/**
 * SRD 5.2.1 jumping: Long Jump — with a 10-ft running start, up to your Strength score in feet
 * (half from standing); High Jump — 3 + Strength modifier feet with a running start (half standing).
 * Each foot jumped costs a foot of movement.
 */
export function jumpDistances(str: number) {
  const s = Math.max(1, Math.round(Number(str) || 10));
  const mod = Math.floor((s - 10) / 2);
  const runLong = s, standLong = Math.floor(s / 2);
  const runHigh = Math.max(0, 3 + mod), standHigh = Math.floor(Math.max(0, 3 + mod) / 2);
  return { runLongFt: runLong, standLongFt: standLong, runHighFt: runHigh, standHighFt: standHigh, runUpFt: 10 };
}

export type TurnResources = {
  name: string;
  isTurn: boolean;
  speedFt: number;
  movedFt: number;
  leftFt: number;
  dashFt: number;
  action: { left: number; max: number };
  bonus: { left: number; max: number };
  reaction: { left: number; max: number };
  slots: { level: number; left: number; max: number }[];
  ac: number | null;
  jump: ReturnType<typeof jumpDistances> | null;
};

/** The turn's resource bar: movement left, action / bonus / reaction, spell slots, AC. */
export function turnResources(input: { combat?: CombatState | null; combatantId?: string | null; token?: MapToken | null; sheet?: any; spellSlots?: { max: Record<string, number>; left: Record<string, number> } | null }): TurnResources | null {
  const { combat, token, sheet } = input;
  const cid = input.combatantId ?? token?.combatantId ?? null;
  const e = combat && cid ? economyOf(combat, cid) : null;
  const speedFt = (token?.speedFt ?? Number(sheet?.speedFt ?? sheet?.speed ?? 30)) || 30;
  const dashFt = Math.max(0, token?.dashFt ?? 0);
  const movedFt = Math.max(0, token?.movedFt ?? 0);
  const leftFt = Math.max(0, speedFt + dashFt - movedFt);
  const slots: TurnResources["slots"] = [];
  if (input.spellSlots) for (const [k, max] of Object.entries(input.spellSlots.max)) {
    const level = Number(String(k).replace(/\D/g, ""));
    if (level && max > 0) slots.push({ level, max, left: Math.max(0, Math.min(max, Number(input.spellSlots.left[k] ?? max))) });
  }
  slots.sort((a, b) => a.level - b.level);
  const s = (x?: { left: number; max: number }) => (x ? { left: x.left, max: x.max } : { left: 1, max: 1 });
  const str = Number(sheet?.abilities?.str);
  return {
    name: e?.name ?? token?.name ?? sheet?.name ?? "",
    isTurn: Boolean(e?.isTurn),
    speedFt, movedFt, leftFt, dashFt,
    action: s(e?.action), bonus: s(e?.bonus), reaction: s(e?.reaction),
    slots,
    ac: sheet?.ac != null ? Number(sheet.ac) : (token as any)?.ac != null ? Number((token as any).ac) : null,
    jump: Number.isFinite(str) && str > 0 ? jumpDistances(str) : null,
  };
}
