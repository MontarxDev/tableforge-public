/**
 * Anything-goes referee (host side). Pipeline for a freeform player action:
 *
 *   1. classifyFreeform: out-of-character asides and rules questions never get a ruling
 *   2. SRD grounding: the "D20 Tests / Ability Checks / Difficulty Class" passages plus topical ones
 *      (Climbing, Falling, Breaking Objects, Burning, Hiding, Influence, Improvised Weapons…) are
 *      injected automatically, like the rules grounding for the DM's replies
 *   3. one constrained-JSON model call (response_format json_schema) → validateRuling
 *   4. on errors: one repair call listing them → validateRuling
 *   5. still bad (or no model): fallbackRuling — a sensible keyword ruling, never a refusal
 *
 * Rulings are stored (table `rulings`) and announced as a `ruling` event; the acting player taps
 * Roll → POST /api/rulings/:id/roll rolls server-side (3D dice via the normal `roll` event),
 * picks the success / failure / failure-by-5 branch, applies its world effects and asks the AI DM to
 * narrate. See docs/freeform-actions.md.
 */
import { randomUUID } from "node:crypto";
import {
  classifyFreeform,
  fallbackRuling,
  validateRuling,
  refereePrompt,
  outcomeOf,
  effectsFor,
  outcomeText,
  rulingLine,
  checkLabel,
  RULING_JSON_SCHEMA,
  dcLabel,
  skillBonus,
  saveBonus,
  modOf,
  rollD20,
  fmtMod,
  rollMathFor,
  conditionRollEffects,
  combineModes,
  helpMarkEffects,
  helpMarksConsumed,
  critDamage,
  dcLabel as dcLabelOf,
  type RollMath,
  type RulingCheck,
  type RulingAttack,
  type Ruling,
  type RulingContext,
  type Outcome,
  type WorldEffect,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import type { OllamaClient, ChatMessage } from "../ai/ollama.js";
import type { RuleChunk } from "../rules/rules-index.js";
import { appendEvent } from "./event-log.js";
import { getCharacter, saveSheet } from "./characters.js";
import { getActiveMap } from "./battlemap.js";
import { clearHelpMarks, combatForSession, unionConditions } from "./shove-help.js";
import { spellbookContext } from "./spellbook.js";

export type RulingStatus = "pending" | "resolved" | "cancelled" | "applied";
export type StoredRuling = {
  id: string;
  campaignId: string;
  sessionId: string;
  userId: string;
  characterId: string | null;
  characterName: string;
  action: string;
  ruling: Ruling;
  status: RulingStatus;
  result?: RulingResult | null;
  /** How we got here: model attempts, validation errors, SRD passages injected. */
  meta: { attempts: number; errors: string[]; fixes: string[]; sources: string[]; effectsFrom?: "model" | "fallback"; castOnAllow?: string; /** A plain spell use held for the DM: its dice are rolled when it is cast. */ heldPlainUse?: import("./spell-guards.js").PlainSpellUse; sceneId?: string | null; sceneTitle?: string | null };
  createdAt: string;
};
export type RulingResult = { outcome: Outcome | "auto"; total?: number; dice?: number[]; kept?: number; modifier?: number; dc?: number; text: string; applied: string[] };

function ensure(db: Db) {
  db.$client.exec(`CREATE TABLE IF NOT EXISTS rulings (
    id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, session_id TEXT NOT NULL, data_json TEXT NOT NULL,
    status TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS rulings_session ON rulings(session_id, status);`);
}

export function saveRuling(db: Db, r: StoredRuling) {
  ensure(db);
  db.$client.prepare(`INSERT INTO rulings (id, campaign_id, session_id, data_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, status = excluded.status`).run(r.id, r.campaignId, r.sessionId, JSON.stringify(r), r.status, r.createdAt);
  return r;
}
export function getRuling(db: Db, id: string): StoredRuling | null {
  ensure(db);
  const row = db.$client.prepare(`SELECT data_json FROM rulings WHERE id = ?`).get(id) as { data_json: string } | undefined;
  return row ? (JSON.parse(row.data_json) as StoredRuling) : null;
}
export function pendingRulings(db: Db, sessionId: string): StoredRuling[] {
  ensure(db);
  return (db.$client.prepare(`SELECT data_json FROM rulings WHERE session_id = ? AND status = 'pending' ORDER BY created_at`).all(sessionId) as { data_json: string }[]).map((r) => JSON.parse(r.data_json));
}

/** Pending rulings in the campaign's open sessions (a roll still waiting holds scene changes — Phase 2.2). */
export function pendingRulingsForCampaign(db: Db, campaignId: string): StoredRuling[] {
  ensure(db);
  return (
    db.$client
      .prepare(`SELECT r.data_json FROM rulings r JOIN sessions s ON s.id = r.session_id WHERE r.campaign_id = ? AND r.status = 'pending' AND s.status = 'active' ORDER BY r.created_at`)
      .all(campaignId) as { data_json: string }[]
  ).map((r) => JSON.parse(r.data_json));
}

/** What a player's screen gets: the call and the stakes, never the DM-side effect plumbing. */
export function publicRuling(r: StoredRuling) {
  const { effects: _e, source: _s, ...rest } = r.ruling;
  const { applied: _a, ...res } = r.result ?? ({} as RulingResult);
  // A foe's AC is hidden at the table: attack cards say "vs AC ?" until the engine rules hit or miss.
  const ruling = rest.attack && rest.check ? { ...rest, check: { ...rest.check, dc: 0, difficulty: "vs AC" } } : rest;
  const result = rest.attack ? { ...res, dc: undefined } : res;
  // SRD citations are public (they're what the table can look up); model attempts / repairs stay DM-only.
  const cites = [...new Set(r.meta?.sources ?? [])].slice(0, 4);
  return { id: r.id, characterId: r.characterId, characterName: r.characterName, userId: r.userId, action: r.action, status: r.status, createdAt: r.createdAt, line: rulingLine(r.ruling), ruling, result: r.result ? result : null, cites };
}
/** The DM sees the real AC on an attack card. */
const dmView = (r: StoredRuling) => ({ ...publicRuling(r), ruling: (({ effects: _e, source: _s, ...x }) => x)(r.ruling), result: r.result ? (({ applied: _a, ...x }) => x)(r.result) : null });
export type PublicRuling = ReturnType<typeof publicRuling>;

/** The DM's copy: everything (world effects per branch, model attempts / repairs, SRD passages used). */
export function dmRuling(r: StoredRuling) {
  return { ...dmView(r), dm: { effects: r.ruling.effects, source: r.ruling.source, meta: r.meta, applied: r.result?.applied ?? [] } };
}

/** Event payload: public half + `dm` (stripped for players by eventForViewer). */
export const rulingEventPayload = (r: StoredRuling) => dmRuling(r);

export function recentRulings(db: Db, sessionId: string, limit = 12): StoredRuling[] {
  ensure(db);
  return (db.$client.prepare(`SELECT data_json FROM rulings WHERE session_id = ? ORDER BY created_at DESC LIMIT ?`).all(sessionId, limit) as { data_json: string }[]).map((r) => JSON.parse(r.data_json));
}

// ───────────────────────────── SRD grounding ─────────────────────────────

/** Core D20-test guidance (both editions' chunk ids) + topical passages by keyword. */
const CORE = [/^d20-tests-ability-checks$/, /^ability-checks-difficulty-class$/, /^rules-definitions-ability-check$/, /^skill-proficiencies-determining-skills$/, /^ability-checks-\d+$/, /^ability-checks-typical-difficulty-classes/, /^ability-checks-skills-variant/];
const TOPICAL: { re: RegExp; ids: RegExp[] }[] = [
  { re: /\b(climb\w*|scal(?:e|ing)|roof|wall|tree|ledge)\b/i, ids: [/^rules-definitions-climbing$/, /climbing-swimming-and-crawling/] },
  { re: /\b(fall\w*|jump\w*|leap\w*|drop|roof|chandelier|swing\w*)\b/i, ids: [/^rules-definitions-falling-hazard$/, /^the-environment-falling/, /^rules-definitions-long-jump$/, /^rules-definitions-high-jump$/, /special-types-of-movement-jumping/] },
  { re: /\b(break\w*|smash\w*|kick\w*|forc(?:e|ing)|door|chest|lock)\b/i, ids: [/^rules-definitions-breaking-objects$/, /^objects-statistics-for-objects-object-(armor-class|hit-points)/] },
  { re: /\b(fire|burn\w*|ignit\w*|flame\w*|torch)\b/i, ids: [/^rules-definitions-burning-hazard$/] },
  { re: /\b(sneak\w*|hid(?:e|ing)|stealth|creep\w*)\b/i, ids: [/^exploration-hiding$/, /^rules-definitions-hide-action$/, /dexterity-hiding/] },
  { re: /\b(bribe\w*|persuad\w*|convinc\w*|lie|bluff\w*|intimidat\w*|threaten\w*|charm\w*|pie|offer\w*)\b/i, ids: [/^rules-definitions-influence-action$/, /^social-interaction-ability-checks$/] },
  { re: /\b(throw\w*|hurl\w*|toss\w*|improvis\w*|chair|bottle)\b/i, ids: [/^rules-definitions-improvised-weapons$/, /^rules-definitions-grappling$/] },
  { re: /\b(search\w*|look\w*|examin\w*|investigat\w*|notice|listen\w*|spot\w*|distract\w*|lure\w*|attract\w*|noise|smell|stink)\b/i, ids: [/^rules-definitions-search-action$/, /^rules-definitions-passive-perception$/, /passive-checks/] },
  { re: /\b(help\w*|together|assist\w*)\b/i, ids: [/^rules-definitions-help-action$/, /actions-in-combat-help/] },
  { re: /\b(swim\w*|water|river|lake)\b/i, ids: [/^rules-definitions-swimming$/] },
  { re: /\b(push\w*|shov\w*|lift\w*|drag\w*|carry\w*)\b/i, ids: [/^interacting-with-objects-carrying-objects$/, /lifting-and-carrying/] },
];

export function refereeSources(registry: CatalogRegistry, catalogId: string, action: string, max = 7): RuleChunk[] {
  let chunks: RuleChunk[] = [];
  try {
    chunks = registry.rules(catalogId).chunks;
  } catch {
    return [];
  }
  const pick = (res: RegExp[]) => res.flatMap((re) => chunks.filter((c) => re.test(c.id)));
  const out: RuleChunk[] = [];
  const add = (c: RuleChunk) => out.length < max && !out.some((x) => x.id === c.id) && out.push(c);
  pick(CORE).slice(0, 3).forEach(add);
  for (const t of TOPICAL) if (t.re.test(action)) pick(t.ids).slice(0, 2).forEach(add);
  return out;
}
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, "")}…` : s);
export const srdBlock = (chunks: RuleChunk[]) => chunks.map((c) => `[${c.cite}]\n${clip(c.text.replace(/\s+/g, " "), 900)}`).join("\n\n");

// ───────────────────────────── adjudication ─────────────────────────────

export type AdjudicateInput = {
  action: string;
  catalogId: string;
  character?: { id: string; name: string; sheet: any; catalogId?: string } | null;
  actorSummary?: string;
  scene?: string;
  map?: string;
  inCombat?: boolean;
  watcherPassive?: number | null;
  /** Session-zero guidance (tone, Rule of cool, content limits, X card). */
  table?: string;
  /** Exact SRD text of spells the action uses (creative spells: rule within the text). */
  spells?: string;
  /** Campaign bible — canon the ruling must not contradict (human_bible / human_copilot). */
  bible?: string;
};

function contextFor(registry: CatalogRegistry, input: AdjudicateInput): RulingContext {
  let spellDc: number | null = null;
  if (input.character) {
    try {
      spellDc = spellbookContext(registry, { catalogId: input.character.catalogId ?? input.character.sheet?.catalogId ?? input.catalogId, sheet: input.character.sheet }).profile.saveDC ?? null;
    } catch {
      spellDc = null;
    }
  }
  return { inCombat: Boolean(input.inCombat), actorName: input.character?.name, abilities: input.character?.sheet?.abilities, watcherPassive: input.watcherPassive ?? null, spellDc };
}

const hasEffects = (r: Ruling) => Object.values(r.effects).some((l) => l.length > 0);

/**
 * Rule on one freeform action. Never throws and never refuses: the worst case is a keyword ruling.
 */
export async function adjudicate(
  deps: { ollama?: OllamaClient | null; registry: CatalogRegistry },
  input: AdjudicateInput,
): Promise<{ ruling: Ruling; meta: StoredRuling["meta"] }> {
  const ctx = contextFor(deps.registry, input);
  const sources = refereeSources(deps.registry, input.catalogId, input.action);
  const meta: StoredRuling["meta"] = { attempts: 0, errors: [], fixes: [], sources: sources.map((s) => s.cite) };
  const fb = fallbackRuling(input.action, ctx);
  if (!deps.ollama) return { ruling: fb, meta: { ...meta, effectsFrom: "fallback" } };
  const messages: ChatMessage[] = [
    { role: "system", content: refereePrompt({ srd: srdBlock(sources), scene: input.scene, actor: input.actorSummary, map: input.map, inCombat: input.inCombat, table: input.table, spells: input.spells, bible: input.bible }) },
    { role: "user", content: `${input.character?.name ?? "The character"} attempts: "${input.action}"\nRule on it. JSON only.` },
  ];
  const ask = async () => {
    meta.attempts++;
    const res = await deps.ollama!.chatCompletion({ messages, responseFormat: { type: "json_schema", json_schema: { name: "ruling", schema: RULING_JSON_SCHEMA } }, temperature: 0.2 });
    const msg = res.choices[0]?.message;
    // Some local models answer through a tool call even when asked for JSON.
    return (msg?.content && msg.content.trim()) || msg?.tool_calls?.[0]?.function?.arguments || "";
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    let reply = "";
    try {
      reply = await ask();
    } catch (e: any) {
      meta.errors.push(`model error: ${String(e?.message ?? e).slice(0, 120)}`);
      break;
    }
    const v = validateRuling(reply, ctx);
    meta.fixes.push(...v.fixes);
    if (v.ruling) {
      const ruling: Ruling = { ...v.ruling, source: attempt ? "repaired" : "model" };
      // Sneaking past watchers is Stealth against their passive Perception (SRD): the server knows it.
      if (ruling.check?.skill === "Stealth" && ctx.watcherPassive && ruling.check.dc !== ctx.watcherPassive && !/\bhide\b|\bhiding\b/i.test(input.action)) {
        const dc = Math.max(5, Math.min(30, ctx.watcherPassive));
        ruling.check = { ...ruling.check, dc, difficulty: dcLabel(dc) };
        meta.fixes.push(`Stealth DC set to the watchers' passive Perception (${dc})`);
      }
      // A small model often rules well but forgets the world: borrow the keyword effects then.
      if (!hasEffects(ruling) && hasEffects(fb)) {
        ruling.effects = fb.effects;
        meta.effectsFrom = "fallback";
      } else meta.effectsFrom = "model";
      return { ruling, meta };
    }
    meta.errors.push(...v.errors);
    messages.push({ role: "assistant", content: reply.slice(0, 2000) || "(empty)" });
    messages.push({ role: "user", content: `That ruling can't be used:\n- ${v.errors.join("\n- ")}\nReply with the corrected JSON object only.` });
  }
  return { ruling: fb, meta: { ...meta, effectsFrom: "fallback" } };
}

