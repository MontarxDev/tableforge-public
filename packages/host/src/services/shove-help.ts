/**
 * Resolve the Shove and Help dock actions. 2014 Shove is a contested Athletics check;
 * 2024 Shove is an Unarmed Strike that forces a Strength or Dexterity save vs 8+STR+PB.
 * Help grants Advantage (or stabilises / revives a downed ally). Pure resolution; the
 * route spends the action and writes the map / tracker.
 */
import { helpDowned, helpMarksConsumed, isPassable, removeSheetCondition, rollD20, shove, shovePushCell, shoveSaveDc, skillBonus, terrainAt, type BattleMap, type HouseRules, type MapToken } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { getCharacter, saveSheet } from "./characters.js";
import { combatRemoveCondition, listCombats } from "./combat.js";
import { getActiveMap, saveMap } from "./battlemap.js";

export type ShoveChoice = "push" | "prone";
type Rng = () => number;

const sizeName = (t: Pick<MapToken, "size">) => {
  const s = t.size || 1;
  return s <= 0 ? "tiny" : s === 1 ? "medium" : s === 2 ? "large" : s === 3 ? "huge" : "gargantuan";
};

const mod = (score: number | undefined) => Math.floor(((Number(score) || 10) - 10) / 2);

function skillOf(sheet: any, skill: "Athletics" | "Acrobatics"): number {
  if (!sheet) return 0;
  if (sheet.abilities || sheet.savingThrows || sheet.skills) return skillBonus(sheet, skill).bonus;
  const key = skill.toLowerCase();
  const listed = sheet.skills?.[key] ?? sheet.skills?.[skill];
  if (typeof listed === "number" && Number.isFinite(listed)) return listed;
  return skill === "Athletics" ? mod(sheet.abilities?.str) : mod(sheet.abilities?.dex);
}

function saveOf(token: MapToken, sheet: any, ab: "str" | "dex"): number {
  const fromTok = token.saveBonuses?.[ab];
  if (typeof fromTok === "number" && Number.isFinite(fromTok)) return fromTok;
  if (sheet?.abilities) {
    const listed = sheet.saves?.[ab] ?? sheet.savingThrows?.[ab];
    if (typeof listed === "number") return listed;
    return mod(sheet.abilities[ab]);
  }
  return 0;
}

/** Whether the destination square is on the map, empty, and walkable. */
export function canLand(m: BattleMap, dest: { x: number; y: number }, ignoreId: string): boolean {
  if (dest.x < 0 || dest.y < 0 || dest.x >= m.cols || dest.y >= m.rows) return false;
  if (!isPassable(terrainAt(m, dest.x, dest.y))) return false;
  return !m.tokens.some((t) => t.id !== ignoreId && !t.hidden && t.x === dest.x && t.y === dest.y && (t.status !== "down"));
}

export function resolveShove(input: {
  edition: "2014" | "2024";
  rules: Pick<HouseRules, "shoveVsPassive">;
  map: BattleMap;
  actor: MapToken;
  target: MapToken;
  actorSheet: any;
  targetSheet: any;
  choice: ShoveChoice;
  strMod: number;
  proficiencyBonus: number;
  rng?: Rng;
}): { ok: true; success: boolean; effect: string; text: string; rolls: unknown[]; dest?: { x: number; y: number } } | { ok: false; error: string } {
  const rng = input.rng ?? Math.random;
  const sized = shove({
    attackerSize: sizeName(input.actor),
    targetSize: sizeName(input.target),
    attackerTotal: 1,
    targetTotal: 0,
    choice: input.choice,
  });
  if (!sized.ok) return { ok: false, error: sized.reason };

  if (input.edition === "2024") {
    const dc = shoveSaveDc(input.strMod, input.proficiencyBonus);
    const strB = saveOf(input.target, input.targetSheet, "str");
    const dexB = saveOf(input.target, input.targetSheet, "dex");
    const used = dexB >= strB ? { ab: "DEX", bonus: dexB } : { ab: "STR", bonus: strB };
    const roll = rollD20(used.bonus, "normal", rng);
    const success = roll.total < dc; // fail the save → shoved
    const effect = success ? (input.choice === "prone" ? "prone" : "pushed 5 ft") : "resisted";
    let dest: { x: number; y: number } | undefined;
    let landed = effect;
    if (success && input.choice === "push") {
      dest = shovePushCell(input.actor, input.target);
      if (!canLand(input.map, dest, input.target.id)) {
        dest = undefined;
        landed = "no room to push";
      }
    }
    const text = success
      ? `${input.target.name} fails a ${used.ab} save ${roll.total} vs DC ${dc} and is ${landed}.`
      : `${input.target.name} makes a ${used.ab} save ${roll.total} vs DC ${dc} and stands firm.`;
    return { ok: true, success, effect: landed, text, rolls: [{ kind: "save", ability: used.ab, dc, ...roll }], dest };
  }

  const atkBonus = skillOf(input.actorSheet, "Athletics");
  const ath = skillOf(input.targetSheet, "Athletics");
  const acr = skillOf(input.targetSheet, "Acrobatics");
  const defSkill = acr > ath ? "Acrobatics" : "Athletics";
  const defBonus = Math.max(ath, acr);
  const atk = rollD20(atkBonus, "normal", rng);
  const def = input.rules.shoveVsPassive
    ? { dice: [] as number[], kept: 10, modifier: defBonus, total: 10 + defBonus, mode: "normal" as const, nat20: false, nat1: false, passive: true, skill: defSkill }
    : { ...rollD20(defBonus, "normal", rng), skill: defSkill };
  const outcome = shove({
    attackerSize: sizeName(input.actor),
    targetSize: sizeName(input.target),
    attackerTotal: atk.total,
    targetTotal: def.total,
    choice: input.choice,
  });
  if (!outcome.ok) return { ok: false, error: outcome.reason };
  let dest: { x: number; y: number } | undefined;
  let effect = outcome.effect;
  if (outcome.success && input.choice === "push") {
    dest = shovePushCell(input.actor, input.target);
    if (!canLand(input.map, dest, input.target.id)) {
      dest = undefined;
      effect = "no room to push";
    }
  }
  const defLine = "passive" in def && def.passive ? `passive ${defSkill} ${def.total}` : `${defSkill} ${def.total}`;
  const text = outcome.success
    ? `${input.actor.name} Athletics ${atk.total} beats ${input.target.name}'s ${defLine} — ${effect}.`
    : `${input.actor.name} Athletics ${atk.total} doesn't beat ${input.target.name}'s ${defLine} — the shove is resisted.`;
  return { ok: true, success: outcome.success, effect, text, rolls: [{ kind: "skill", skill: "Athletics", ...atk }, def], dest };
}

