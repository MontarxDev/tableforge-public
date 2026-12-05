/**
 * House oath and domain actions the dock can fire. The engine rolls the save and writes the condition.
 * Original mechanics only — no book text.
 */
import {
  applyCondition,
  canSpend,
  classLevelOf,
  naturesWrathRestrained,
  perceives,
  pushRider,
  revealTrueForm,
  rollD20,
  ruleOfCoolPlan,
  spendChannelUse,
  spendEconomy,
  syncClassResources,
  tokenGapFt,
  turnFaithlessOutcome,
  type BattleMap,
  type MapToken,
} from "@tableforge/shared";
import { getCombat, mutateCombat } from "./combat.js";
import { getCharacter, listCharactersForCampaign, saveSheet, updateCharacterHp } from "./characters.js";
import { getActiveMap, saveMap } from "./battlemap.js";
import { spellbookContext } from "./spellbook.js";
import { appendEvent } from "./event-log.js";
import { entityBySlug } from "../routes/battlemap.js";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";

const blows = new Map<string, { fromId: string; toId: string; amount: number }>();

export function recordBlow(combatId: string, fromId: string | undefined, toId: string, amount: number) {
  if (!fromId || amount <= 0 || fromId === toId) return;
  const hit = { fromId, toId, amount };
  blows.set(`${combatId}:${toId}`, hit);
  blows.set(`${combatId}:by:${fromId}`, hit);
}

export function lastBlowBy(combatId: string, attackerId: string) {
  return blows.get(`${combatId}:by:${attackerId}`) ?? null;
}

export function lastBlowOn(combatId: string, victimId: string) {
  return blows.get(`${combatId}:${victimId}`) ?? null;
}

type Ctx = { db: Db; registry: CatalogRegistry; catalogId: string; campaignId: string; sessionId?: string | null; userId?: string; rng?: () => number };

function gap(map: BattleMap, a: MapToken, b: MapToken): number {
  return tokenGapFt(a, b);
}

function tokenOf(map: BattleMap, id: string): MapToken | undefined {
  return map.tokens.find((t) => t.combatantId === id || t.characterId === id || t.id === id);
}

function kindOf(ctx: Ctx, slug: string | null | undefined): string {
  if (!slug) return "";
  return String(entityBySlug(ctx.registry, ctx.catalogId, "monster", slug)?.data?.type ?? "");
}

function saveMod(ctx: Ctx, who: { id: string; isPc?: boolean; monsterSlug?: string | null }, ability: string): number {
  const ab = ability.slice(0, 3);
  if (who.isPc) {
    const sheet: any = getCharacter(ctx.db, who.id)?.sheet ?? {};
    const score = Number(sheet.abilities?.[ab] ?? sheet.abilities?.[ability] ?? 10);
    const mod = Math.floor((score - 10) / 2);
    const saves = (sheet.savingThrows ?? []).map((s: string) => String(s).toLowerCase().slice(0, 3));
    const pb = Number(sheet.proficiencyBonus ?? 2);
    return mod + (saves.includes(ab) ? pb : 0);
  }
  const data: any = entityBySlug(ctx.registry, ctx.catalogId, "monster", who.monsterSlug ?? "")?.data ?? {};
  const score = Number(data[ab] ?? data.abilities?.[ab] ?? data.abilities?.[ability] ?? 10);
  const mod = Math.floor((score - 10) / 2);
  const rawSaves = data.savingThrows ?? data.saves ?? [];
  const saves = (Array.isArray(rawSaves) ? rawSaves : Object.keys(rawSaves)).map((s: string) => String(s).toLowerCase().slice(0, 3));
  const pb = Number(data.proficiencyBonus ?? 2);
  return mod + (saves.includes(ab) ? pb : 0);
}

function spend(ctx: Ctx, combatId: string, characterId: string, slot: "action" | "bonus" | "reaction", note: string, channel: boolean): string | null {
  const combat = getCombat(combatId);
  if (!combat) return "No fight";
  const gate = canSpend(combat, characterId, slot);
  if (!gate.ok) return gate.reason;
  const ch = getCharacter(ctx.db, characterId);
  if (!ch) return "No sheet";
  if (channel) {
    const pools = syncClassResources(ch.sheet as any);
    const spent = spendChannelUse(pools);
    if (spent.error) return spent.error;
    saveSheet(ctx.db, characterId, { ...ch.sheet, resources: spent.pools });
  }
  try { mutateCombat(combatId, (s) => spendEconomy(s, characterId, slot, note)); } catch { /* already recorded */ }
  return null;
}