export { classifyFreeform };

// ───────────────────────────── rolling ─────────────────────────────

/** Rules edition for condition effects (2014 exhaustion = disadvantage; 2024 = −2 per level). */
export const editionOf = (catalogId?: string | null): "2014" | "2024" => (/srd51\b|srd51\.|5e-2014|2014/.test(String(catalogId ?? "")) ? "2014" : "2024");

/**
 * The full sheet-backed roll for the ruling's check (Phase 3.1): ability + proficiency/expertise,
 * exhaustion, and Advantage/Disadvantage from the DM's call combined with the character's conditions.
 * Computed server-side from the sheet — never from the client.
 */
export function rulingMath(registry: CatalogRegistry, ch: { sheet: any; catalogId?: string }, r: Ruling, modeOverride?: Ruling["mode"]): RollMath {
  const c = r.check!;
  const s = ch.sheet ?? {};
  const mode = modeOverride ?? r.mode;
  if (r.attack) {
    const a = r.attack;
    const abMod = Math.floor(((Number(s.abilities?.[a.ability]) || 10) - 10) / 2);
    const parts = [{ label: a.ability.toUpperCase(), value: abMod }];
    if (a.attackBonus - abMod) parts.push({ label: a.proficient ? "Proficiency" : "Bonus", value: a.attackBonus - abMod });
    const fx = conditionRollEffects(s, "attack", null, { edition: editionOf(ch.catalogId ?? s.catalogId) });
    if (fx.exhaustionPenalty) parts.push({ label: "Exhaustion", value: fx.exhaustionPenalty });
    const modeReasons: string[] = [];
    if (mode !== "normal") modeReasons.push(`${mode === "advantage" ? "Advantage" : "Disadvantage"}: ${r.modeReason || "the DM's call"}`);
    modeReasons.push(...fx.adv, ...fx.dis);
    const m = combineModes(mode, fx.adv.length, fx.dis.length);
    if (m === "normal" && (fx.adv.length || fx.dis.length || mode !== "normal")) modeReasons.push("Advantage and Disadvantage cancel out");
    return { bonus: parts.reduce((n, p) => n + p.value, 0), parts, mode: m, modeReasons, autoFail: null, proficient: a.proficient, expertise: false };
  }
  let classSaves: string[] = [];
  if (c.type === "save") {
    try {
      classSaves = (registry.get(ch.catalogId ?? s.catalogId).index.get(`class:${s.classSlug}`) as any)?.data?.savingThrows ?? [];
    } catch {
      /* no catalog */
    }
  }
  return rollMathFor(s, c, { classSaves, mode, modeReason: modeOverride && modeOverride !== r.mode ? "the DM's call" : r.modeReason, edition: editionOf(ch.catalogId ?? s.catalogId) });
}