export function resolveHelp(input: {
  rules: Pick<HouseRules, "helpRevives">;
  actor: MapToken;
  target: MapToken;
  actorSheet: any;
  healersKit?: boolean;
  rng?: Rng;
}): { ok: true; text: string; effect: "advantage" | "distract" | "stabilize" | "revive" | "none"; hp?: number; condition?: "helped" | "distracted"; resetDeathSaves?: boolean; rolls?: unknown[] } | { ok: false; error: string } {
  const ally = input.actor.kind === "pc" || input.actor.kind === "npc" ? input.target.kind === "pc" || input.target.kind === "npc" : input.target.kind === "monster";
  const hp = input.target.hp ?? 1;
  if (hp <= 0) {
    const med = skillBonus(input.actorSheet ?? {}, "Medicine");
    let medicineTotal: number | null = null;
    const rolls: unknown[] = [];
    if (!input.rules.helpRevives && !input.healersKit) {
      const roll = rollD20(med.bonus, "normal", input.rng ?? Math.random);
      medicineTotal = roll.total;
      rolls.push({ kind: "skill", skill: "Medicine", ...roll });
    }
    const out = helpDowned(input.rules, { targetHp: hp, medicineTotal, healersKit: input.healersKit });
    if (!out.ok && medicineTotal == null && !input.rules.helpRevives && !input.healersKit) {
      return { ok: false, error: out.text };
    }
    const effect = out.hp > 0 ? "revive" : out.stable ? "stabilize" : "none";
    return { ok: true, text: out.text, effect, hp: out.hp, resetDeathSaves: out.resetDeathSaves, rolls };
  }
  if (ally) {
    return { ok: true, text: `Help: ${input.target.name} has Advantage on their next attack or check.`, effect: "advantage", condition: "helped" };
  }
  return { ok: true, text: `Help: the next attack against ${input.target.name} has Advantage.`, effect: "distract", condition: "distracted" };
}


/** A successful Medicine check or a healer's kit leaves the ally stable at 0 HP and stops death saves. */
export function recordStabilized(sheet: { deathSaves?: { success?: number; fail?: number; stable?: boolean; dead?: boolean }; currentHp?: number; conditions?: string[] }, hp: number) {
  const stable = hp <= 0;
  return {
    ...sheet,
    currentHp: hp,
    deathSaves: { success: 0, fail: 0, stable, dead: false },
    conditions: stable ? [...new Set([...(sheet.conditions ?? []).filter((c) => c !== "dead"), "unconscious"])] : (sheet.conditions ?? []).filter((c) => c !== "unconscious" && c !== "dead"),
  };
}

export function combatForSession(sessionId: string) {
  return listCombats().find((c) => c.sessionId === sessionId && c.status === "active") ?? null;
}

export function unionConditions(...lists: Array<readonly string[] | null | undefined>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const c of list ?? []) {
      const k = String(c).toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(String(c));
    }
  }
  return out;
}

/** Drop Help marks from the tracker, the map token, and the character sheet after the roll that used them. */
export function clearHelpMarks(db: Db, campaignId: string, sessionId: string, marks: { id: string; condition: "helped" | "distracted" }[]): void {
  if (!marks.length) return;
  const live = combatForSession(sessionId);
  for (const m of marks) {
    if (live) {
      try {
        combatRemoveCondition(live.id, m.id, m.condition);
      } catch {
        /* already gone or combat ended */
      }
    }
    try {
      const ch = getCharacter(db, m.id);
      if (ch && (ch.sheet as any)?.conditions?.some((c: string) => String(c).toLowerCase() === m.condition)) {
        saveSheet(db, ch.id, removeSheetCondition(ch.sheet, m.condition));
      }
    } catch {
      /* monster or no sheet */
    }
  }
  const map = getActiveMap(db, campaignId);
  if (!map) return;
  const byId = new Map(marks.map((m) => [m.id, m.condition]));
  const tokens = map.tokens.map((t) => {
    const cond = byId.get(t.combatantId ?? "") ?? byId.get(t.characterId ?? "") ?? byId.get(t.id);
    if (!cond) return t;
    const next = (t.conditions ?? []).filter((c) => String(c).toLowerCase() !== cond);
    return next.length === (t.conditions ?? []).length ? t : { ...t, conditions: next };
  });
  if (tokens.some((t, i) => t !== map.tokens[i])) saveMap(db, { ...map, tokens }, "help-mark");
}

export { helpMarksConsumed };