export function resolveHouseFeature(input: {
  ctx: Ctx;
  combatId: string;
  characterId: string;
  slug: string;
  targetId?: string | null;
  choice?: string | null;
}): { ok: boolean; lines: string[]; text: string; error?: string } {
  const { ctx, combatId, characterId, slug } = input;
  const combat = getCombat(combatId);
  const actor = combat?.combatants.find((c) => c.id === characterId);
  if (!combat || !actor) return { ok: false, lines: [], text: "", error: "No fight" };
  const ch = getCharacter(ctx.db, characterId);
  if (!ch) return { ok: false, lines: [], text: "", error: "No sheet" };
  const sheet: any = ch.sheet ?? {};
  const map = getActiveMap(ctx.db, ctx.campaignId);
  const dc = (() => { try { return spellbookContext(ctx.registry, ch as any).profile.saveDC ?? 10; } catch { return 10; } })();
  const rng = ctx.rng ?? Math.random;
  const target = input.targetId ? combat.combatants.find((c) => c.id === input.targetId) : undefined;

  if (slug === "natures-wrath") {
    if (sheet.subclassSlug !== "oath-of-the-ancients" || classLevelOf(sheet, "paladin") < 3) return { ok: false, lines: [], text: "", error: "Nature's Wrath needs Oath of the Ancients" };
    if (!target) return { ok: false, lines: [], text: "", error: "Pick a creature" };
    const err = spend(ctx, combatId, characterId, "action", "Nature's Wrath", true);
    if (err) return { ok: false, lines: [], text: "", error: err };
    const ability = input.choice === "dex" ? "dex" : "str";
    const total = rollD20(saveMod(ctx, target, ability), "normal", rng).total;
    const fail = naturesWrathRestrained(total, dc);
    if (fail) {
      mutateCombat(combatId, (s) => pushRider(applyCondition(s, target.id, "restrained"), { combatantId: target.id, casterId: characterId, kind: "condition", name: "restrained", rounds: 10, until: "save", save: ability, dc }));
    }
    const line = `${actor.name} calls Nature's Wrath on ${target.name}: ${ability.toUpperCase()} save ${total} vs DC ${dc} — ${fail ? "restrained" : "resists"}`;
    return { ok: true, lines: [line], text: line };
  }

  if (slug === "turn-the-faithless") {
    if (sheet.subclassSlug !== "oath-of-the-ancients" || classLevelOf(sheet, "paladin") < 3) return { ok: false, lines: [], text: "", error: "Turn the Faithless needs Oath of the Ancients" };
    const err = spend(ctx, combatId, characterId, "action", "Turn the Faithless", true);
    if (err) return { ok: false, lines: [], text: "", error: err };
    const lines = [`${actor.name} turns the faithless (DC ${dc})`];
    const me = map ? tokenOf(map, characterId) : undefined;
    for (const foe of combat.combatants) {
      if (foe.id === characterId || foe.hp <= 0) continue;
      const them = map && me ? tokenOf(map, foe.id) : undefined;
      const dist = me && them ? gap(map!, me, them) : 10;
      const total = rollD20(saveMod(ctx, foe, "wis"), "normal", rng).total;
      const outcome = turnFaithlessOutcome({ distFt: dist, canPerceive: perceives(foe.conditions), kind: kindOf(ctx, foe.monsterSlug), saveTotal: total, dc });
      if (outcome === "turned") {
        mutateCombat(combatId, (s) => {
          const next = applyCondition(s, foe.id, "turned");
          const shown = revealTrueForm(next.combatants.find((c) => c.id === foe.id)?.conditions ?? []);
          return { ...next, combatants: next.combatants.map((c) => (c.id === foe.id ? { ...c, conditions: shown } : c)) };
        });
        lines.push(`${foe.name} is turned and its true form shows (${total} vs DC ${dc})`);
      } else if (outcome === "saved") lines.push(`${foe.name} saves (${total} vs DC ${dc})`);
    }
    return { ok: true, lines, text: lines.join("\n") };
  }

  if (slug === "abjure-enemy") {
    if (sheet.subclassSlug !== "oath-of-vengeance" || classLevelOf(sheet, "paladin") < 3) return { ok: false, lines: [], text: "", error: "Abjure Enemy needs Oath of Vengeance" };
    if (!target) return { ok: false, lines: [], text: "", error: "Pick a creature" };
    const err = spend(ctx, combatId, characterId, "action", "Abjure Enemy", true);
    if (err) return { ok: false, lines: [], text: "", error: err };
    const kind = kindOf(ctx, target.monsterSlug);
    const hard = /\b(fiend|undead)\b/i.test(kind);
    const total = rollD20(saveMod(ctx, target, "wis"), hard ? "disadvantage" : "normal", rng).total;
    const saved = total >= dc;
    const tag = saved ? "abjure-slow" : "abjure-fear";
    mutateCombat(combatId, (s) => pushRider(applyCondition(s, target.id, tag), { combatantId: target.id, casterId: characterId, kind: "condition", name: tag, rounds: 10, until: "end" }));
    const line = `${actor.name} abjures ${target.name}: Wisdom ${total} vs DC ${dc}${hard ? " (disadvantage)" : ""} — ${saved ? "speed halved" : "frightened, speed 0"}`;
    return { ok: true, lines: [line], text: line };
  }

  if (slug === "vow-of-enmity") {
    if (sheet.subclassSlug !== "oath-of-vengeance" || classLevelOf(sheet, "paladin") < 3) return { ok: false, lines: [], text: "", error: "Vow of Enmity needs Oath of Vengeance" };
    if (!target) return { ok: false, lines: [], text: "", error: "Pick a creature" };
    const err = spend(ctx, combatId, characterId, "bonus", "Vow of Enmity", true);
    if (err) return { ok: false, lines: [], text: "", error: err };
    saveSheet(ctx.db, characterId, { ...sheet, houseMarks: { ...(sheet.houseMarks ?? {}), vowTargetId: target.id, vowRounds: 10 } });
    const line = `${actor.name} swears a Vow of Enmity against ${target.name} (advantage on attacks for 1 minute)`;
    return { ok: true, lines: [line], text: line };
  }

  if (slug === "emissary-of-peace") {
    if (sheet.subclassSlug !== "oath-of-redemption" || classLevelOf(sheet, "paladin") < 3) return { ok: false, lines: [], text: "", error: "Emissary of Peace needs Oath of Redemption" };
    const err = spend(ctx, combatId, characterId, "bonus", "Emissary of Peace", true);
    if (err) return { ok: false, lines: [], text: "", error: err };
    saveSheet(ctx.db, characterId, { ...sheet, houseMarks: { ...(sheet.houseMarks ?? {}), peaceUntil: Date.now() + 10 * 60 * 1000 } });
    const line = `${actor.name} speaks as an Emissary of Peace (+5 Persuasion for 10 minutes)`;
    return { ok: true, lines: [line], text: line };
  }

  if (slug === "elder-champion") {
    if (sheet.subclassSlug !== "oath-of-the-ancients" || classLevelOf(sheet, "paladin") < 20) return { ok: false, lines: [], text: "", error: "Elder Champion is a 20th-level Ancients feature" };
    if ((sheet.houseMarks?.elderRounds ?? 0) > 0) return { ok: false, lines: [], text: "", error: "Elder Champion is already active" };
    const err = spend(ctx, combatId, characterId, "action", "Elder Champion", false);
    if (err) return { ok: false, lines: [], text: "", error: err };
    saveSheet(ctx.db, characterId, { ...sheet, houseMarks: { ...(sheet.houseMarks ?? {}), elderRounds: 10 } });
    const line = `${actor.name} becomes an Elder Champion for 1 minute`;
    return { ok: true, lines: [line], text: line };
  }

  if (slug === "avenging-angel") {
    if (sheet.subclassSlug !== "oath-of-vengeance" || classLevelOf(sheet, "paladin") < 20) return { ok: false, lines: [], text: "", error: "Avenging Angel is a 20th-level Vengeance feature" };
    if ((sheet.houseMarks?.angelRounds ?? 0) > 0) return { ok: false, lines: [], text: "", error: "Avenging Angel is already active" };
    const err = spend(ctx, combatId, characterId, "action", "Avenging Angel", false);
    if (err) return { ok: false, lines: [], text: "", error: err };
    saveSheet(ctx.db, characterId, { ...sheet, houseMarks: { ...(sheet.houseMarks ?? {}), angelRounds: 600 } });
    const line = `${actor.name} becomes an Avenging Angel for 1 hour (fly 60 ft)`;
    return { ok: true, lines: [line], text: line };
  }

  if (slug === "rebuke-the-violent") {
    if (sheet.subclassSlug !== "oath-of-redemption" || classLevelOf(sheet, "paladin") < 3) return { ok: false, lines: [], text: "", error: "Rebuke the Violent needs Oath of Redemption" };
    if (!target) return { ok: false, lines: [], text: "", error: "Pick the attacker" };
    const blow = lastBlowBy(combatId, target.id);
    if (!blow) return { ok: false, lines: [], text: "", error: "That creature has not just damaged anyone" };
    const err = spend(ctx, combatId, characterId, "reaction", "Rebuke the Violent", true);
    if (err) return { ok: false, lines: [], text: "", error: err };
    const total = rollD20(saveMod(ctx, target, "wis"), "normal", rng).total;
    const radiant = total >= dc ? Math.floor(blow.amount / 2) : blow.amount;
    const hp = Math.max(0, target.hp - radiant);
    mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === target.id ? { ...c, hp } : c)) }));
    const line = `${actor.name} rebukes ${target.name}: Wisdom ${total} vs DC ${dc} — ${radiant} radiant`;
    return { ok: true, lines: [line], text: line };
  }

  if (slug === "aura-of-the-guardian") {
    if (sheet.subclassSlug !== "oath-of-redemption" || classLevelOf(sheet, "paladin") < 7) return { ok: false, lines: [], text: "", error: "Aura of the Guardian needs Oath of Redemption" };
    if (!target || target.id === characterId) return { ok: false, lines: [], text: "", error: "Pick the ally who was just hurt" };
    const blow = lastBlowOn(combatId, target.id);
    if (!blow) return { ok: false, lines: [], text: "", error: "That creature has not just taken damage" };
    const err = spend(ctx, combatId, characterId, "reaction", "Aura of the Guardian", false);
    if (err) return { ok: false, lines: [], text: "", error: err };
    const restored = Math.min(target.maxHp, target.hp + blow.amount);
    mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === target.id ? { ...c, hp: restored } : c)) }));
    if (target.isPc) { try { updateCharacterHp(ctx.db, target.id, blow.amount); } catch { /* best-effort */ } }
    const mine = Math.max(0, actor.hp - blow.amount);
    mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === actor.id ? { ...c, hp: mine } : c)) }));
    try { updateCharacterHp(ctx.db, characterId, -blow.amount); } catch { /* best-effort */ }
    const line = `${actor.name} takes ${blow.amount} damage in ${target.name}'s place (not reduced)`;
    return { ok: true, lines: [line], text: line };
  }

  if (slug === "soul-of-vengeance") {
    if (sheet.subclassSlug !== "oath-of-vengeance" || classLevelOf(sheet, "paladin") < 15) return { ok: false, lines: [], text: "", error: "Soul of Vengeance is a 15th-level feature" };
    if (!target || sheet.houseMarks?.vowTargetId !== target.id) return { ok: false, lines: [], text: "", error: "That creature is not under your Vow of Enmity" };
    const err = spend(ctx, combatId, characterId, "reaction", "Soul of Vengeance", false);
    if (err) return { ok: false, lines: [], text: "", error: err };
    saveSheet(ctx.db, characterId, { ...sheet, houseMarks: { ...(sheet.houseMarks ?? {}), freeMelee: target.id } });
    const line = `${actor.name} may make one melee attack against ${target.name} without spending an action`;
    return { ok: true, lines: [line], text: line };
  }

  return { ok: false, lines: [], text: "", error: "That isn't a house feature" };
}