/** Server-side modifier for the ruling's check from the character sheet (never from the client). */
export function checkModifier(registry: CatalogRegistry, ch: { sheet: any; catalogId?: string }, r: Ruling): number {
  return rulingMath(registry, ch, r).bonus;
}

export type EffectApplier = (effects: WorldEffect[], ctx: { campaignId: string; sessionId: string; characterId: string | null; userId: string; ruling: StoredRuling }) => Promise<string[]> | string[];

/** Roll the check (or apply a feasible ruling) and the branch's world effects. */

/** Sheet + combat + token conditions, including Help marks on the actor or the target. */
export function helpContextForRuling(db: Db, r: { campaignId: string; sessionId: string; ruling: Ruling; characterId?: string | null }, ch: { id: string; sheet: any }) {
  const live = combatForSession(r.sessionId);
  const map = getActiveMap(db, r.campaignId);
  const actorTok = map?.tokens.find((x) => x.characterId === ch.id || x.combatantId === ch.id);
  const actorCombatant = live?.combatants.find((x) => x.id === ch.id);
  const actorConditions = unionConditions((ch.sheet as any)?.conditions, actorCombatant?.conditions, actorTok?.conditions);
  const targetId = r.ruling.attack?.targetId ?? null;
  const targetCombatant = targetId ? live?.combatants.find((x) => x.id === targetId) : undefined;
  const targetTok = targetId ? map?.tokens.find((x) => x.combatantId === targetId || x.characterId === targetId || x.id === targetId) : undefined;
  const targetSheet = targetId ? (() => { try { return getCharacter(db, targetId)?.sheet; } catch { return null; } })() : null;
  const targetConditions = unionConditions((targetSheet as any)?.conditions, targetCombatant?.conditions, targetTok?.conditions);
  const kind = r.ruling.attack ? "attack" as const : r.ruling.check?.type === "save" ? "save" as const : "check" as const;
  return { kind, actorConditions, targetConditions, targetId };
}

export function rulingMathWithHelp(registry: CatalogRegistry, ch: { sheet: any; catalogId?: string }, ruling: Ruling, ctx: { kind: "attack" | "check" | "save"; actorConditions: string[]; targetConditions: string[] }, modeOverride?: Ruling["mode"]): RollMath {
  const chForMath = { ...ch, sheet: { ...(ch.sheet as any), conditions: ctx.actorConditions } };
  let math = rulingMath(registry, chForMath as any, ruling, modeOverride);
  if ((ch.sheet as any)?.coolAdvantage) {
    const helped = combineModes(math.mode, 1, 0);
    math = { ...math, mode: helped, modeReasons: [...math.modeReasons, "Advantage: Rule of cool"] };
  }
  // Target "distracted" is not on the actor's sheet; add it (and skip duplicates already added from the sheet).
  const help = helpMarkEffects({ kind: ctx.kind, actorConditions: [], targetConditions: ctx.targetConditions });
  if (help.adv.length) {
    const helpedMode = combineModes(math.mode, help.adv.length, 0);
    const modeReasons = [...math.modeReasons, ...help.adv];
    if (helpedMode === "normal" && (help.adv.length || math.mode !== "normal") && !modeReasons.includes("Advantage and Disadvantage cancel out")) {
      modeReasons.push("Advantage and Disadvantage cancel out");
    }
    math = { ...math, mode: helpedMode, modeReasons };
  }
  return math;
}