/** DM-only. Logs the line. Never changes hit points or spell slots. */
export function applyRuleOfCool(input: {
  db: Db;
  registry: CatalogRegistry;
  campaignId: string;
  sessionId: string;
  userId: string;
  characterId?: string | null;
  op: string;
  who: string;
  ability?: string;
  dc?: number;
  note?: string;
}): { ok: true; line: string; stunt?: { ability: string; dc: number; who: string } } | { ok: false; error: string } {
  const plan = ruleOfCoolPlan(input);
  if (!plan.ok) return plan;
  let ch: ReturnType<typeof getCharacter> | null = null;
  if (input.characterId) {
    try { ch = getCharacter(input.db, input.characterId); } catch { ch = null; }
  }
  if (!ch) ch = listCharactersForCampaign(input.db, input.campaignId).find((p) => p.name.toLowerCase() === input.who.toLowerCase()) ?? null;
  if (plan.op === "advantage") {
    if (ch) saveSheet(input.db, ch.id, { ...ch.sheet, coolAdvantage: true });
  } else if (plan.op === "inspiration") {
    if (ch) saveSheet(input.db, ch.id, { ...ch.sheet, inspiration: true });
  }
  appendEvent(input.db, input.sessionId, "roll", { kind: "other", text: plan.line, characterName: input.who });
  return plan.op === "stunt" && plan.ability && plan.dc
    ? { ok: true, line: plan.line, stunt: { ability: plan.ability, dc: plan.dc, who: input.who } }
    : { ok: true, line: plan.line };
}