export async function resolveStoredRuling(
  db: Db,
  registry: CatalogRegistry,
  r: StoredRuling,
  opts: { userId: string; apply: EffectApplier; rng?: () => number; mode?: "normal" | "advantage" | "disadvantage" },
): Promise<{ ruling: StoredRuling; roll?: any; event?: any }> {
  if (r.status !== "pending") throw new Error(`This ruling is already ${r.status}`);
  const ch = r.characterId ? getCharacter(db, r.characterId) : null;
  if (r.ruling.verdict !== "check" || !r.ruling.check) {
    const applied = await opts.apply(effectsFor(r.ruling, "auto"), { campaignId: r.campaignId, sessionId: r.sessionId, characterId: r.characterId, userId: opts.userId, ruling: r });
    const done: StoredRuling = { ...r, status: "applied", result: { outcome: "auto", text: r.ruling.verdict === "impossible" ? r.ruling.reason : r.ruling.onSuccess, applied } };
    saveRuling(db, done);
    appendEvent(db, r.sessionId, "ruling_resolved", { rulingId: r.id, userId: r.userId, characterId: r.characterId, characterName: r.characterName, verdict: r.ruling.verdict, outcome: "auto", text: done.result!.text, dm: { applied } });
    return { ruling: done };
  }
  if (!ch) throw new Error("The acting character is gone");
  const c = r.ruling.check;
  const helpCtx = helpContextForRuling(db, r, ch);
  const { kind, actorConditions, targetConditions, targetId } = helpCtx;
  const math = rulingMathWithHelp(registry, ch as any, r.ruling, helpCtx, opts.mode);
  if ((ch.sheet as any)?.coolAdvantage) saveSheet(db, ch.id, { ...ch.sheet, coolAdvantage: false });
  const mod = math.bonus;
  const mode = math.mode;
  const roll = rollD20(mod, mode, opts.rng);
  // Conditions like Paralyzed make some saves fail automatically (the dice still roll for the table).
  const atk = r.ruling.attack;
  const outcome: Outcome = atk
    ? roll.nat20 || (!roll.nat1 && roll.total >= c.dc)
      ? "success"
      : "failure"
    : math.autoFail
      ? roll.total <= c.dc - 5
        ? "fail_by_5"
        : "failure"
      : outcomeOf(c.dc, roll.total);
  const crit = Boolean(atk && roll.nat20);
  if (crit) r = { ...r, ruling: { ...r.ruling, effects: { ...r.ruling.effects, success: r.ruling.effects.success.map((e) => (e.type === "damage" ? { ...e, dice: critDamage(e.dice) } : e)) } } };
  const label = atk ? `${atk.weapon} attack vs ${atk.targetName}` : `${checkLabel(c)} (DC ${c.dc})`;
  const modeTxt = mode !== "normal" ? ` with ${mode === "advantage" ? "Advantage" : "Disadvantage"}` : "";
  const diceTxt = roll.dice.length > 1 ? ` [${roll.dice.join(", ")}]` : "";
  const verdictTxt = atk ? (crit ? "critical hit!" : outcome === "success" ? "hit" : "miss") : outcome === "success" ? "success" : outcome === "fail_by_5" ? "failure by 5 or more" : "failure";
  const text = `${r.characterName} rolls ${label}${modeTxt}: ${roll.total}${diceTxt} — ${verdictTxt}${math.autoFail ? ` (${math.autoFail})` : ""}`;
  const result = { expr: `1d20${mod ? fmtMod(mod) : ""}`, rolls: roll.dice, dice: roll.dice, kept: roll.kept, modifier: mod, total: roll.total, mode, nat20: roll.nat20, nat1: roll.nat1 };
  // The normal roll event: every screen's 3D dice tray plays it.
  const event = appendEvent(db, r.sessionId, "roll", { userId: opts.userId, characterId: ch.id, characterName: r.characterName, kind: atk ? "weapon_attack" : c.type === "save" ? "save" : c.type === "skill" ? "skill" : "check", label, text, rulingId: r.id, dc: atk ? undefined : c.dc, outcome, ...(atk ? { attack: { targetId: atk.targetId ?? null, targetName: atk.targetName, hit: outcome === "success", crit }, dm: { dc: c.dc } } : {}), math: { parts: math.parts, modeReasons: math.modeReasons, autoFail: math.autoFail ?? null }, ...result });
  clearHelpMarks(db, r.campaignId, r.sessionId, helpMarksConsumed({ kind, actorId: ch.id, targetId, actorConditions, targetConditions }));
  const applied = await opts.apply(effectsFor(r.ruling, outcome), { campaignId: r.campaignId, sessionId: r.sessionId, characterId: r.characterId, userId: opts.userId, ruling: r });
  const done: StoredRuling = { ...r, status: "resolved", result: { outcome, total: roll.total, dice: roll.dice, kept: roll.kept, modifier: mod, dc: c.dc, text: outcomeText(r.ruling, outcome), applied } };
  saveRuling(db, done);
  appendEvent(db, r.sessionId, "ruling_resolved", { rulingId: r.id, userId: r.userId, characterId: r.characterId, characterName: r.characterName, verdict: "check", outcome, total: roll.total, dc: atk ? undefined : c.dc, ...(atk ? { hit: outcome === "success", crit, targetName: atk.targetName } : {}), text: done.result!.text, dm: { applied, dc: c.dc } });
  return { ruling: done, roll: result, event };
}

export function newStoredRuling(input: { campaignId: string; sessionId: string; userId: string; character: { id: string; name: string } | null; action: string; ruling: Ruling; meta: StoredRuling["meta"] }): StoredRuling {
  return {
    id: randomUUID(),
    campaignId: input.campaignId,
    sessionId: input.sessionId,
    userId: input.userId,
    characterId: input.character?.id ?? null,
    characterName: input.character?.name ?? "Someone",
    action: input.action.slice(0, 500),
    ruling: input.ruling,
    status: "pending",
    result: null,
    meta: input.meta,
    createdAt: new Date().toISOString(),
  };
}

/** What the AI DM is told after the ruling (so its narration matches the mechanics). */
export function rulingCue(r: StoredRuling, phase: "posted" | "resolved"): string {
  const ru = r.ruling;
  if (phase === "posted") {
    if (ru.verdict === "impossible") return `(Table app ruling: "${ru.summary}" can't work as described — ${ru.reason}. Narrate the attempt and why it fails in-world, without lecturing, and suggest what might work instead.)`;
    if (ru.verdict === "feasible") {
      const applied = r.result?.applied?.length ? ` World changes already applied: ${r.result.applied.join("; ")}.` : "";
      return `(Table app ruling: feasible, no roll — ${ru.summary}. ${ru.onSuccess}${applied} Narrate it happening and how the world reacts; don't ask for a roll. Lines marked secret are for you only: never reveal them, narrate only what the characters can perceive.)`;
    }
    return `(Table app ruling: ${rulingLine(ru)}. A ruling card is on ${r.characterName}'s screen with a Roll button. In one or two sentences, set up the attempt and the stakes, then stop. Do NOT roll, do NOT narrate the outcome, do NOT call roll_dice for it.)`;
  }
  const res = r.result!;
  const applied = res.applied.length ? ` World changes applied: ${res.applied.join("; ")}.` : "";
  if (ru.attack) {
    const hit = res.outcome === "success";
    const crit = hit && res.dice?.includes(20) && res.kept === 20;
    return `[Table cue, not a player] ${r.characterName}'s ${ru.attack.weapon} attack against ${ru.attack.targetName}: ${res.total} — ${crit ? "CRITICAL HIT" : hit ? "HIT" : "MISS"}. ${hit ? `The engine already rolled and applied the damage.${applied}` : "No damage."} Narrate the blow (or the miss) vividly in 1–3 sentences from the world's side — never decide what ${r.characterName} does next — then hand the turn back. Don't roll again and don't call apply_damage for this attack.`;
  }
  return `[Table cue, not a player] ${r.characterName} rolled ${ru.check ? checkLabel(ru.check) : "the check"}: ${res.total} vs DC ${res.dc} — ${res.outcome === "success" ? "SUCCESS" : res.outcome === "fail_by_5" ? "FAILURE BY 5 OR MORE" : "FAILURE"}. What happens: ${res.text}.${applied} Narrate it vividly in 2–4 sentences (it already happened — don't roll again), then ask ${r.characterName} what they do. Lines marked secret are for you only: never reveal them; narrate only what the characters can perceive.`;
}

// ───────────────────────────── DM-requested rolls (Phase 3.1) ─────────────────────────────

export type CheckRequest = {
  campaignId: string;
  sessionId: string;
  character: { id: string; name: string; ownerUserId: string | null };
  /** check/save: what to roll; attack: weapon + target (the AC comes from the tracker). */
  check?: Pick<RulingCheck, "type" | "ability" | "skill"> | null;
  dc?: number | null;
  attack?: RulingAttack & { ac: number } | null;
  mode?: Ruling["mode"];
  modeReason?: string | null;
  reason?: string | null;
  onSuccess?: string | null;
  onFailure?: string | null;
  inCombat?: boolean;
  by: "ai" | "dm";
  /** Who taps Roll (the PC's owner; falls back to the DM's user id for ownerless NPC allies). */
  userId: string;
  meta?: Partial<StoredRuling["meta"]>;
};

/**
 * The DM (AI or human) asks a player for a roll: a pending ruling card on that player's phone with
 * the sheet-backed math. The player taps Roll (or the DM rolls for them); the engine adjudicates.
 * Replaces any unrolled card the same player still has.
 */
export function createCheckRequest(db: Db, req: CheckRequest): StoredRuling {
  for (const old of pendingRulings(db, req.sessionId).filter((x) => x.userId === req.userId)) {
    saveRuling(db, { ...old, status: "cancelled" });
    appendEvent(db, req.sessionId, "ruling_cancelled", { rulingId: old.id, userId: req.userId, reason: "replaced" });
  }
  const atk = req.attack ?? null;
  const dc = atk ? Math.max(1, Math.round(atk.ac)) : Math.max(5, Math.min(30, Math.round(Number(req.dc) || 12)));
  const check: RulingCheck = atk
    ? { type: "ability", ability: atk.ability, dc, difficulty: "vs AC" }
    : { type: req.check!.type, ability: req.check!.ability, ...(req.check!.skill ? { skill: req.check!.skill } : {}), dc, difficulty: dcLabelOf(dc) };
  const what = atk ? `attack ${atk.targetName} with ${atk.weapon}` : String(req.reason ?? "").trim() || checkLabel(check);
  const summary = what.replace(/^to\s+/i, "").slice(0, 160);
  const doing = String(req.reason ?? "").trim().replace(/^to\s+/i, "").replace(/^\w/, (x) => x.toLowerCase());
  const okLine = doing ? `${req.character.name} manages to ${doing}.` : `${req.character.name} succeeds.`;
  const failLine = doing ? `${req.character.name} fails to ${doing}.` : `${req.character.name} fails.`;
  const ruling: Ruling = {
    verdict: "check",
    summary,
    reason: req.by === "ai" ? "The DM calls for a roll." : "The DM asks for a roll.",
    check,
    mode: req.mode ?? "normal",
    ...(req.mode && req.mode !== "normal" ? { modeReason: String(req.modeReason || "the DM's call").slice(0, 120) } : {}),
    time: { cost: atk ? "action" : "free" },
    onSuccess: String(req.onSuccess || (atk ? `The attack hits ${atk.targetName}.` : okLine)).slice(0, 400),
    onFailure: String(req.onFailure || (atk ? `The attack misses ${atk.targetName}.` : failLine)).slice(0, 400),
    onFailBy5: String(req.onFailure || (atk ? `The attack misses ${atk.targetName}.` : failLine)).slice(0, 400),
    effects: {
      always: [],
      success: atk ? [{ type: "damage", target: { token: atk.targetName }, dice: atk.damage, damageType: atk.damageType || "bludgeoning" }] : [],
      failure: [],
      failBy5: [],
    },
    source: "model",
    requestedBy: req.by,
    ...(atk ? { attack: { weapon: atk.weapon, weaponSlug: atk.weaponSlug ?? null, targetId: atk.targetId ?? null, targetName: atk.targetName, damage: atk.damage, damageType: atk.damageType ?? null, ability: atk.ability, proficient: atk.proficient, attackBonus: atk.attackBonus } } : {}),
  };
  const r = saveRuling(
    db,
    newStoredRuling({
      campaignId: req.campaignId,
      sessionId: req.sessionId,
      userId: req.userId,
      character: { id: req.character.id, name: req.character.name },
      action: atk ? `${req.character.name} attacks ${atk.targetName}` : `${req.character.name}: ${summary}`,
      ruling,
      meta: { attempts: 0, errors: [], fixes: [`Requested by the ${req.by === "ai" ? "AI DM" : "DM"}`], sources: [], ...(req.meta ?? {}) },
    }),
  );
  appendEvent(db, req.sessionId, "ruling", rulingEventPayload(r));
  return r;
}
