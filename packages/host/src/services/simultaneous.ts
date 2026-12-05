/**
 * Simultaneous planning combat: collect intents in parallel, soft timer, resolve montage.
 * Server-authoritative; privacy via simultaneousForViewer.
 */
import { randomUUID } from "node:crypto";
import {
  SIM_DEFAULT_TIMER_SEC,
  SIM_MAX_PCS,
  applyComboToHazards,
  canSpend,
  combatProfile,
  findPath,
  gridDistanceFt,
  hasLineOfSight3d,
  findCombos,
  intentColor,
  mindFor,
  overPcCap,
  planTurn,
  rollDice,
  simultaneousForViewer,
  spendEconomy,
  stepToward,
  tagsForEffect,
  weaponAttack,
  worldFromMap,
  attackFx,
  templateCells,
  tokenFightSide,
  adjustedDamage,
  concentrationSaveDc,
  coverBetween,
  coverAcBonus,
  rollD20,
  spellBeamCount,
  spellResolution,
  spellTargetError,
  assignVolley,
  meleeAutoCrit,
  rangedThreatened,
  movementProvokes,
  grappleContest,
  grappleEscape,
  grappleMoveFt,
  grappleStillHolds,
  spellCastAllowed,
  slotsRemaining,
  smiteDice,
  touchOfDeathDamage,
  lowestSlotLevel,
  spendSpellSlot,
  tollDamageDice,
  reaperAllows,
  turnUndeadOutcome,
  syncClassResources,
  spendChannelUse,
  exhaustionSpeed,
  isUndeadOrFiend,
  perceives,
  attunedAcBonus,
  auraWardingFt,
  classLevelOf,
  divineStrikeDice,
  ignoresNecroticResistance,
  undyingSentinel,
  elderSaveDisadvantage,
  protectiveSpiritHeal,
  redemptionBacklash,
  relentlessMoveFt,
  spellArea,
  summonProfile,
  tokensInTemplate,
  nearestFreeCell,
  grantTempHp,
  applyCondition,
  removeCondition,
  setReadied,
  pushRider,
  clearConcentrationRiders,
  tickRiders,
  deathSaveDamage,
  deathSaveRoll,
  freshDeathSaves,
  type DamageStrike,
  type SpellResolution,
  footprint,
  barkFor,
  helpMarksConsumed,
  type CombatFx,
  type BattleMap,
  type MapToken,
  type CombatIntent,
  type IntentAoe,
  type IntentKind,
  type IntentPoint,
  type Plan,
  type ResolveBeat,
  type SimPhase,
  type SimReaction,
  type SimultaneousState,
  type SimViewer,
} from "@tableforge/shared";
import { combatSetHp, getCombat, mutateCombat, combatOf, combatNextTurn, batchCombat, combatAddCombatant } from "./combat.js";
import { clearHelpMarks } from "./shove-help.js";
import { addTokens, getActiveMap, saveMap } from "./battlemap.js";
import { characterTakeItem, getCharacter, saveSheet, updateCharacterHp } from "./characters.js";
import { castFromSpellbook, endConcentration, spellbookContext } from "./spellbook.js";
import { appendEvent } from "./event-log.js";
import { armCounterspell, takeCounterspell } from "./counterspell.js";
import { noteAggression } from "./hostility.js";
import { getTableSettings } from "./table-settings.js";
import { publish } from "./realtime.js";
import { monsterData, type WorldCtx } from "./world.js";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { entityBySlug } from "../routes/battlemap.js";
import { recordBlow } from "./house-combat.js";

const plans = new Map<string, SimultaneousState>(); // by combatId
const divineStrikeRound = new Map<string, number>();

function divineStrikeUsed(combatId: string, id: string): boolean {
  const round = getCombat(combatId)?.round ?? 0;
  return divineStrikeRound.get(`${combatId}:${id}`) === round;
}

function markDivineStrike(combatId: string, id: string) {
  divineStrikeRound.set(`${combatId}:${id}`, getCombat(combatId)?.round ?? 0);
}

/** The sim driver (services/sim-driver.ts) listens for phase changes to auto-resolve and narrate. */
let phaseListener: ((st: SimultaneousState) => void) | null = null;
export function onSimPhase(fn: ((st: SimultaneousState) => void) | null) {
  phaseListener = fn;
}
type ReactionsCtx = { db?: any; campaignId?: string; hasShield?: (combatantId: string) => boolean };
let defaultReactionsCtx: ((campaignId: string) => ReactionsCtx) | null = null;
export function setDefaultReactionsCtx(fn: ((campaignId: string) => ReactionsCtx) | null) {
  defaultReactionsCtx = fn;
}
function notifyPhase(st: SimultaneousState) {
  try {
    phaseListener?.(st);
  } catch (e: any) {
    console.warn("[sim] phase listener:", e?.message ?? e);
  }
}
const timers = new Map<string, ReturnType<typeof setInterval>>();

function now() {
  return new Date().toISOString();
}

function announce(campaignId: string, state: SimultaneousState) {
  publish(campaignId, { type: "simultaneous", state });
}

function clearTimer(combatId: string) {
  const t = timers.get(combatId);
  if (t) clearInterval(t);
  timers.delete(combatId);
}

/** Every PC still on their feet has a locked plan (downed PCs can't act; a PC with no plan holds the round). */
function allPcsReady(st: SimultaneousState): boolean {
  const pcs = st.intents.filter((i) => i.isPc);
  const standing = (getCombat(st.combatId)?.combatants ?? []).filter((c) => c.isPc && c.hp > 0);
  if (standing.length) return standing.every((c) => pcs.some((i) => i.combatantId === c.id && i.locked));
  return pcs.length > 0 && pcs.every((i) => i.locked);
}

function tick(combatId: string, campaignId: string) {
  const st = plans.get(combatId);
  if (!st || st.phase !== "planning") {
    clearTimer(combatId);
    return;
  }
  // (+15s used to freeze the clock for good — Phase 3 smoke fix: it just adds time now.)
  if (st.timerSec <= 0) {
    st.intents = st.intents.map((i) => ({ ...i, locked: true }));
    clearTimer(combatId);
    forcePhase(combatId, "reactions");
    return;
  }
  if (allPcsReady(st)) {
    clearTimer(combatId);
    forcePhase(combatId, "reactions");
    return;
  }
  st.timerSec -= 1;
  st.updatedAt = now();
  plans.set(combatId, st);
  if (st.timerSec % 5 === 0 || st.timerSec <= 5) announce(campaignId, st);
}

export function getSimPlan(combatId: string): SimultaneousState | null {
  return plans.get(combatId) ?? null;
}

export function getSimForViewer(combatId: string, viewer: SimViewer, vagueStealth = true): SimultaneousState | null {
  const st = plans.get(combatId);
  if (!st) return null;
  return simultaneousForViewer(st, viewer, { vagueStealth });
}

export type BeginPlanInput = {
  combatId: string;
  campaignId: string;
  sessionId: string;
  round: number;
  timerSec?: number;
};

export function beginPlanning(input: BeginPlanInput): SimultaneousState {
  const combat = getCombat(input.combatId);
  if (!combat || combat.status !== "active") throw new Error("No active combat");
  if (overPcCap(combat.combatants)) {
    throw new Error(`Simultaneous mode supports at most ${SIM_MAX_PCS} player characters (this fight has ${combat.combatants.filter((c) => c.isPc).length})`);
  }
  clearTimer(input.combatId);
  const timerMax = Math.max(10, Math.min(120, input.timerSec ?? SIM_DEFAULT_TIMER_SEC));
  const state: SimultaneousState = {
    combatId: input.combatId,
    campaignId: input.campaignId,
    sessionId: input.sessionId,
    phase: "planning",
    timerSec: timerMax,
    timerMax,
    intents: [],
    reactions: [],
    beats: [],
    playback: { speed: 1, beatIndex: 0, skippable: true },
    round: input.round ?? combat.round,
    extended: false,
    updatedAt: now(),
  };
  // Ensure combat mode flag
  mutateCombat(input.combatId, (s) => ({ ...s, combatMode: "simultaneous" }));
  plans.set(input.combatId, state);
  timers.set(
    input.combatId,
    setInterval(() => tick(input.combatId, input.campaignId), 1000),
  );
  announce(input.campaignId, state);
  return state;
}

export type UpsertIntentInput = {
  combatantId: string;
  name: string;
  isPc: boolean;
  kind: IntentKind;
  label: string;
  path?: IntentPoint[];
  targetId?: string | null;
  targetName?: string | null;
  spellSlug?: string | null;
  itemName?: string | null;
  aoe?: IntentAoe | null;
  stealth?: boolean;
  userId?: string | null;
  locked?: boolean;
  /** A shove or other forced move. It does not provoke. */
  forced?: boolean;
  /** DM editing an auto-locked monster plan. Players still have to unlock. */
  dmOverride?: boolean;
};

export function upsertIntent(combatId: string, input: UpsertIntentInput): SimultaneousState {
  const st = plans.get(combatId);
  if (!st) throw new Error("No planning window");
  if (st.phase !== "planning") throw new Error("Not in planning phase");
  const existing = st.intents.find((i) => i.combatantId === input.combatantId);
  // Locked intents can only change when explicitly unlocking (locked: false) via ready endpoint preferred.
  // Auto-filled monster plans lock themselves. The DM can still replace them.
  if (existing?.locked && input.locked !== false && !input.dmOverride) {
    throw new Error("Intent locked — unlock first");
  }
  const next: CombatIntent = {
    id: existing?.id ?? randomUUID(),
    combatantId: input.combatantId,
    name: input.name,
    isPc: input.isPc,
    kind: input.kind,
    label: String(input.label ?? input.kind).slice(0, 80),
    path: Array.isArray(input.path) ? input.path.slice(0, 64) : existing?.path ?? [],
    targetId: input.targetId ?? null,
    targetName: input.targetName ?? null,
    spellSlug: input.spellSlug ?? null,
    itemName: input.itemName ?? null,
    aoe: input.aoe ?? null,
    stealth: Boolean(input.stealth ?? (input.kind === "hide")),
    locked: Boolean(input.locked ?? existing?.locked ?? false),
    color: existing?.color ?? intentColor(input.combatantId),
    updatedAt: now(),
    userId: input.userId ?? existing?.userId ?? null,
    forced: Boolean(input.forced),
  };
  st.intents = [...st.intents.filter((i) => i.combatantId !== input.combatantId), next];
  st.updatedAt = now();
  plans.set(combatId, st);
  announce(st.campaignId, st);
  return st;
}

export function setIntentLocked(combatId: string, combatantId: string, locked: boolean): SimultaneousState {
  const st = plans.get(combatId);
  if (!st) throw new Error("No planning window");
  if (st.phase !== "planning") throw new Error("Not in planning phase");
  const i = st.intents.find((x) => x.combatantId === combatantId);
  if (!i) throw new Error("No intent for combatant");
  i.locked = locked;
  i.updatedAt = now();
  st.updatedAt = now();
  plans.set(combatId, st);
  announce(st.campaignId, st);
  // Early resolve once every standing PC has locked a plan (not just the ones who planned so far).
  if (locked && allPcsReady(st)) {
    return forcePhase(combatId, "reactions");
  }
  return st;
}

export function extendTimer(combatId: string, extraSec: number): SimultaneousState {
  const st = plans.get(combatId);
  if (!st) throw new Error("No planning window");
  st.timerSec = Math.min(180, st.timerSec + Math.max(0, Math.floor(extraSec)));
  st.extended = true;
  st.phase = "planning";
  st.updatedAt = now();
  plans.set(combatId, st);
  if (!timers.has(combatId)) {
    timers.set(
      combatId,
      setInterval(() => tick(combatId, st.campaignId), 1000),
    );
  }
  announce(st.campaignId, st);
  return st;
}

export function forcePhase(combatId: string, phase: SimPhase, opts?: { buildReactionsCtx?: Parameters<typeof buildReactions>[1] }): SimultaneousState {
  const st = plans.get(combatId);
  if (!st) throw new Error("No planning window");
  if (phase === "reactions" || phase === "resolving") {
    st.intents = st.intents.map((i) => ({ ...i, locked: true }));
    clearTimer(combatId);
  }
  st.phase = phase;
  st.updatedAt = now();
  plans.set(combatId, st);
  if (phase === "reactions") {
    buildReactions(combatId, opts?.buildReactionsCtx ?? defaultReactionsCtx?.(st.campaignId));
    notifyPhase(plans.get(combatId)!);
    return plans.get(combatId)!;
  }
  announce(st.campaignId, st);
  notifyPhase(st);
  return st;
}

export type ResolveContext = {
  /** Existing map hazards for combo detection. */
  hazards?: { id: string; kind: string; cells: { x: number; y: number }[]; text?: string }[];
  /** Optional AoE cells already computed per intent id. */
  aoeCells?: Record<string, { x: number; y: number }[]>;
};

/**
 * Build resolve beats by initiative and detect spell combos among overlapping AoEs / hazards.
 */
export function buildResolve(combatId: string, ctx: ResolveContext = {}): {
  state: SimultaneousState;
  combos: ReturnType<typeof findCombos>;
  hazardPatch: ReturnType<typeof applyComboToHazards>;
} {
  const st = plans.get(combatId);
  if (!st) throw new Error("No planning window");
  const combat = getCombat(combatId);
  if (!combat) throw new Error("Combat not found");

  const byId = new Map(combat.combatants.map((c) => [c.id, c]));
  // Initiative order; readied actions go off last (they wait for their trigger). Downed creatures don't act.
  const sorted = [...st.intents]
    .filter((it) => (byId.get(it.combatantId)?.hp ?? 1) > 0)
    .sort((a, b) => {
      const ra = a.kind === "ready" ? 1 : 0;
      const rb = b.kind === "ready" ? 1 : 0;
      const ia = byId.get(a.combatantId)?.initiative ?? 0;
      const ib = byId.get(b.combatantId)?.initiative ?? 0;
      return ra - rb || ib - ia || a.name.localeCompare(b.name);
    });

  const sources = [];
  for (const it of sorted) {
    if (it.spellSlug) {
      const cells = ctx.aoeCells?.[it.id] ?? (it.aoe ? expandAoe(it.aoe) : it.path.slice(-1));
      sources.push({ id: it.spellSlug, tags: tagsForEffect(it.spellSlug), cells, label: it.label });
    }
  }
  for (const h of ctx.hazards ?? []) {
    sources.push({ id: h.kind, tags: tagsForEffect(h.kind), cells: h.cells, label: h.kind });
  }
  const combos = findCombos(sources);
  const hazardPatch = applyComboToHazards(combos, ctx.hazards ?? []);

  const beats: ResolveBeat[] = sorted.map((it, order) => {
    const c = byId.get(it.combatantId);
    const related = combos.filter((m) => m.sources.some((s) => s.id === it.spellSlug || s.label === it.label));
    return {
      order,
      combatantId: it.combatantId,
      name: it.name,
      initiative: c?.initiative ?? 0,
      intentId: it.id,
      kind: it.kind,
      label: it.label,
      summary: related.length ? `${it.label} → ${related.map((r) => r.rule.name).join(", ")}` : it.label,
      comboIds: related.map((r) => r.rule.id),
      outcome: "pending" as const,
    };
  });

  st.beats = beats;
  st.phase = "resolving";
  st.playback = { speed: 1, beatIndex: 0, skippable: true };
  st.updatedAt = now();
  clearTimer(combatId);
  plans.set(combatId, st);
  announce(st.campaignId, st);
  return { state: st, combos, hazardPatch };
}

function expandAoe(aoe: IntentAoe): { x: number; y: number }[] {
  const cells: { x: number; y: number }[] = [];
  const r = Math.max(0, Math.ceil(aoe.sizeFt / 5));
  const ox = Math.floor(aoe.origin.x);
  const oy = Math.floor(aoe.origin.y);
  if (aoe.shape === "self") return [{ x: ox, y: oy }];
  for (let y = oy - r; y <= oy + r; y++) {
    for (let x = ox - r; x <= ox + r; x++) {
      if (aoe.shape === "cube") {
        if (x >= ox && x < ox + r && y >= oy && y < oy + r) cells.push({ x, y });
      } else {
        // sphere / cylinder approx: chebyshev distance
        if (Math.max(Math.abs(x - ox), Math.abs(y - oy)) <= r) cells.push({ x, y });
      }
    }
  }
  return cells;
}

export function setPlayback(combatId: string, patch: Partial<SimultaneousState["playback"]>): SimultaneousState {
  const st = plans.get(combatId);
  if (!st) throw new Error("No planning window");
  st.playback = { ...st.playback, ...patch };
  st.updatedAt = now();
  plans.set(combatId, st);
  announce(st.campaignId, st);
  return st;
}

export type ApplyBeatCtx = {
  db?: Db;
  /** Classic-turn callers (map previews) name the campaign; sim rounds know it from the plan. */
  campaignId?: string;
  registry?: CatalogRegistry | null;
  catalogId?: string | null;
  rng?: () => number;
  /** Called after each beat with the combat state (recordCombat: map sync, HP broadcast, fx diff). */
  record?: (combatId: string) => void;
  /** Hit / miss / crit pop-ups and barks for the table screens. */
  fx?: (fx: CombatFx[]) => void;
  /** Monster barks on (default) / off. */
  barks?: boolean;
  /** Conjure Celestial and any other spell that asks the caster to choose. */
  choice?: string | null;
  crit?: boolean;
  /** Reject over-limit, out-of-range, unwilling, and unseen targets. The 339-spell bench leaves this off. */
  strictTargets?: boolean;
  /** Creatures caught in an area the caster did not name. Hostility needs actual harm. */
  areaSpillover?: boolean;
  sessionId?: string | null;
  slotLevel?: number;
  /** Edge-to-edge feet, when the caller measured it. Omitted keeps the legacy 10 ft spell-attack distance. */
  distFt?: number;
  /** The slot was spent when the spell was readied. Releasing it does not spend another. */
  skipSlot?: boolean;
  /** Who dealt this damage, when the caller knows. */
  attackerId?: string;
  /** This damage is from a spell (Aura of Warding, Inescapable Destruction). */
  spellDamage?: boolean;
  /** This necrotic damage is from Channel Divinity. */
  channelDamage?: boolean;
  /** Emissary of Redemption's reflected radiant. Do not reflect it again. */
  backlash?: boolean;
};

/**
 * Resolve the beat at playback.beatIndex (attack vs AC, damage, speed-capped move), then advance.
 * When the last beat finishes, advance the combat round so the fight continues.
 */
export function advanceBeat(combatId: string, ctx: ApplyBeatCtx = {}): SimultaneousState {
  const st = plans.get(combatId);
  if (!st) throw new Error("No planning window");
  if (st.phase === "done") {
    st.updatedAt = now();
    plans.set(combatId, st);
    return st;
  }
  const idx = st.playback.beatIndex;
  const beat = st.beats[idx];
  const waitingOn = (id: string) => st.reactions.some((r) => r.status === "pending" && r.triggerIntentId === id);
  if (beat && waitingOn(beat.intentId) && beat.outcome !== "pending" && beat.outcome != null) {
    st.phase = "reactions";
    st.updatedAt = now();
    plans.set(combatId, st);
    announce(st.campaignId, st);
    return st;
  }
  if (beat && (beat.outcome === "pending" || beat.outcome == null)) {
    const waiting = waitingOn(beat.intentId);
    if (waiting) {
      st.phase = "reactions";
      st.updatedAt = now();
      plans.set(combatId, st);
      announce(st.campaignId, st);
      notifyPhase(st);
      return st;
    }
    if (st.phase === "reactions") st.phase = "resolving";
    st.beats[idx] = applyBeat(combatId, beat, ctx);
    try {
      ctx.record?.(combatId);
    } catch { /* broadcast best-effort */ }
    const offered = st.reactions.some((r) => r.status === "pending" && r.triggerIntentId === beat.intentId);
    if (offered) {
      st.phase = "reactions";
      st.updatedAt = now();
      plans.set(combatId, st);
      announce(st.campaignId, st);
      notifyPhase(st);
      return st;
    }
  }
  const next = idx + 1;
    if (next >= st.beats.length) {
    st.phase = "done";
    st.playback = { ...st.playback, beatIndex: Math.max(0, st.beats.length - 1) };
    finishSimRound(combatId, st, ctx);
  } else {
    st.playback = { ...st.playback, beatIndex: next };
  }
  st.updatedAt = now();
  plans.set(combatId, st);
  announce(st.campaignId, st);
  if (st.phase === "done") notifyPhase(st);
  return st;
}

/** After the montage: bump combat round and clear spent economy so the next planning window can open. */
function finishSimRound(combatId: string, st: SimultaneousState, ctx: ApplyBeatCtx) {
  try {
    mutateCombat(combatId, (s) => ({
      ...s,
      round: Math.max(s.round, st.round) + 1,
      turnIndex: 0,
      combatants: s.combatants.map((c) => ({ ...c, used: undefined })),
    }));
  } catch {
    /* combat may have ended */
  }
  // A simultaneous round is every creature's turn. A PC at 0 HP rolls a death save now.
  try { mutateCombat(combatId, (s) => ({ ...s, announcements: [] })); } catch { /* combat may have ended */ }
  const notes = deathSavesForDowned(combatId, ctx);
  for (const note of notes) {
    st.beats.push({
      order: st.beats.length,
      combatantId: note.id,
      name: note.name,
      initiative: note.initiative,
      intentId: `death-${note.id}-${st.round}`,
      kind: "other",
      label: "Death save",
      summary: note.text,
      outcome: note.dead ? "fail" : "save",
      roll: note.face,
    });
  }
}

function dexModOf(combatId: string, c: { id: string; isPc?: boolean; monsterSlug?: string | null }, ctx: ApplyBeatCtx): number {
  if (c.isPc && ctx.db) {
    const dex = Number((getCharacter(ctx.db, c.id)?.sheet as any)?.abilities?.dex) || 10;
    return Math.floor((dex - 10) / 2);
  }
  if (c.monsterSlug && ctx.registry && ctx.catalogId) {
    const dex = Number(entityBySlug(ctx.registry, ctx.catalogId, "monster", c.monsterSlug)?.data?.abilities?.dex) || 10;
    return Math.floor((dex - 10) / 2);
  }
  return 0;
}

function wearingArmor(c: { id: string; isPc?: boolean }, ctx: ApplyBeatCtx): boolean {
  if (!c.isPc || !ctx.db) return false;
  const inv: any[] = ((getCharacter(ctx.db, c.id)?.sheet as any)?.inventory ?? []) as any[];
  return inv.some((i) => i?.equipped && /armor/i.test(String(i.slug ?? i.name ?? "")) && !/shield/i.test(String(i.slug ?? "")));
}

/** Bless adds 1d4 and Bane subtracts 1d4 from an attack roll or a saving throw. */
function d4Mod(combatId: string, combatantId: string, rng: () => number): number {
  const names = (getCombat(combatId)?.combatants.find((c) => c.id === combatantId)?.conditions ?? []).map((x) => String(x).toLowerCase());
  let n = 0;
  if (names.includes("bless")) n += rollDice("1d4", rng).total;
  if (names.includes("bane")) n -= rollDice("1d4", rng).total;
  return n;
}

export function acOf(combatId: string, combatantId: string, ctx: ApplyBeatCtx): number {
  const combat = getCombat(combatId);
  const c = combat?.combatants.find((x) => x.id === combatantId);
  if (!c) return 10;
  if ((c.conditions ?? []).some((x) => String(x).toLowerCase() === "mage-armor")) {
    if (wearingArmor(c, ctx)) mutateCombat(combatId, (s) => removeCondition(s, c.id, "mage-armor"));
    else return 13 + dexModOf(combatId, c, ctx);
  }
  if (c.isPc && ctx.db) {
    const ch = getCharacter(ctx.db, combatantId);
    const ac = Number((ch?.sheet as any)?.ac);
    if (Number.isFinite(ac) && ac > 0) return ac + attunedAcBonus((ch?.sheet as any)?.inventory);
  }
  if (c.monsterSlug && ctx.registry && ctx.catalogId) {
    const mon = entityBySlug(ctx.registry, ctx.catalogId, "monster", c.monsterSlug);
    const ac = Number(mon?.data?.ac);
    if (Number.isFinite(ac) && ac > 0) return ac;
  }
  // Token AC when the map has it
  if (ctx.db && combat) {
    try {
      const m = getActiveMap(ctx.db, stCampaign(combatId) ?? "");
      const tok = m ? tokenForCombatant(m, c) : null;
      const ac = Number((tok as any)?.ac);
      if (Number.isFinite(ac) && ac > 0) return ac;
    } catch { /* optional */ }
  }
  return c.isPc ? 10 : 12;
}

function stCampaign(combatId: string, ctx?: ApplyBeatCtx): string | null {
  return plans.get(combatId)?.campaignId ?? ctx?.campaignId ?? null;
}

type AttackPick = { bonus: number; damage: string; damageType: string | null; label: string; ranged: boolean; range: string; reachFt: number };

/**
 * The attacker's attack: a PC's weapon from the pack (the named one, else a ranged weapon when the
 * target is out of reach, else the first), or a monster's stat-block attack (melee in reach, ranged
 * otherwise). Unarmed strike as the last resort.
 */
function attackBonusOf(combatId: string, combatantId: string, ctx: ApplyBeatCtx, opts: { distFt?: number; weapon?: string | null } = {}): AttackPick {
  const combat = getCombat(combatId);
  const c = combat?.combatants.find((x) => x.id === combatantId);
  const far = (opts.distFt ?? 0) > 5;
  if (!c) return { bonus: 0, damage: "1d4", damageType: null, label: "attack", ranged: false, range: "5 ft", reachFt: 5 };
  if (c.isPc && ctx.db) {
    const ch = getCharacter(ctx.db, combatantId);
    if (ch) {
      const sheet = ch.sheet as any;
      const catalogId = ch.catalogId || ctx.catalogId;
      if (ctx.registry && catalogId) {
        const { index } = ctx.registry.get(catalogId);
        const cls = index.get(`class:${sheet.classSlug}`) as any;
        const profs = cls?.data?.proficiencies ?? [];
        const all = (sheet.inventory ?? [])
          .map((inv: any) => index.get(`item:${inv.slug}`) as any)
          .filter(Boolean)
          .map((item: any) => weaponAttack(sheet, { slug: item.slug, name: item.name, data: item.data }, profs))
          .filter(Boolean) as NonNullable<ReturnType<typeof weaponAttack>>[];
        const w = String(opts.weapon ?? "").toLowerCase();
        const pick = (w && all.find((a) => a.slug === w || a.name.toLowerCase() === w || a.name.toLowerCase().includes(w))) || (far ? all.find((a) => a.ranged) : all.find((a) => !a.ranged)) || all[0];
        if (pick) return { bonus: pick.attackBonus, damage: pick.damage, damageType: pick.damageType, label: pick.name, ranged: pick.ranged, range: pick.range, reachFt: pick.ranged ? 5 : 5 };
      }
      // Unarmed strike (SRD): 1 + Strength modifier bludgeoning. A penalty can reduce it to 0, never below.
      const str = Number(sheet.abilities?.str) || 10;
      const mod = Math.floor((str - 10) / 2);
      const pb = sheet.proficiencyBonus ?? 2;
      return { bonus: mod + pb, damage: String(Math.max(0, 1 + mod)), damageType: "bludgeoning", label: "Unarmed Strike", ranged: false, range: "5 ft", reachFt: 5 };
    }
  }
  if (c.monsterSlug && ctx.registry && ctx.catalogId) {
    const mon = entityBySlug(ctx.registry, ctx.catalogId, "monster", c.monsterSlug);
    const actions = ((mon?.data?.actions ?? []) as any[]).filter((a) => typeof a.attackBonus === "number");
    const isRanged = (a: any) => /ranged/i.test(String(a.desc ?? "")) && !/melee or ranged/i.test(String(a.desc ?? ""));
    const reachOf = (a: any) => Number(String(a.desc ?? "").match(/reach (\d+) ft/i)?.[1]) || 5;
    const atk = (far ? actions.find((a) => isRanged(a) || /melee or ranged/i.test(String(a.desc ?? ""))) : null) ?? actions.find((a) => !isRanged(a) && (!far || reachOf(a) >= (opts.distFt ?? 0))) ?? actions.find((a) => !isRanged(a)) ?? actions[0];
    if (atk) {
      const dmg = Array.isArray(atk.damage) ? atk.damage[0] : atk.damage;
      const dice = typeof dmg === "string" ? dmg : dmg?.dice ? String(dmg.dice) : "1d6+2";
      const dtype = typeof dmg === "object" && dmg?.type ? String(dmg.type).toLowerCase() : null;
      const rangeM = String(atk.desc ?? "").match(/range (\d+)\/(\d+) ft/i);
      const ranged = isRanged(atk) || (far && Boolean(rangeM));
      return { bonus: Number(atk.attackBonus) || 4, damage: dice.replace(/\s+/g, ""), damageType: dtype, label: String(atk.name ?? "attack"), ranged, range: rangeM ? `${rangeM[1]}/${rangeM[2]} ft` : `${reachOf(atk)} ft`, reachFt: reachOf(atk) };
    }
  }
  return { bonus: 4, damage: "1d6+2", damageType: "slashing", label: "attack", ranged: false, range: "5 ft", reachFt: 5 };
}

function resistProfile(who: { isPc?: boolean; monsterSlug?: string | null; id: string; damageImmunities?: string[] }, ctx: ApplyBeatCtx) {
  const empty = { resistances: [] as string[], vulnerabilities: [] as string[], immunities: [] as string[] };
  const extra = who.damageImmunities ?? [];
  const withExtra = (base: { resistances: string[]; vulnerabilities: string[]; immunities: string[] }) => ({ ...base, immunities: [...base.immunities, ...extra] });
  if (who.monsterSlug && ctx.registry && ctx.catalogId) {
    const mon = entityBySlug(ctx.registry, ctx.catalogId, "monster", who.monsterSlug)?.data ?? {};
    return withExtra({ resistances: mon.damageResistances ?? [], vulnerabilities: mon.damageVulnerabilities ?? [], immunities: mon.damageImmunities ?? [] });
  }
  if (who.isPc && ctx.db) {
    try {
      const s: any = getCharacter(ctx.db, who.id)?.sheet ?? {};
      return withExtra({ resistances: s.damageResistances ?? [], vulnerabilities: s.damageVulnerabilities ?? [], immunities: s.damageImmunities ?? [] });
    } catch {
      return withExtra(empty);
    }
  }
  return withExtra(empty);
}

function sheetOf(ctx: ApplyBeatCtx, id: string | null | undefined): any | null {
  if (!ctx.db || !id) return null;
  try { return getCharacter(ctx.db, id)?.sheet ?? null; } catch { return null; }
}

/** An Ancients paladin's Aura of Warding covers them and friendly creatures in range. */
function auraCovers(combatId: string, targetId: string, ctx: ApplyBeatCtx): boolean {
  const combat = getCombat(combatId);
  if (!combat || !ctx.db) return false;
  const target = combat.combatants.find((c) => c.id === targetId);
  if (!target) return false;
  for (const c of combat.combatants) {
    if (!c.isPc || c.hp <= 0) continue;
    const sheet = sheetOf(ctx, c.id);
    if (!sheet || sheet.subclassSlug !== "oath-of-the-ancients") continue;
    const radius = auraWardingFt(classLevelOf(sheet, "paladin"));
    if (!radius) continue;
    const friendly = c.id === targetId || target.isPc || target.side === "ally";
    if (!friendly) continue;
    if (c.id === targetId) return true;
    const dist = pairDistanceFt(combatId, c.id, targetId, ctx);
    if (dist != null && dist <= radius) return true;
  }
  return false;
}

function elderPresses(combatId: string, casterId: string, targetId: string, spell: { data?: Record<string, unknown> }, ctx: ApplyBeatCtx): boolean {
  const sheet = sheetOf(ctx, casterId);
  if (!sheet || (sheet.houseMarks?.elderRounds ?? 0) <= 0) return false;
  const classes = Array.isArray(spell.data?.classes) ? spell.data.classes : [];
  if (!classes.some((c) => String(c).toLowerCase() === "paladin")) return false;
  const dist = pairDistanceFt(combatId, casterId, targetId, ctx);
  return dist != null && elderSaveDisadvantage(dist);
}

function redemptionShields(who: { id: string; isPc?: boolean }, ctx: ApplyBeatCtx, fromId: string | undefined): boolean {
  if (!who.isPc || !fromId || fromId === who.id) return false;
  const sheet = sheetOf(ctx, who.id);
  if (!sheet || sheet.subclassSlug !== "oath-of-redemption" || classLevelOf(sheet, "paladin") < 20) return false;
  const struck = (sheet.houseMarks?.redemptionStruck ?? []) as string[];
  return !struck.includes(fromId);
}

function profileFor(
  combatId: string,
  who: { isPc?: boolean; monsterSlug?: string | null; id: string; damageImmunities?: string[] },
  ctx: ApplyBeatCtx,
  opts: { type?: string | null; spell?: boolean; channel?: boolean; fromId?: string },
): { profile: { immunities: string[]; resistances: string[]; vulnerabilities: string[] }; ignore: boolean } {
  let profile = resistProfile(who, ctx);
  const from = sheetOf(ctx, opts.fromId);
  const source = opts.channel ? "channel" as const : opts.spell ? "spell" as const : "weapon" as const;
  const ignore = Boolean(opts.type === "necrotic" && from && ignoresNecroticResistance(from, source));
  if (opts.spell && !ignore && opts.type && auraCovers(combatId, who.id, ctx)) {
    profile = { ...profile, resistances: [...profile.resistances, String(opts.type)] };
  }
  if (opts.type && redemptionShields(who, ctx, opts.fromId)) {
    profile = { ...profile, resistances: [...profile.resistances, String(opts.type)] };
  }
  return { profile, ignore };
}

/** Cover between two combatants' tokens. Total cover cannot be targeted. */
function coverOnAttack(combatId: string, attackerId: string, targetId: string, ctx: ApplyBeatCtx): { cover: "none" | "half" | "three_quarters" | "total"; ac: number } {
  const tk = tokensOf(combatId, attackerId, targetId, ctx);
  if (!tk?.actor || !tk.target) return { cover: "none", ac: 0 };
  const cover = coverBetween(tk.m, tk.actor, tk.target);
  if (cover === "total") return { cover, ac: 0 };
  if (cover === "none" || !cover) return { cover: "none", ac: 0 };
  return { cover, ac: coverAcBonus(cover) };
}

function rollWeaponDamage(expr: string, rng: () => number, crit: boolean): number {
  const doubled = crit ? expr.replace(/(\d*)d(\d+)/gi, (_m, n, s) => `${(Number(n) || 1) * 2}d${s}`) : expr;
  try {
    return Math.max(0, rollDice(doubled, rng).total);
  } catch {
    const n = Number(doubled);
    return Math.max(0, Number.isFinite(n) ? n : 0);
  }
}

const MAGICAL: DamageStrike = { attack: true, magical: true };

function spellAdjusted(combatId: string, who: { isPc?: boolean; monsterSlug?: string | null; id: string; damageImmunities?: string[] }, amount: number, type: string | null | undefined, ctx: ApplyBeatCtx, fromId?: string): number {
  const def = profileFor(combatId, who, ctx, { type, spell: true, fromId });
  return adjustedDamage(amount, type, def.profile, { ...MAGICAL, spell: true, ignoreResistance: def.ignore });
}

function rememberDeath(combatId: string, ctx: ApplyBeatCtx, who: { id: string; isPc?: boolean; hp: number; maxHp: number }, amount: number, hpAfter: number, crit = false) {
  if (!who.isPc || !ctx.db || amount <= 0) return;
  try {
    const ch = getCharacter(ctx.db, who.id);
    if (!ch) return;
    const sheet: any = ch.sheet ?? {};
    let saves = sheet.deathSaves ?? null;
    const conds = new Set<string>(Array.isArray(sheet.conditions) ? sheet.conditions : []);
    if (who.hp <= 0) saves = deathSaveDamage(saves, amount, who.maxHp, crit);
    else if (hpAfter <= 0) {
      const overflow = amount - who.hp;
      saves = overflow >= who.maxHp ? { success: 0, fail: 3, dead: true } : freshDeathSaves();
      if (!saves.dead) conds.add("unconscious");
    }
    if (!saves) return;
    if (saves.dead) conds.add("dead");
    saveSheet(ctx.db, who.id, { ...sheet, deathSaves: saves, conditions: [...conds] } as any);
    if (saves.dead) mutateCombat(combatId, (s) => applyCondition(s, who.id, "dead"));
    else if (hpAfter <= 0 && who.hp > 0) mutateCombat(combatId, (s) => applyCondition(s, who.id, "unconscious"));
    if (who.hp <= 0 && amount > 0) {
      const name = (who as { name?: string }).name ?? "A creature";
      logPlayerRoll(combatId, ctx, {
        characterName: name,
        kind: "save",
        label: "Death save",
        text: `${name} is damaged at 0 hit points: ${crit ? "two death save failures" : "a death save failure"}${saves.dead ? ", and dies" : ` (${saves.fail} failed)`}.`,
        dice: [],
        total: null,
        outcome: "failure",
      });
    }
  } catch { /* sheet bookkeeping is best-effort */ }
}

export function hurtCombatant(combatId: string, targetId: string, dmg: number, ctx: ApplyBeatCtx, damageType?: string | null, strike?: DamageStrike | null) {
  return applyDamageTo(combatId, targetId, dmg, ctx, damageType, strike);
}

function applyDamageTo(combatId: string, targetId: string, dmg: number, ctx: ApplyBeatCtx, damageType?: string | null, strike?: DamageStrike | null) {
  const combat = getCombat(combatId);
  const who = combat?.combatants.find((c) => c.id === targetId);
  if (!who) return 0;
  const def = damageType
    ? profileFor(combatId, who, ctx, { type: damageType, spell: Boolean(ctx.spellDamage || strike?.spell), channel: ctx.channelDamage, fromId: ctx.attackerId })
    : null;
  const amount = adjustedDamage(dmg, damageType, def?.profile ?? resistProfile(who, ctx), { ...(strike ?? {}), ignoreResistance: Boolean(strike?.ignoreResistance || def?.ignore) });
  if (amount <= 0) return who.hp;
  recordBlow(combatId, ctx.attackerId, who.id, amount);
  const temp = who.tempHp ?? 0;
  const fromTemp = Math.min(temp, amount);
  const fromHp = amount - fromTemp;
  let hp = Math.max(0, who.hp - fromHp);
  let sentinel = false;
  if (who.isPc && ctx.db && hp === 0 && fromHp > 0) {
    const sheet = sheetOf(ctx, who.id);
    if (sheet && sheet.subclassSlug === "oath-of-the-ancients" && classLevelOf(sheet, "paladin") >= 15) {
      const kept = undyingSentinel({ hpBefore: who.hp, damage: fromHp, maxHp: Number(sheet.maxHp ?? who.maxHp ?? who.hp), used: Boolean(sheet.houseMarks?.undyingUsed) });
      if (kept.triggered) {
        hp = 1;
        sentinel = true;
        saveSheet(ctx.db, who.id, { ...sheet, houseMarks: { ...(sheet.houseMarks ?? {}), undyingUsed: true } });
      }
    }
  }
  if (who.isPc && ctx.db && hp < who.hp) {
    try {
      const sheet: any = updateCharacterHp(ctx.db, who.id, hp - who.hp);
      if (!sentinel && typeof sheet?.currentHp === "number") hp = sheet.currentHp;
    } catch { /* ally without sheet */ }
  }
  rememberDeath(combatId, ctx, who, fromHp, hp, Boolean(ctx.crit));
  const nextTemp = temp - fromTemp;
  mutateCombat(combatId, (s) => ({
    ...s,
    combatants: s.combatants.map((c) => {
      if (c.id !== who.id) return c;
      const drop = amount > 0
        ? (c.conditions ?? []).filter((x) => {
            const n = String(x).toLowerCase();
            if (n === "turned" || n === "revealed") return false;
            if (n === "abjure-fear" || n === "abjure-slow" || n === "angel-fear") return false;
            return true;
          })
        : c.conditions;
      const conditions = drop;
      return { ...c, hp, tempHp: nextTemp, conditions };
    }),
  }));
  if (who.isPc && ctx.db) {
    try {
      const ch = getCharacter(ctx.db, who.id);
      if (ch && Number(ch.sheet.tempHp ?? 0) !== nextTemp) saveSheet(ctx.db, who.id, { ...ch.sheet, tempHp: nextTemp });
    } catch { /* sheet temp is best-effort */ }
  }
  if (who.isPc && ctx.db && ctx.registry) {
    try {
      const sheet: any = getCharacter(ctx.db, who.id)?.sheet ?? {};
      if (sheet.spellbook?.concentration?.slug && !sheet.dmKeepConcentration) {
        const dc = concentrationSaveDc(amount);
        const sv = rollD20(pcSaveBonus(ctx, who.id, "con"), "normal", ctx.rng ?? Math.random);
        const total = sv.total + d4Mod(combatId, who.id, ctx.rng ?? Math.random);
        logPlayerRoll(combatId, ctx, { kind: "save", label: "Concentration", text: `${who.name} concentration save DC ${dc}: ${total}`, total, dc, outcome: total < dc ? "failure" : "success" });
        if (total < dc) endConcentration(ctx.db, ctx.registry, who.id, plans.get(combatId)?.sessionId ?? null);
      }
    } catch {
      /* concentration check is best-effort */
    }
  }
  // Mirror HP onto the map token when present
  if (ctx.db) {
    try {
      const campaignId = stCampaign(combatId, ctx);
      if (campaignId) {
        const m0 = getActiveMap(ctx.db, campaignId);
        if (m0) {
          const tok = tokenForCombatant(m0, who);
          if (tok) {
            const tokens = m0.tokens.map((t) => (t.id === tok.id ? { ...t, hp } : t));
            saveMap(ctx.db, { ...m0, tokens, worldView: undefined }, "sim-damage");
          }
        }
      }
    } catch { /* best-effort */ }
  }
  if (amount > 0) {
    mutateCombat(combatId, (s) => ({
      ...s,
      riders: (s.riders ?? []).filter((r) => !(r.kind === "condition" && r.combatantId === who.id && (r.name === "abjure-fear" || r.name === "abjure-slow"))),
    }));
  }
  if (!ctx.backlash && ctx.attackerId && ctx.db && amount > 0 && ctx.attackerId !== who.id) {
    const from = sheetOf(ctx, ctx.attackerId);
    if (from?.subclassSlug === "oath-of-redemption" && classLevelOf(from, "paladin") >= 20) {
      const struck = new Set<string>([...(from.houseMarks?.redemptionStruck ?? []), who.id]);
      saveSheet(ctx.db, ctx.attackerId, { ...from, houseMarks: { ...(from.houseMarks ?? {}), redemptionStruck: [...struck] } });
    }
    if (redemptionShields(who, ctx, ctx.attackerId)) {
      const back = redemptionBacklash(amount);
      if (back > 0) applyDamageTo(combatId, ctx.attackerId, back, { ...ctx, attackerId: who.id, backlash: true, spellDamage: false, channelDamage: false }, "radiant");
    }
  }
  return hp;
}

function applyMove(combatId: string, intent: CombatIntent, kind: IntentKind, ctx: ApplyBeatCtx): { movedFt: number; note: string } {
  if (!ctx.db || !intent.path || intent.path.length < 2) return { movedFt: 0, note: "" };
  const campaignId = stCampaign(combatId);
  if (!campaignId) return { movedFt: 0, note: "" };
  const combat = getCombat(combatId);
  const c = combat?.combatants.find((x) => x.id === intent.combatantId);
  if (!c) return { movedFt: 0, note: "" };
  const m0 = getActiveMap(ctx.db, campaignId);
  if (!m0) return { movedFt: 0, note: "" };
  const tok = tokenForCombatant(m0, c);
  if (!tok) return { movedFt: 0, note: "" };
  const dest = intent.path[intent.path.length - 1]!;
  const grappled = (c.conditions ?? []).some((x) => x.toLowerCase() === "grappled") && !intent.forced;
  const conds = (c.conditions ?? []).map((x) => x.toLowerCase());
  let speed = exhaustionSpeed(grappleMoveFt({ speedFt: tok.speedFt ?? c.speedFt ?? 30, grappled, dragging: Boolean(c.grappling) }), pcExhaustion(ctx, c));
  const walker = c.isPc ? sheetOf(ctx, c.id) : null;
  if ((walker?.houseMarks?.angelRounds ?? 0) > 0) speed = Math.max(speed, 60);
  if (conds.includes("abjure-fear")) speed = 0;
  else if (conds.includes("abjure-slow")) speed = Math.floor(speed / 2);
  if (grappled) return { movedFt: 0, note: "grappled — speed 0" };
  if (speed <= 0 && conds.includes("abjure-fear")) return { movedFt: 0, note: "abjured — speed 0" };
  if (speed <= 0 && pcExhaustion(ctx, c) >= 5) return { movedFt: 0, note: "exhaustion — speed 0" };
  const budget = kind === "dash" ? speed * 2 : speed;
  const left = Math.max(0, budget - (tok.movedFt ?? 0));
  const check = findPath(m0, tok, Math.round(dest.x), Math.round(dest.y), left);
  let tx = Math.round(dest.x);
  let ty = Math.round(dest.y);
  let cost = 0;
  if (check.ok) {
    tx = check.path[check.path.length - 1]!.x;
    ty = check.path[check.path.length - 1]!.y;
    cost = check.costFt;
  } else {
    const stepped = stepToward(m0, tok, { x: tx, y: ty }, left);
    tx = stepped.x;
    ty = stepped.y;
    const again = findPath(m0, tok, tx, ty, left);
    cost = again.ok ? again.costFt : gridDistanceFt(tok, { x: tx, y: ty });
  }
  if (tx === tok.x && ty === tok.y) return { movedFt: 0, note: "no room to move" };
  let tokens = m0.tokens.map((t) => (t.id === tok.id ? { ...t, x: tx, y: ty, movedFt: (t.movedFt ?? 0) + cost } : t));
  if (c.grappling) {
    const drag = dragCell(tok, { x: tx, y: ty });
    tokens = tokens.map((t) => (t.combatantId === c.grappling ? { ...t, x: drag.x, y: drag.y } : t));
  }
  saveMap(ctx.db, { ...m0, tokens, worldView: undefined }, "sim-move");
  tickZones(combatId, c.id, "enter", ctx);
  settleGrapples(combatId, ctx);
  return { movedFt: cost, note: `moved ${cost} ft` };
}

/** The square the dragged creature lands on: one step back from the grappler, still within 5 feet. */
function dragCell(from: { x: number; y: number }, to: { x: number; y: number }) {
  const dx = Math.sign(from.x - to.x);
  const dy = Math.sign(from.y - to.y);
  if (!dx && !dy) return { x: to.x + 1, y: to.y };
  return { x: to.x + dx, y: to.y + dy };
}

const GRAPPLE_INCAP = /incapacitat|paralyz|stun|unconscious|petrif/i;

function clearGrapple(combatId: string, grapplerId: string, targetId: string) {
  mutateCombat(combatId, (s) => ({
    ...s,
    combatants: s.combatants.map((c) => {
      if (c.id === targetId) return { ...c, grappledBy: null, conditions: (c.conditions ?? []).filter((n) => n.toLowerCase() !== "grappled") };
      if (c.id === grapplerId) return { ...c, grappling: null };
      return c;
    }),
  }));
}

/** Drop grapples whose grappler is incapacitated or whose target has left reach. */
export function settleGrapples(combatId: string, ctx?: ApplyBeatCtx): string[] {
  const combat = getCombat(combatId);
  if (!combat) return [];
  const notes: string[] = [];
  for (const g of combat.combatants) {
    if (!g.grappling) continue;
    const target = combat.combatants.find((c) => c.id === g.grappling);
    const incap = (g.conditions ?? []).some((c) => GRAPPLE_INCAP.test(c)) || g.hp <= 0;
    let dist = 0;
    if (ctx?.db && target) {
      const pair = grappleTokens(combatId, g.id, target.id, ctx);
      if (pair?.actor && pair.target) dist = edgeDistFt(pair.actor, pair.target);
    }
    if (!target || !grappleStillHolds({ grapplerIncapacitated: incap, distFt: dist || 0 })) {
      notes.push(`${target?.name ?? "The target"} is no longer grappled`);
      clearGrapple(combatId, g.id, g.grappling);
    }
  }
  return notes;
}

/** Special melee attack: Athletics vs the target's Athletics or Acrobatics. Success sets speed to 0. */
export function establishGrapple(
  combatId: string,
  grapplerId: string,
  targetId: string,
  input: { grapplerTotal: number; targetTotal: number; grapplerSize?: string; targetSize?: string },
) {
  const grappler = getCombat(combatId)?.combatants.find((c) => c.id === grapplerId);
  const target = getCombat(combatId)?.combatants.find((c) => c.id === targetId);
  if (!grappler || !target) return { ok: false as const, reason: "Nobody to grapple" };
  const contest = grappleContest({
    attackerSize: input.grapplerSize ?? "medium",
    targetSize: input.targetSize ?? "medium",
    attackerTotal: input.grapplerTotal,
    targetTotal: input.targetTotal,
  });
  if (!contest.ok) return contest;
  if (!contest.success) return { ok: true as const, success: false as const, speedFt: null, summary: `${target.name} slips the grapple` };
  mutateCombat(combatId, (s) => ({
    ...s,
    combatants: s.combatants.map((c) => {
      if (c.id === targetId) {
        const conditions = (c.conditions ?? []).some((n) => n.toLowerCase() === "grappled") ? c.conditions : [...(c.conditions ?? []), "grappled"];
        return { ...c, conditions, grappledBy: grapplerId };
      }
      if (c.id === grapplerId) return { ...c, grappling: targetId };
      return c;
    }),
  }));
  return { ok: true as const, success: true as const, speedFt: 0, summary: `${grappler.name} grapples ${target.name} — speed 0` };
}

/** Escape uses an action: Athletics or Acrobatics against the grappler's Athletics. */
export function escapeGrapple(combatId: string, targetId: string, input: { grapplerTotal: number; targetTotal: number; skill?: "athletics" | "acrobatics" }) {
  const combat = getCombat(combatId);
  const target = combat?.combatants.find((c) => c.id === targetId);
  if (!combat || !target?.grappledBy) return { ok: false as const, escaped: false, summary: `${target?.name ?? "They"} are not grappled` };
  if (!canSpend(combat, targetId, "action").ok) return { ok: false as const, escaped: false, summary: `${target.name} has no action left to escape` };
  try { mutateCombat(combatId, (s) => spendEconomy(s, targetId, "action", "escape")); } catch { /* already spent */ }
  const skill = input.skill === "acrobatics" ? "Acrobatics" : "Athletics";
  if (!grappleEscape(input).escaped) return { ok: true as const, escaped: false, summary: `${target.name}'s ${skill} ${input.targetTotal} fails against Athletics ${input.grapplerTotal}` };
  clearGrapple(combatId, target.grappledBy, targetId);
  return { ok: true as const, escaped: true, summary: `${target.name} escapes with ${skill} ${input.targetTotal} against Athletics ${input.grapplerTotal}` };
}

function turnSpellOf(spell: { data?: Record<string, unknown> }): { level: number; casting: "action" | "bonus" } | null {
  const s = String(spell.data?.castingTime ?? spell.data?.casting_time ?? "").toLowerCase();
  const casting = s.includes("bonus") ? "bonus" : s.includes("reaction") || /minute|hour/.test(s) ? null : "action";
  if (!casting) return null;
  return { level: Number(spell.data?.level ?? 0), casting };
}

function gateTurnSpell(combatId: string, casterId: string, spell: { data?: Record<string, unknown> }, ctx?: ApplyBeatCtx) {
  const next = turnSpellOf(spell);
  if (!next) return;
  const already = getCombat(combatId)?.combatants.find((c) => c.id === casterId)?.used?.spells ?? [];
  const gate = spellCastAllowed(already, next);
  if (gate.ok) return;
  const sheet = ctx ? sheetOf(ctx, casterId) : null;
  const classes = Array.isArray(spell.data?.classes) ? spell.data.classes : [];
  const paladinSpell = classes.some((c) => String(c).toLowerCase() === "paladin");
  const actionSpent = Boolean(getCombat(combatId)?.combatants.find((c) => c.id === casterId)?.used?.action);
  if (sheet && paladinSpell && actionSpent && (sheet.houseMarks?.elderRounds ?? 0) > 0 && next.casting === "action" && next.level > 0) {
    const asBonus = spellCastAllowed(already, { ...next, casting: "bonus" });
    if (asBonus.ok) {
      try { mutateCombat(combatId, (s) => spendEconomy(s, casterId, "bonus", "Elder Champion")); } catch { /* best-effort */ }
      return;
    }
  }
  throw new Error(gate.reason);
}

function rememberTurnSpell(combatId: string, casterId: string, spell: { data?: Record<string, unknown> }) {
  const next = turnSpellOf(spell);
  if (!next) return;
  mutateCombat(combatId, (s) => ({
    ...s,
    combatants: s.combatants.map((c) => (c.id === casterId ? { ...c, used: { ...(c.used ?? {}), spells: [...(c.used?.spells ?? []), next] } } : c)),
  }));
}

function shieldAcBonus(combatId: string, targetId: string): number {
  const st = plans.get(combatId);
  if (!st) return 0;
  const taken = st.reactions.some((r) => r.kind === "shield" && r.reactorId === targetId && (r.status === "taken" || r.status === "dm_override"));
  return taken ? 5 : 0;
}

/** Edge-to-edge distance in feet between two (possibly large) tokens. */
function edgeDistFt(a: { x: number; y: number; size?: number }, b: { x: number; y: number; size?: number }): number {
  const as = a.size || 1;
  const bs = b.size || 1;
  const dx = Math.max(0, b.x - (a.x + as - 1), a.x - (b.x + bs - 1));
  const dy = Math.max(0, b.y - (a.y + as - 1), a.y - (b.y + bs - 1));
  return Math.max(dx, dy) * 5;
}

function pairDistanceFt(combatId: string, aId: string, bId: string, ctx: ApplyBeatCtx): number | null {
  const campaignId = stCampaign(combatId) ?? ctx.campaignId;
  if (!ctx.db || !campaignId) return null;
  const m = getActiveMap(ctx.db, campaignId);
  const combat = getCombat(combatId);
  if (!m || !combat) return null;
  const a = combat.combatants.find((c) => c.id === aId);
  const b = combat.combatants.find((c) => c.id === bId);
  if (!a || !b) return null;
  const ta = tokenForCombatant(m, a);
  const tb = tokenForCombatant(m, b);
  if (!ta || !tb) return null;
  return edgeDistFt(ta, tb);
}

/** Map tokens for the actor and the target (null without a map). */
function tokensOf(combatId: string, actorId: string, targetId: string | null | undefined, ctx: ApplyBeatCtx) {
  const campaignId = stCampaign(combatId);
  if (!ctx.db || !campaignId) return null;
  const m = getActiveMap(ctx.db, campaignId);
  const combat = getCombat(combatId);
  if (!m || !combat) return null;
  const a = combat.combatants.find((c) => c.id === actorId);
  const t = targetId ? combat.combatants.find((c) => c.id === targetId) : null;
  return { m, actor: a ? tokenForCombatant(m, a) : null, target: t ? tokenForCombatant(m, t) : null };
}

/** Walk toward a target until within `reachFt` (uses the mover's speed; Dash doubles it). */
function approach(combatId: string, intent: CombatIntent, reachFt: number, ctx: ApplyBeatCtx): string {
  const tk = tokensOf(combatId, intent.combatantId, intent.targetId, ctx);
  if (!tk?.actor || !tk.target) return "";
  if (edgeDistFt(tk.actor, tk.target) <= reachFt) return "";
  const speed = tk.actor.speedFt ?? 30;
  const left = Math.max(0, speed - (tk.actor.movedFt ?? 0));
  if (left <= 0) return "";
  const dest = stepToward(tk.m, tk.actor, { x: tk.target.x, y: tk.target.y }, left);
  if (dest.x === tk.actor.x && dest.y === tk.actor.y) return "";
  const pathCheck = findPath(tk.m, tk.actor, dest.x, dest.y, left);
  const cost = pathCheck.ok ? pathCheck.costFt : gridDistanceFt(tk.actor, dest);
  const tokens = tk.m.tokens.map((t) => (t.id === tk.actor!.id ? { ...t, x: dest.x, y: dest.y, movedFt: (t.movedFt ?? 0) + cost } : t));
  saveMap(ctx.db!, { ...tk.m, tokens, worldView: undefined }, "sim-move");
  tickZones(combatId, intent.combatantId, "enter", ctx);
  return `closes ${cost} ft`;
}

const parseRange = (r: string | undefined | null): { normal: number; long: number } => {
  const s = String(r ?? "");
  const m = s.match(/(\d+)\s*\/\s*(\d+)/);
  if (m) return { normal: Number(m[1]), long: Number(m[2]) };
  const one = s.match(/(\d+)\s*(?:ft|feet)/i);
  if (one) return { normal: Number(one[1]), long: Number(one[1]) };
  if (/touch/i.test(s)) return { normal: 5, long: 5 };
  if (/self/i.test(s)) return { normal: 0, long: 0 };
  return { normal: 5, long: 5 };
};

/** Did the target take the Dodge action this round? (attacks against it have Disadvantage) */
function isDodging(combatId: string, targetId: string): boolean {
  const st = plans.get(combatId);
  if (!st?.intents.some((i) => i.combatantId === targetId && i.kind === "dodge")) return false;
  const t = getCombat(combatId)?.combatants.find((c) => c.id === targetId);
  const cond = (t?.conditions ?? []).map((c) => c.toLowerCase());
  if (cond.some((c) => ["incapacitated", "paralyzed", "stunned", "unconscious", "petrified", "restrained", "grappled"].includes(c))) return false;
  if ((t?.speedFt ?? 30) <= 0) return false;
  return true;
}

/** Advantage / Disadvantage on an attack from Dodge and conditions (SRD), with the reasons. */
function attackMode(combatId: string, attackerId: string, targetId: string, ranged: boolean, distFt: number): { mode: "normal" | "advantage" | "disadvantage"; why: string[] } {
  const combat = getCombat(combatId);
  const a = combat?.combatants.find((c) => c.id === attackerId);
  const t = combat?.combatants.find((c) => c.id === targetId);
  let adv = 0;
  let dis = 0;
  const why: string[] = [];
  if (isDodging(combatId, targetId)) (dis++, why.push(`${t?.name ?? "target"} is dodging`));
  const ac = (a?.conditions ?? []).map((x) => String(x).toLowerCase());
  const tc = (t?.conditions ?? []).map((x) => String(x).toLowerCase());
  if (ac.some((c) => ["poisoned", "frightened", "blinded", "restrained"].includes(c) || c === "prone")) (dis++, why.push(`${a?.name} is ${ac.find((c) => ["poisoned", "frightened", "blinded", "restrained", "prone"].includes(c))}`));
  if (ac.includes("invisible") || ac.includes("hidden")) (adv++, why.push(`${a?.name} is unseen`));
  if (tc.some((c) => ["restrained", "stunned", "paralyzed", "unconscious", "blinded"].includes(c))) (adv++, why.push(`${t?.name} is ${tc.find((c) => ["restrained", "stunned", "paralyzed", "unconscious", "blinded"].includes(c))}`));
  if (tc.includes("prone")) ranged ? (dis++, why.push(`${t?.name} is prone (ranged)`)) : (adv++, why.push(`${t?.name} is prone`));
  if (tc.includes("invisible") || tc.includes("hidden")) (dis++, why.push(`${t?.name} is unseen`));
  const foeDown = tc.some((c) => ["incapacitated", "paralyzed", "stunned", "unconscious", "petrified"].includes(c));
  if (ranged && rangedThreatened({ distFt, hostileCanSee: !ac.includes("blinded"), incapacitated: foeDown }) && !ac.includes("prone")) (dis++, why.push("ranged attack in melee"));
  if (ac.includes("helped")) (adv++, why.push(`${a?.name} is helped`));
  if (tc.includes("distracted")) (adv++, why.push(`${t?.name} is distracted`));
  if (tc.includes("angel-fear")) (adv++, why.push("Aura of Menace"));
  return { mode: adv && !dis ? "advantage" : dis && !adv ? "disadvantage" : "normal", why };
}

function withHouseAttack(attackerId: string, targetId: string, md: { mode: "normal" | "advantage" | "disadvantage"; why: string[] }, ctx: ApplyBeatCtx): { mode: "normal" | "advantage" | "disadvantage"; why: string[] } {
  const sheet = sheetOf(ctx, attackerId);
  let adv = md.mode === "advantage" ? 1 : 0;
  let dis = md.mode === "disadvantage" ? 1 : 0;
  const why = [...md.why];
  const marks = sheet?.houseMarks;
  if (marks?.vowTargetId === targetId && (marks.vowRounds ?? 0) > 0) { adv += 1; why.push("Vow of Enmity"); }
  if (sheet?.coolAdvantage) { adv += 1; why.push("Rule of cool"); }
  const mode = adv && !dis ? "advantage" as const : dis && !adv ? "disadvantage" as const : "normal" as const;
  if (sheet?.coolAdvantage && ctx.db) saveSheet(ctx.db, attackerId, { ...sheet, coolAdvantage: false });
  return { mode, why };
}

function consumeHelpAfterAttack(combatId: string, attackerId: string, targetId: string | null | undefined, ctx: ApplyBeatCtx) {
  if (!ctx.db) return;
  const combat = getCombat(combatId);
  if (!combat) return;
  const actor = combat.combatants.find((c) => c.id === attackerId);
  const target = targetId ? combat.combatants.find((c) => c.id === targetId) : undefined;
  const marks = helpMarksConsumed({
    kind: "attack",
    actorId: attackerId,
    targetId: targetId ?? null,
    actorConditions: actor?.conditions,
    targetConditions: target?.conditions,
  });
  const campaignId = ctx.campaignId ?? stCampaign(combatId, ctx);
  if (!campaignId || !marks.length) return;
  clearHelpMarks(ctx.db, campaignId, combat.sessionId, marks);
  ctx.record?.(combatId);
}

/** A monster's save bonus for an ability (stat block saves, else the ability modifier). */
function monsterSave(ctx: ApplyBeatCtx, slug: string | null | undefined, ability: string): number {
  if (!slug || !ctx.registry || !ctx.catalogId) return 0;
  const mon = entityBySlug(ctx.registry, ctx.catalogId, "monster", slug);
  const sv = mon?.data?.saves?.[ability] ?? mon?.data?.savingThrows?.[ability];
  if (typeof sv === "number") return sv;
  const score = Number(mon?.data?.abilities?.[ability]) || 10;
  return Math.floor((score - 10) / 2);
}

function healAmount(raw: string, rng: () => number, mod: number, target: { hp: number; maxHp: number }): number {
  const expr = raw.replace(/\s+/g, "");
  if (expr === "all") return Math.max(0, target.maxHp - target.hp);
  if (/^\d+$/.test(expr)) return Number(expr);
  return rollDice(expr.replace(/\+mod$/i, ""), rng).total + (/\+mod$/i.test(expr) ? mod : 0);
}

function healCombatant(combatId: string, targetId: string, amount: number, ctx: ApplyBeatCtx): number {
  const combat = getCombat(combatId);
  const who = combat?.combatants.find((c) => c.id === targetId);
  if (!who || amount <= 0) return who?.hp ?? 0;
  let hp = Math.min(who.maxHp, who.hp + amount);
  if (who.isPc && ctx.db) {
    try {
      const sheet: any = updateCharacterHp(ctx.db, who.id, amount);
      if (typeof sheet?.currentHp === "number") hp = sheet.currentHp;
    } catch { /* ally without sheet */ }
  }
  combatSetHp(combatId, who.id, hp);
  return hp;
}

/** Public HP word for a foe (players never see a monster's exact HP). */
const hpWord = (hp: number, max: number) => (hp <= 0 ? "down" : hp <= max / 2 ? "bloodied" : "still standing");

/** One spell attack, or one roll per beam (Eldritch Blast). A miss still splashes when the spell says so (Acid Arrow). */
function spellAttackVolley(
  combatId: string,
  target: { id: string; hp: number; conditions?: string[]; isPc?: boolean },
  spell: { textMarkdown?: string },
  mech: { attack?: string | null; damageType?: string | null },
  dmgExpr: string,
  bonus: number,
  ac: number,
  mode: "normal" | "advantage" | "disadvantage",
  dist: number,
  beams: number,
  ctx: ApplyBeatCtx,
  attackerId?: string,
): { hit: boolean; crit: boolean; damage: number; roll: number; hp: number } {
  const rng = ctx.rng ?? Math.random;
  const meleeClose = mech.attack !== "ranged" && dist <= 5;
  const cond = (target.conditions ?? []).map((c) => String(c).toLowerCase());
  const unconscious = cond.includes("unconscious");
  const paralyzed = cond.includes("paralyzed");
  const splash = /on a miss[\s\S]{0,200}half/i.test(spell.textMarkdown ?? "");
  let damage = 0;
  let hits = 0;
  let crit = false;
  let roll = 0;
  for (let i = 0; i < Math.max(1, beams); i++) {
    const r = rollD20(bonus, mode, rng);
    const total = r.total + (attackerId ? d4Mod(combatId, attackerId, rng) : 0);
    roll = total;
    const hit = r.nat20 || (!r.nat1 && total >= ac);
    const isCrit = Boolean(r.nat20) || meleeAutoCrit({ hit, ranged: !meleeClose, distFt: dist, unconscious, paralyzed });
    if (!hit) {
      if (splash && /^\d+d\d+/.test(dmgExpr)) {
        const full = rollDice(dmgExpr, rng).total;
        damage += spellAdjusted(combatId, target, Math.floor(full / 2), mech.damageType, ctx, attackerId);
      }
      continue;
    }
    hits += 1;
    if (isCrit) crit = true;
    const expr = isCrit ? dmgExpr.replace(/(\d*)d(\d+)/gi, (_m, n, s) => `${(Number(n) || 1) * 2}d${s}`) : dmgExpr;
    const rolled = /^\d+d\d+/.test(expr) ? rollDice(expr, rng).total : 0;
    damage += spellAdjusted(combatId, target, rolled, mech.damageType, ctx, attackerId);
  }
  const hp = damage > 0 ? applyDamageTo(combatId, target.id, damage, { ...ctx, crit: crit || ctx.crit }, null) : target.hp;
  return { hit: hits > 0, crit, damage, roll, hp };
}

function pcExhaustion(ctx: ApplyBeatCtx, combatant: { id: string; isPc?: boolean }): number {
  if (!combatant.isPc || !ctx.db) return 0;
  try {
    return Math.max(0, Math.floor(Number(getCharacter(ctx.db, combatant.id)?.sheet?.exhaustion ?? 0)));
  } catch {
    return 0;
  }
}

function creatureTypeOf(ctx: ApplyBeatCtx, combatant: { monsterSlug?: string | null }): string {
  if (!combatant.monsterSlug || !ctx.registry || !ctx.catalogId) return "";
  const mon = entityBySlug(ctx.registry, ctx.catalogId, "monster", combatant.monsterSlug);
  return String(mon?.data?.type ?? "");
}

/** After a melee hit, offer Divine Smite or Touch of Death on the same prompt the table already uses. */
function offerSmiteOrTouch(combatId: string, actor: { id: string; name: string; characterId?: string | null }, target: { id: string; monsterSlug?: string | null }, intentId: string, crit: boolean, ctx: ApplyBeatCtx) {
  const st = plans.get(combatId);
  if (!st || !ctx.db || !ctx.registry) return;
  if (st.reactions.some((r) => r.triggerIntentId === intentId && (r.kind === "divine_smite" || r.kind === "touch_of_death"))) return;
  let ch;
  try {
    ch = getCharacter(ctx.db, actor.id);
  } catch {
    return;
  }
  if (!ch) return;
  const sheet = ch.sheet as any;
  const classes: Array<{ slug: string; level: number }> = sheet.classes?.length ? sheet.classes : [{ slug: sheet.classSlug, level: sheet.level ?? 1 }];
  const paladin = classes.find((c) => c.slug === "paladin" && c.level >= 2);
  const cleric = classes.find((c) => c.slug === "cleric");
  const kind = creatureTypeOf(ctx, target);
  const undead = isUndeadOrFiend(kind);
  if (paladin) {
    try {
      const sb = spellbookContext(ctx.registry, ch as any);
      const slot = lowestSlotLevel(slotsRemaining(sb.profile, sb.state).slots);
      if (slot) {
        const dice = smiteDice(slot, { undeadOrFiend: undead, crit });
        st.reactions.push({
          id: randomUUID(),
          kind: "divine_smite",
          reactorId: actor.id,
          reactorName: actor.name,
          triggerIntentId: intentId,
          triggerName: actor.name,
          targetId: target.id,
          status: "pending",
          summary: `Spend a ${slot}${slot === 1 ? "st" : slot === 2 ? "nd" : slot === 3 ? "rd" : "th"}-level slot for ${dice.count}d8 radiant${undead ? " (undead or fiend)" : ""}${crit ? ", dice doubled" : ""}`,
          slotLevel: slot,
          crit,
          extraDie: undead,
        });
      }
    } catch { /* no spellbook */ }
  }
  const sub = String(sheet.subclassSlug ?? "");
  if (cleric && cleric.level >= 2 && (sub === "death-domain" || sub === "death")) {
    const pools = syncClassResources(sheet);
    if (pools.channelDivinity.used < pools.channelDivinity.max) {
      const n = touchOfDeathDamage(cleric.level);
      st.reactions.push({
        id: randomUUID(),
        kind: "touch_of_death",
        reactorId: actor.id,
        reactorName: actor.name,
        triggerIntentId: intentId,
        triggerName: actor.name,
        targetId: target.id,
        status: "pending",
        summary: `Touch of Death: ${n} necrotic (Channel Divinity)`,
        slotLevel: cleric.level,
      });
    }
  }
  if (st.reactions.some((r) => r.triggerIntentId === intentId && r.status === "pending")) plans.set(combatId, st);
}

function applyBeat(combatId: string, beat: ResolveBeat, ctx: ApplyBeatCtx): ResolveBeat {
  const st = plans.get(combatId);
  const intent = st?.intents.find((i) => i.id === beat.intentId);
  const rng = ctx.rng ?? Math.random;
  if (!intent) return { ...beat, outcome: "skip", summary: `${beat.label} (no intent)` };
  const actor = getCombat(combatId)?.combatants.find((c) => c.id === intent.combatantId);
  // A creature dropped earlier in the montage doesn't get to act.
  if (!actor || actor.hp <= 0) return { ...beat, outcome: "skip", summary: `${intent.name} is down — no action` };
  if ((actor.conditions ?? []).some((c) => c.toLowerCase() === "surprised")) {
    mutateCombat(combatId, (s) => removeCondition(s, actor.id, "surprised"));
    if (intent.kind !== "other") return { ...beat, outcome: "skip", summary: `${intent.name} is surprised and can't move or act` };
  }
  if ((actor.conditions ?? []).some((c) => c.toLowerCase() === "turned") && intent.kind !== "dash" && intent.kind !== "disengage" && intent.kind !== "move") {
    return { ...beat, outcome: "skip", summary: `${intent.name} is turned and can only flee` };
  }
  const fx = (list: CombatFx[]) => {
    try {
      ctx.fx?.(list);
    } catch { /* fx are cosmetic */ }
  };

  if (intent.kind === "move" || intent.kind === "dash" || intent.kind === "disengage") {
    let mv = applyMove(combatId, intent, intent.kind, ctx);
    // Phone plan without a drawn path: "move toward <target>" closes to 5 ft (Dash doubles the budget).
    if (!mv.movedFt && (!intent.path || intent.path.length < 2) && intent.targetId) {
      const tk = tokensOf(combatId, intent.combatantId, intent.targetId, ctx);
      if (tk?.actor && tk.target && edgeDistFt(tk.actor, tk.target) > 5) {
        const who = getCombat(combatId)?.combatants.find((c) => c.id === intent.combatantId);
        const speed = grappleMoveFt({
          speedFt: tk.actor.speedFt ?? 30,
          grappled: (who?.conditions ?? []).some((c) => c.toLowerCase() === "grappled") && !intent.forced,
          dragging: Boolean(who?.grappling),
        });
        const left = Math.max(0, (intent.kind === "dash" ? speed * 2 : speed) - (tk.actor.movedFt ?? 0));
        const dest = stepToward(tk.m, tk.actor, { x: tk.target.x, y: tk.target.y }, left);
        if (dest.x !== tk.actor.x || dest.y !== tk.actor.y) mv = applyMove(combatId, { ...intent, path: [{ x: tk.actor.x, y: tk.actor.y }, dest] }, intent.kind, ctx);
      }
    }
    const what = intent.kind === "dash" ? "dashes" : intent.kind === "disengage" ? "disengages" : "moves";
    return { ...beat, outcome: "hit", summary: `${intent.name} ${what}${mv.movedFt ? ` ${mv.movedFt} ft` : mv.note ? ` (${mv.note})` : ""}` };
  }
  if (intent.kind === "dodge") return { ...beat, outcome: "hit", summary: `${intent.name} takes the Dodge action — attacks against them have Disadvantage this round` };
  if (intent.kind === "item") {
    // Drink (or feed an ally) a Potion of Healing from the pack: 2d4 + 2 (SRD).
    const targetId = intent.targetId && getCombat(combatId)?.combatants.some((c) => c.id === intent.targetId && c.isPc) ? intent.targetId : intent.combatantId;
    const ch = actor.isPc && ctx.db ? getCharacter(ctx.db, actor.id) : null;
    const inv: any[] = ((ch?.sheet as any)?.inventory ?? []) as any[];
    const want = String(intent.itemName ?? "").toLowerCase();
    const potion = inv.find((i) => /potion/.test(String(i.slug)) && (!want || String(i.slug).replace(/-/g, " ").includes(want.replace(/^potion of /, ""))) ) ?? inv.find((i) => /potion-of-healing/.test(String(i.slug)));
    if (!potion) return { ...beat, outcome: "skip", summary: `${intent.name} reaches for ${intent.itemName || "a potion"} — but has none` };
    const greater = /greater/.test(potion.slug) ? "4d4+4" : /superior/.test(potion.slug) ? "8d4+8" : /supreme/.test(potion.slug) ? "10d4+20" : "2d4+2";
    const amount = rollDice(greater, rng).total;
    try {
      characterTakeItem(ctx.db!, actor.id, potion.slug, 1);
    } catch { /* already gone */ }
    const hp = healCombatant(combatId, targetId, amount, ctx);
    const tname = getCombat(combatId)?.combatants.find((c) => c.id === targetId)?.name ?? intent.name;
    return { ...beat, outcome: "hit", heal: amount, targetId, targetName: tname, summary: `${intent.name} ${targetId === intent.combatantId ? "drinks" : `pours down ${tname}'s throat`} a potion — ${tname} heals ${amount} (HP ${hp})` };
  }
  if (intent.kind === "hide") {
    mutateCombat(combatId, (s) => applyCondition(s, actor.id, "hidden"));
    return { ...beat, outcome: "hit", summary: `${intent.name} hides` };
  }
  if (intent.kind === "ready" && (intent.spellSlug || !intent.targetId)) {
    if (intent.spellSlug && actor.isPc && ctx.db && ctx.registry) {
      try {
        const before: any = getCharacter(ctx.db, actor.id)?.sheet ?? {};
        if (before.spellbook?.concentration?.slug && before.spellbook.concentration.slug !== intent.spellSlug) {
          endConcentration(ctx.db, ctx.registry, actor.id, st?.sessionId ?? null);
        }
        const readySpell = spellbookContext(ctx.registry, getCharacter(ctx.db, actor.id) as any).spells.get(intent.spellSlug);
        if (readySpell) gateTurnSpell(combatId, actor.id, readySpell, ctx);
        castFromSpellbook(ctx.db, ctx.registry, actor.id, { slug: intent.spellSlug, sessionId: st?.sessionId ?? null });
        if (readySpell) rememberTurnSpell(combatId, actor.id, readySpell);
        const held: any = getCharacter(ctx.db, actor.id)?.sheet ?? {};
        const book = held.spellbook ?? {};
        if (book.concentration?.slug !== intent.spellSlug) {
          saveSheet(ctx.db, actor.id, { ...held, spellbook: { ...book, concentration: { slug: intent.spellSlug, name: intent.label, level: Number(held.spellbook?.concentration?.level ?? 0) } } } as any);
        }
        mutateCombat(combatId, (s) => setReadied(s, actor.id, intent.spellSlug!));
      } catch (e: any) {
        return { ...beat, outcome: "skip", summary: `${intent.name} can't ready that: ${e?.message ?? "no slot"}` };
      }
    } else {
      mutateCombat(combatId, (s) => setReadied(s, actor.id, intent.label));
    }
    return { ...beat, outcome: "hit", summary: intent.spellSlug ? `${intent.name} readies ${intent.label} and concentrates until the trigger` : `${intent.name} holds a readied action — nothing triggered it` };
  }
  if (intent.kind === "help" || intent.kind === "other") {
    return { ...beat, outcome: "hit", summary: `${intent.name}: ${intent.label}` };
  }
  if (intent.kind === "attack" || intent.kind === "cast" || intent.kind === "ready") {
    // Move along the declared path first (or close in on the target), then strike.
    if (intent.path && intent.path.length >= 2 && intent.kind !== "ready") applyMove(combatId, intent, "move", ctx);
    // Area spell planned with the map preview: every creature in the shape (tactical-RPG-style), resolved by the engine.
    if (intent.kind === "cast" && intent.aoe && intent.aoe.shape !== "self" && intent.spellSlug && actor.isPc && ctx.db && ctx.registry) {
      try {
        const m = getActiveMap(ctx.db, stCampaign(combatId, ctx) ?? "");
        if (m) {
          const a = intent.aoe;
          const dir = a.toward ? Math.round((Math.atan2(a.toward.y - a.origin.y, a.toward.x - a.origin.x) * 180) / Math.PI) : 0;
          const tpl = { id: "aoe", shape: a.shape as any, sizeFt: a.sizeFt, ox: a.origin.x, oy: a.origin.y, dir };
          const cells = new Set(templateCells(m, tpl).map((k) => `${k.x},${k.y}`));
          const live = getCombat(combatId)?.combatants ?? [];
          const ids = m.tokens.filter((t) => t.combatantId && footprint(t).some((k) => cells.has(`${k.x},${k.y}`))).map((t) => t.combatantId!).filter((id) => live.some((c) => c.id === id && c.hp > 0));
          const r = resolveSpellTargets(combatId, actor.id, intent.spellSlug, ids, { ...ctx, sessionId: st?.sessionId ?? null, areaSpillover: true });
          return { ...beat, outcome: "hit", summary: `${intent.name} casts ${r.spell}: ${r.lines.join("; ")}`, dmSummary: r.dmLines.join("; ") };
        }
      } catch (e: any) {
        return { ...beat, outcome: "skip", summary: `${intent.name} can't cast that: ${(e?.errors ?? [e?.message]).join("; ")}` };
      }
    }
    const targetId = intent.targetId;
    if (!targetId) return { ...beat, outcome: "skip", summary: `${intent.name}: ${intent.label} — no target picked` };
    const target = getCombat(combatId)?.combatants.find((c) => c.id === targetId);
    const dying = Boolean(target && target.hp <= 0 && target.isPc && (target.conditions ?? []).some((c) => c.toLowerCase() === "unconscious"));
    if (!target || (target.hp <= 0 && !dying)) return { ...beat, outcome: "skip", targetId, targetName: target?.name ?? intent.targetName ?? null, summary: `${intent.name}'s ${intent.kind === "cast" ? "spell" : "attack"} — ${target?.name ?? "the target"} is already down` };

    // Spell: attack roll or saving throw from the caster's spellbook; the slot is spent.
    if (intent.kind === "cast" && intent.spellSlug && actor.isPc && ctx.db && ctx.registry) {
      const ch = getCharacter(ctx.db, actor.id);
      if (ch) {
        const sb = spellbookContext(ctx.registry, ch as any);
        const spell = sb.spells.get(intent.spellSlug);
        if (spell) {
          const rng5 = parseRange(spell.data?.range);
          const close = approach(combatId, intent, Math.max(5, rng5.long), ctx);
          const tk = tokensOf(combatId, actor.id, targetId, ctx);
          const dist = tk?.actor && tk.target ? edgeDistFt(tk.actor, tk.target) : 0;
          const ignoreRange = Boolean((ch.sheet as any)?.dmIgnoreRange);
          const ignoreLos = Boolean((ch.sheet as any)?.dmIgnoreLos);
          if (tk?.actor && tk.target && rng5.long > 0 && dist > rng5.long && !ignoreRange) return { ...beat, outcome: "skip", targetId, targetName: target.name, summary: `${intent.name}'s ${spell.name} — ${target.name} is out of range (${dist} ft)` };
          const cmap = getActiveMap(ctx.db, stCampaign(combatId, ctx) ?? "");
          if (tk?.actor && tk.target && cmap && !ignoreLos && !hasLineOfSight3d(cmap, { x: tk.actor.x, y: tk.actor.y, z: tk.actor.elevationFt ?? 0 }, { x: tk.target.x, y: tk.target.y, z: tk.target.elevationFt ?? 0 })) {
            return { ...beat, outcome: "skip", targetId, targetName: target.name, summary: `${intent.name}'s ${spell.name} — ${target.name} is out of sight` };
          }
          try {
            const r = resolveSpellTargets(combatId, actor.id, spell.slug, [targetId], { ...ctx, sessionId: st?.sessionId ?? null, choice: intent.choice ?? null, distFt: dist });
            const summary = `${r.lines.join("; ")}${close ? ` (${close})` : ""}`;
            const miss = /miss|total cover/i.test(summary) && !/hits|splashes|fails the save/i.test(summary);
            return { ...beat, outcome: miss ? "miss" : "hit", targetId, targetName: target.name, summary, dmSummary: r.dmLines.join("; "), ...(r.damage != null ? { damage: r.damage } : {}) };
          } catch (e: any) {
            return { ...beat, outcome: "skip", summary: `${intent.name} can't cast ${spell.name}: ${(e?.errors ?? [e?.message]).join("; ")}` };
          }
        }
      }
    }

    // Weapon attack (or a monster's stat-block attack).
    const tk0 = tokensOf(combatId, intent.combatantId, targetId, ctx);
    const dist0 = tk0?.actor && tk0.target ? edgeDistFt(tk0.actor, tk0.target) : 5;
    // A melee weapon when the target is within a move + reach, else a ranged one if the attacker has it.
    const speed0 = (tk0?.actor?.speedFt ?? actor.speedFt ?? 30) - (tk0?.actor?.movedFt ?? 0);
    const atk = attackBonusOf(combatId, intent.combatantId, ctx, { distFt: dist0 > speed0 + 5 ? dist0 : 5, weapon: intent.itemName });
    const ranged = atk.ranged;
    const rng5 = ranged ? parseRange(atk.range) : { normal: atk.reachFt, long: atk.reachFt };
    const close = intent.kind === "ready" ? "" : approach(combatId, intent, ranged ? rng5.normal : rng5.long, ctx);
    const tk = tokensOf(combatId, intent.combatantId, targetId, ctx);
    const dist = tk?.actor && tk.target ? edgeDistFt(tk.actor, tk.target) : 0;
    if (tk?.actor && tk.target && dist > rng5.long) {
      return { ...beat, outcome: "skip", targetId, targetName: target.name, summary: `${intent.name} can't reach ${target.name} this round${close ? ` (${close})` : ""} — ${dist} ft away` };
    }
    const md = withHouseAttack(intent.combatantId, targetId, attackMode(combatId, intent.combatantId, targetId, ranged, dist), ctx);
    let mode = md.mode;
    const why = [...md.why];
    if (pcExhaustion(ctx, actor) >= 3) {
      mode = mode === "advantage" ? "normal" : "disadvantage";
      why.push("exhaustion");
    }
    if (ranged && dist > rng5.normal) mode = mode === "advantage" ? "normal" : "disadvantage";
    const cv = coverOnAttack(combatId, intent.combatantId, targetId, ctx);
    if (cv.cover === "total") return { ...beat, outcome: "miss", targetId, targetName: target.name, summary: `${intent.name} can't hit ${target.name} — total cover` };
    const ac = acOf(combatId, targetId, ctx) + shieldAcBonus(combatId, targetId) + cv.ac;
    const roll0 = rollD20(atk.bonus, mode, rng);
    const roll = { ...roll0, total: roll0.total + d4Mod(combatId, intent.combatantId, rng) };
    consumeHelpAfterAttack(combatId, intent.combatantId, targetId, ctx);
    const cond = (target.conditions ?? []).map((c) => String(c).toLowerCase());
    const hit = roll.nat20 || (!roll.nat1 && roll.total >= ac);
    const crit = Boolean(roll.nat20) || meleeAutoCrit({ hit, ranged, distFt: dist, unconscious: cond.includes("unconscious"), paralyzed: cond.includes("paralyzed") });
    fx([attackFx({ attackerId: actor.id, attackerName: actor.name, targetId, targetName: target.name, hit, crit, isPc: target.isPc })]);
    if (!actor.isPc && ctx.barks !== false && rng() < 0.6) {
      fx([{ id: `bark-${beat.intentId}`, kind: "bark", attackerId: actor.id, attackerName: actor.name, targetId: actor.id, targetName: actor.name, text: barkFor({ name: actor.name, slug: actor.monsterSlug, moment: "attack", seed: Math.floor(rng() * 1000) }), at: now() }]);
    }
    const modeTxt = mode !== "normal" ? ` with ${mode === "advantage" ? "Advantage" : "Disadvantage"}${why.length ? ` (${why.join(", ")})` : ""}` : "";
    const weapon = atk.label && atk.label !== "attack" ? atk.label : "attack";
    const wasHidden = (actor.conditions ?? []).some((c) => c.toLowerCase() === "hidden");
    const reveal = () => {
      if (wasHidden) mutateCombat(combatId, (s) => removeCondition(s, actor.id, "hidden"));
    };
    const attitude = (harmed: boolean) => {
      try {
        if (ctx.db && ctx.campaignId) noteAggression(ctx.db, ctx.campaignId, combatId, ctx.sessionId ?? st?.sessionId, targetId, { targeted: true, harmful: true, harmed, fromParty: Boolean(actor.isPc) || actor.side === "ally" });
      } catch { /* attitude is best-effort */ }
    };
    if (!hit) {
      reveal();
      attitude(false);
      return { ...beat, outcome: "miss", roll: roll.total, targetId, targetName: target.name, summary: `${intent.name}${close ? ` ${close} and` : ""} ${roll.nat1 ? "fumbles" : "misses"} ${target.name} (${weapon}: ${roll.total}${modeTxt})${wasHidden ? " — no longer hidden" : ""}`, dmSummary: `${weapon} vs AC ${ac}: ${roll.total} miss` };
    }
    const rolled = rollWeaponDamage(atk.damage, rng, crit);
    const silvered = /silver/i.test(atk.label ?? "");
    const magicalWeapon = /\+\d|\bmagic\b/i.test(atk.label ?? "");
    const weaponDef = profileFor(combatId, target, ctx, { type: atk.damageType, fromId: actor.id });
    const dmg = adjustedDamage(rolled, atk.damageType, weaponDef.profile, { attack: true, magical: magicalWeapon, silvered, ignoreResistance: weaponDef.ignore });
    const hitCtx = { ...ctx, crit, attackerId: actor.id };
    let hpLeft = applyDamageTo(combatId, targetId, dmg, hitCtx, null);
    let strikeNote = "";
    const striker = actor.isPc ? sheetOf(ctx, actor.id) : null;
    const strikeDice = striker ? divineStrikeDice(classLevelOf(striker, "cleric")) : 0;
    if (strikeDice && (striker.subclassSlug === "death-domain" || striker.subclassSlug === "death") && !divineStrikeUsed(combatId, actor.id)) {
      markDivineStrike(combatId, actor.id);
      const extra = Array.from({ length: strikeDice * (crit ? 2 : 1) }, () => rollDice("1d8", rng).total).reduce((a, b) => a + b, 0);
      const strikeDef = profileFor(combatId, target, ctx, { type: "necrotic", fromId: actor.id });
      const dealt = adjustedDamage(extra, "necrotic", strikeDef.profile, { attack: true, ignoreResistance: false });
      hpLeft = applyDamageTo(combatId, targetId, dealt, hitCtx, null);
      strikeNote = ` + Divine Strike ${dealt} necrotic`;
    }
    reveal();
    attitude(dmg > 0);
    if (!target.isPc && hpLeft <= 0 && ctx.barks !== false) {
      fx([{ id: `bark-d-${beat.intentId}`, kind: "bark", targetId, targetName: target.name, text: barkFor({ name: target.name, slug: target.monsterSlug, moment: "death", seed: Math.floor(rng() * 1000) }), at: now() }]);
    }
    const dtype = atk.damageType ? ` ${atk.damageType}` : "";
    if (!ranged && actor.isPc) offerSmiteOrTouch(combatId, actor, target, beat.intentId, crit, ctx);
    return {
      ...beat,
      outcome: "hit",
      roll: roll.total,
      damage: dmg,
      crit,
      targetId,
      targetName: target.name,
      summary: `${intent.name}${close ? ` ${close} and` : ""} ${crit ? "CRITS" : "hits"} ${target.name} (${weapon}: ${roll.total}${modeTxt}) — ${dmg}${dtype} damage${strikeNote}${target.isPc ? ` (HP ${hpLeft})` : `, ${hpWord(hpLeft, target.maxHp)}`}${wasHidden ? " — no longer hidden" : ""}`,
      dmSummary: `${weapon} vs AC ${ac}: ${roll.total} hit${crit ? " (crit)" : ""} — ${dmg}${dtype} (HP ${hpLeft}/${target.maxHp})`,
    };
  }
  return { ...beat, outcome: "hit", summary: `${intent.name}: ${intent.label}` };
}

export function clearSimPlan(combatId: string) {
  clearTimer(combatId);
  plans.delete(combatId);
}

/** Reveal a stealthed intent (Perception / magic / after resolve). */
export function revealStealth(combatId: string, intentId: string): SimultaneousState {
  const st = plans.get(combatId);
  if (!st) throw new Error("No planning window");
  const it = st.intents.find((i) => i.id === intentId);
  if (it) {
    it.stealth = false;
    it.updatedAt = now();
  }
  st.updatedAt = now();
  plans.set(combatId, st);
  announce(st.campaignId, st);
  return st;
}

// ─── Monster AI planner + reactions + hazard persistence ───────────────────


function tokenForCombatant(m: BattleMap, c: { id: string; name: string; isPc?: boolean }) {
  return m.tokens.find((t) => t.combatantId === c.id) ?? m.tokens.find((t) => t.name === c.name) ?? null;
}

function planToIntent(
  plan: Plan,
  combatantId: string,
  tok: { x: number; y: number },
  combatants: { id: string; name: string }[],
  map: BattleMap,
): UpsertIntentInput {
  const kindMap: Record<string, IntentKind> = {
    attack: "attack",
    ranged: "attack",
    dash: "dash",
    flee: "disengage",
    surrender: "other",
    parley: "other",
    hold: "ready",
    take_cover: "move",
  };
  const path: IntentPoint[] = [{ x: tok.x, y: tok.y }];
  if (plan.moved && (plan.moveTo.x !== tok.x || plan.moveTo.y !== tok.y)) {
    path.push({ x: plan.moveTo.x, y: plan.moveTo.y });
  } else if (plan.target) {
    path.push(path[0]!);
  }
  // Planner returns map token ids; intents use combatant ids for downstream resolve/reactions.
  let targetId: string | null = plan.target?.id ?? null;
  let targetName: string | null = plan.target?.name ?? null;
  if (plan.target) {
    const byToken = combatants.find((c) => tokenForCombatant(map, c)?.id === plan.target!.id);
    const byName = combatants.find((c) => c.name === plan.target!.name);
    const hit = byToken ?? byName ?? combatants.find((c) => c.id === plan.target!.id);
    if (hit) {
      targetId = hit.id;
      targetName = hit.name;
    }
  }
  return {
    combatantId,
    name: plan.name,
    isPc: false,
    kind: kindMap[plan.intent] ?? "other",
    label: plan.attack ? `${plan.attack}${targetName ? ` → ${targetName}` : ""}` : plan.text.slice(0, 60),
    path,
    targetId,
    targetName,
    stealth: false,
    locked: true, // monsters auto-lock
  };
}

/** Token ids of living PC combatants — the only valid monster targets in a tracked fight. */
export function combatFoeTokenIds(m: BattleMap, combatants: { id: string; name: string; isPc?: boolean; hp: number; side?: "ally" | "enemy" }[]): string[] {
  const ids: string[] = [];
  for (const c of combatants) {
    if (!c.isPc || c.hp <= 0 || c.side === "enemy") continue;
    const tok = tokenForCombatant(m, c);
    if (tok) ids.push(tok.id);
  }
  return ids;
}

/** Who this creature may plan against. Ally NPCs strike enemies, never the party. */
export function foeTokenIdsFor(
  m: BattleMap,
  actor: MapToken,
  combatants: { id: string; name: string; isPc?: boolean; hp: number; side?: "ally" | "enemy" }[],
): string[] {
  const actorCombatant = combatants.find((c) => c.id === actor.combatantId);
  const mine = actor.side === "ally" || actor.side === "enemy" ? actor.side : actorCombatant?.side === "ally" || actorCombatant?.side === "enemy" ? actorCombatant.side : tokenFightSide(actor);
  const ids: string[] = [];
  for (const c of combatants) {
    if (c.hp <= 0) continue;
    const tok = tokenForCombatant(m, c);
    if (!tok || tok.id === actor.id) continue;
    const their = c.isPc ? "ally" : tok.side === "ally" || tok.side === "enemy" ? tok.side : c.side === "ally" || c.side === "enemy" ? c.side : tokenFightSide(tok);
    if (their !== mine) ids.push(tok.id);
  }
  return ids;
}

export type FillMonstersResult = { state: SimultaneousState; filled: number; skippedLocked: number };

/**
 * Auto-fill monster intents each planning round using the smarter-enemies planTurn planner
 * (dry-run: does not move tokens yet — resolve / classic turns apply movement).
 * Idempotent: already-locked monster intents are left alone (no 400).
 */
export function fillMonsterIntents(combatId: string, ctx: Pick<WorldCtx, "db" | "campaignId" | "registry" | "catalogId"> & { seed?: number }): FillMonstersResult {
  const st = plans.get(combatId);
  if (!st) throw new Error("No planning window");
  if (st.phase !== "planning") throw new Error("Not in planning phase");
  const combat = getCombat(combatId);
  if (!combat) throw new Error("Combat not found");
  const m0 = getActiveMap(ctx.db, ctx.campaignId);
  if (!m0) return { state: st, filled: 0, skippedLocked: 0 };

  const m: BattleMap = { ...m0, tokens: m0.tokens.map((t) => ({ ...t })) };
  const w = structuredClone(worldFromMap(m, m.world));
  m.world = w;
  let filled = 0;
  let skippedLocked = 0;
  for (const c of combat.combatants) {
    if (c.isPc || c.hp <= 0) continue;
    const existing = plans.get(combatId)!.intents.find((i) => i.combatantId === c.id);
    if (existing?.locked) {
      skippedLocked += 1;
      continue;
    }
    const tok = tokenForCombatant(m, c);
    if (!tok) continue;
    const data = monsterData(ctx, tok);
    w.minds[tok.id] ??= mindFor(tok, data);
    const concentrating = m.templates.filter((t) => t.casterId).map((t) => m.tokens.find((x) => x.characterId === t.casterId || x.id === t.casterId)?.id ?? "").filter(Boolean);
    const plan = planTurn(m, w, tok.id, {
      profile: (t) => combatProfile(t, t.id === tok.id ? data : monsterData(ctx, t)),
      concentrating,
      foeTokenIds: foeTokenIdsFor(m, tok, combat.combatants),
      seed: (ctx.seed ?? m.seed ?? 1) + combat.round * 101 + c.initiative,
    });
    upsertIntent(combatId, planToIntent(plan, c.id, tok, combat.combatants, m));
    filled += 1;
  }
  return { state: plans.get(combatId)!, filled, skippedLocked };
}

/** Adjacent (reach ~5 ft) for opportunity attacks. */
function inReach(a: { x: number; y: number }, b: { x: number; y: number }, reachFt = 5) {
  return gridDistanceFt(a, b) <= reachFt;
}

/**
 * Build Shield + Opportunity Attack offers for the reaction window.
 * OA: a move/dash path leaves reach of an enemy who still has a reaction (Disengage skips OA).
 * Shield: a PC targeted by an attack/cast can spend reaction to cast Shield (DM may override).
 */
export function buildReactions(combatId: string, ctx?: { db?: any; campaignId?: string; hasShield?: (combatantId: string) => boolean }): SimReaction[] {
  const st = plans.get(combatId);
  const combat = getCombat(combatId);
  if (!st || !combat) return [];
  let m: BattleMap | null = null;
  try {
    m = ctx?.db && ctx.campaignId ? getActiveMap(ctx.db, ctx.campaignId) : null;
  } catch {
    m = null;
  }
  const reactions: SimReaction[] = [];
  const shieldOffered = new Set<string>();
  const tokenPos = (id: string) => {
    const c = combat.combatants.find((x) => x.id === id);
    const t = m && c ? tokenForCombatant(m, c) : null;
    return t ? { x: t.x, y: t.y } : null;
  };

  for (const it of st.intents) {
    // Opportunity attacks
    if ((it.kind === "move" || it.kind === "dash") && it.path.length >= 2 && m) {
      const start = it.path[0]!;
      const end = it.path[it.path.length - 1]!;
      for (const enemy of combat.combatants) {
        if (enemy.id === it.combatantId || enemy.hp <= 0) continue;
        // Enemy of mover: PC vs monster (and vice versa)
        const mover = combat.combatants.find((c) => c.id === it.combatantId);
        if (!mover) continue;
        if (Boolean(mover.isPc) === Boolean(enemy.isPc)) continue;
        const ep = tokenPos(enemy.id);
        if (!ep) continue;
        const wasIn = inReach(start, ep);
        const stillIn = inReach(end, ep);
        if (movementProvokes({ voluntary: true, forced: Boolean(it.forced), leavesReach: wasIn && !stillIn })) {
          const spend = canSpend(combat, enemy.id, "reaction");
          if (!spend.ok) continue;
          reactions.push({
            id: randomUUID(),
            kind: "opportunity_attack",
            reactorId: enemy.id,
            reactorName: enemy.name,
            triggerIntentId: it.id,
            triggerName: it.name,
            targetId: it.combatantId,
            status: "pending",
            summary: `${enemy.name} may make an Opportunity Attack as ${it.name} leaves their reach`,
          });
        }
      }
    }

    if (it.kind === "cast" && ctx?.db) {
      for (const pc of combat.combatants) {
        if (!pc.isPc || pc.id === it.combatantId || pc.hp <= 0) continue;
        if (!canSpend(combat, pc.id, "reaction").ok) continue;
        try {
          const known = ((getCharacter(ctx.db, pc.id)?.sheet as any)?.spellbook?.prepared ?? []) as string[];
          if (!known.includes("counterspell")) continue;
        } catch { continue; }
        const a = tokenPos(pc.id);
        const b = tokenPos(it.combatantId);
        if (a && b && gridDistanceFt(a, b) > 60) continue;
        reactions.push({
          id: randomUUID(),
          kind: "counterspell",
          reactorId: pc.id,
          reactorName: pc.name,
          triggerIntentId: it.id,
          triggerName: it.name,
          targetId: it.combatantId,
          status: "pending",
          summary: `${pc.name} may cast Counterspell against ${it.name}'s ${it.label}`,
        });
      }
    }

    // Shield — only when this creature is targeted by an attack or by Magic Missile, never by its own spell.
    const missile = it.kind === "cast" && (it.spellSlug === "magic-missile" || /magic missile/i.test(it.label));
    if ((it.kind === "attack" || missile) && it.targetId && it.targetId !== it.combatantId) {
      const target = combat.combatants.find((c) => c.id === it.targetId);
      if (!target?.isPc || target.hp <= 0) continue;
      const spend = canSpend(combat, target.id, "reaction");
      if (!spend.ok) continue;
      const allow = ctx?.hasShield ? ctx.hasShield(target.id) : true; // default offer; UI can skip
      if (!allow) continue;
      // One reaction per round: a second dart or swing does not offer Shield again.
      if (shieldOffered.has(target.id)) continue;
      shieldOffered.add(target.id);
      reactions.push({
        id: randomUUID(),
        kind: "shield",
        reactorId: target.id,
        reactorName: target.name,
        triggerIntentId: it.id,
        triggerName: it.name,
        targetId: target.id,
        status: "pending",
        summary: `${target.name} may cast Shield as a reaction against ${it.name}'s ${it.label}`,
      });
    }
  }

  const offeredReady = new Set<string>();
  for (const pc of combat.combatants) {
    if (!pc.readied || pc.hp <= 0 || offeredReady.has(pc.id)) continue;
    if (!canSpend(combat, pc.id, "reaction").ok) continue;
    const trigger = st.intents.find((it) => it.combatantId !== pc.id);
    if (!trigger) continue;
    offeredReady.add(pc.id);
    reactions.push({
      id: randomUUID(),
      kind: "readied",
      reactorId: pc.id,
      reactorName: pc.name,
      triggerIntentId: trigger.id,
      triggerName: trigger.name,
      targetId: trigger.combatantId,
      status: "pending",
      summary: `${pc.name} may take their readied action (${pc.readied})`,
    });
  }

  st.reactions = reactions;
  st.updatedAt = now();
  plans.set(combatId, st);
  announce(st.campaignId, st);
  return reactions;
}

function applyOnHitChoice(combatId: string, r: SimReaction, ctx: ApplyBeatCtx): string {
  if (!ctx.db || !ctx.registry || !r.targetId) return r.summary;
  const ch = getCharacter(ctx.db, r.reactorId);
  if (!ch) return `${r.reactorName} has no sheet`;
  if (r.kind === "divine_smite") {
    const slot = r.slotLevel ?? 1;
    try {
      const sb = spellbookContext(ctx.registry, ch as any);
      const left = slotsRemaining(sb.profile, sb.state).slots[String(slot)] ?? 0;
      if (left <= 0) return `${r.reactorName} has no ${slot}-level slot left`;
      const state = spendSpellSlot(sb.state, slot);
      saveSheet(ctx.db, ch.id, { ...ch.sheet, spellbook: state });
    } catch (e: any) {
      return `${r.reactorName} can't smite: ${e?.message ?? "no slot"}`;
    }
    const dice = smiteDice(slot, { undeadOrFiend: r.extraDie, crit: r.crit });
    const rolled = rollDice(`${dice.count}d8`, ctx.rng ?? Math.random).total;
    const hp = applyDamageTo(combatId, r.targetId, rolled, { ...ctx, attackerId: r.reactorId }, "radiant");
    return `${r.reactorName} smites for ${rolled} radiant (HP ${hp})`;
  }
  const sheet = ch.sheet as any;
  const pools = syncClassResources(sheet);
  const spent = spendChannelUse(pools);
  if (spent.error) return `${r.reactorName}: ${spent.error}`;
  saveSheet(ctx.db, ch.id, { ...ch.sheet, resources: spent.pools });
  const n = touchOfDeathDamage(r.slotLevel ?? Number(sheet.level ?? 1));
  const hp = applyDamageTo(combatId, r.targetId, n, { ...ctx, attackerId: r.reactorId, channelDamage: true }, "necrotic");
  return `${r.reactorName} touches death for ${n} necrotic (HP ${hp})`;
}

export function resolveReaction(
  combatId: string,
  reactionId: string,
  decision: "taken" | "skipped" | "dm_override",
  ctx?: ApplyBeatCtx,
): SimultaneousState {
  const st = plans.get(combatId);
  if (!st) throw new Error("No planning window");
  const r = st.reactions.find((x) => x.id === reactionId);
  if (!r) throw new Error("Reaction not found");
  r.status = decision;
  if (r.kind === "divine_smite" || r.kind === "touch_of_death") {
    if ((decision === "taken" || decision === "dm_override") && ctx) r.summary = applyOnHitChoice(combatId, r, ctx);
    st.updatedAt = now();
    plans.set(combatId, st);
    announce(st.campaignId, st);
    return st;
  }
  if (decision === "taken" || decision === "dm_override") {
    const reactor = getCombat(combatId)?.combatants.find((c) => c.id === r.reactorId);
    if ((reactor?.conditions ?? []).some((c) => c.toLowerCase() === "turned")) {
      r.status = "skipped";
      r.summary = `${r.reactorName} is turned and can't take a reaction`;
      st.updatedAt = now();
      plans.set(combatId, st);
      return st;
    }
    if ((reactor?.conditions ?? []).some((c) => c.toLowerCase() === "surprised")) {
      r.summary = `${r.reactorName} is surprised and can't take a reaction yet`;
      st.updatedAt = now();
      plans.set(combatId, st);
      return st;
    }
    if (r.kind === "opportunity_attack" && ctx?.db) {
      const sheet = sheetOf(ctx, r.reactorId);
      if (sheet?.subclassSlug === "oath-of-vengeance" && classLevelOf(sheet, "paladin") >= 7) {
        const extra = relentlessMoveFt(reactor?.speedFt ?? 30);
        r.summary = `${r.summary} Relentless Avenger: move up to ${extra} ft as part of this reaction; it does not provoke.`;
      }
    }
    if (r.kind === "readied") {
      if (ctx && r.targetId) {
        const out = releaseReadied(combatId, r.reactorId, r.targetId, ctx);
        r.summary = out.summary;
        if (!out.ok) r.status = "skipped";
      } else {
        r.summary = `${r.reactorName} takes the readied action`;
        try { mutateCombat(combatId, (s) => spendEconomy(s, r.reactorId, "reaction", "ready")); } catch { /* best-effort */ }
        mutateCombat(combatId, (s) => setReadied(s, r.reactorId, null));
      }
      st.updatedAt = now();
      plans.set(combatId, st);
      announce(st.campaignId, st);
      return st;
    }
    const slotSpell = r.kind === "shield" ? "shield" : r.kind === "counterspell" ? "counterspell" : null;
    if (slotSpell && ctx?.db && ctx.registry) {
      try {
        castFromSpellbook(ctx.db, ctx.registry, r.reactorId, { slug: slotSpell, sessionId: st.sessionId });
      } catch (e: any) {
        r.status = "skipped";
        r.summary = `${r.reactorName} can't cast ${slotSpell}: ${e?.message ?? "no slot"}`;
        st.updatedAt = now();
        plans.set(combatId, st);
        return st;
      }
    }
    if (r.kind === "counterspell" && r.targetId && ctx?.db && ctx.registry) {
      try {
        const reactor = getCharacter(ctx.db, r.reactorId);
        const dc = reactor ? spellbookContext(ctx.registry, reactor as any).profile.saveDC ?? 10 : 10;
        armCounterspell({ combatId, casterId: r.targetId, dc });
      } catch { /* the cast already failed above */ }
    }
    try {
      mutateCombat(combatId, (s) => spendEconomy(s, r.reactorId, "reaction", r.kind));
    } catch {
      /* economy best-effort */
    }
  }
  st.updatedAt = now();
  plans.set(combatId, st);
  announce(st.campaignId, st);
  return st;
}

/** Spend the reaction to release a readied spell. A broken concentration means the spell is already gone. */
export function releaseReadied(combatId: string, combatantId: string, targetId: string, ctx: ApplyBeatCtx): { ok: boolean; summary: string } {
  const who = getCombat(combatId)?.combatants.find((c) => c.id === combatantId);
  if (!who?.readied) return { ok: false, summary: `${who?.name ?? "They"} have nothing readied` };
  if ((who.conditions ?? []).some((c) => c.toLowerCase() === "surprised")) return { ok: false, summary: `${who.name} is surprised and can't take a reaction yet` };
  const combat = getCombat(combatId);
  if (combat && !canSpend(combat, combatantId, "reaction").ok) return { ok: false, summary: `${who.name} has no reaction left` };
  const slug = who.readied;
  if (who.isPc && ctx.db) {
    const holding = ((getCharacter(ctx.db, combatantId)?.sheet as any)?.spellbook?.concentration?.slug ?? null) as string | null;
    if (holding !== slug) {
      mutateCombat(combatId, (s) => setReadied(s, combatantId, null));
      return { ok: false, summary: `${who.name}'s readied spell is lost` };
    }
  }
  try {
    mutateCombat(combatId, (s) => spendEconomy(s, combatantId, "reaction", "ready"));
  } catch { /* economy best-effort */ }
  if (!ctx.db || !ctx.registry) return { ok: false, summary: `${who.name} holds ${slug}` };
  try {
    const r = resolveSpellTargets(combatId, combatantId, slug, [targetId], { ...ctx, skipSlot: true });
    mutateCombat(combatId, (s) => setReadied(s, combatantId, null));
    try { endConcentration(ctx.db, ctx.registry, combatantId, combat?.sessionId ?? null); } catch { /* already dropped */ }
    return { ok: true, summary: r.lines.join("; ") || `${who.name} releases ${slug}` };
  } catch (e: any) {
    return { ok: false, summary: e?.message ?? `${who.name} can't release that` };
  }
}

/**
 * Persist combo / hazard patch onto the live battle map world so players see steam, fire, etc.
 */
export function persistHazardsToMap(
  campaignId: string,
  db: any,
  hazards: { id: string; kind: string; cells: { x: number; y: number }[]; text?: string }[],
): { ok: boolean; reason?: string } {
  const m0 = getActiveMap(db, campaignId);
  if (!m0) return { ok: false, reason: "no active map" };
  const m: BattleMap = { ...m0, tokens: m0.tokens.map((t) => ({ ...t })) };
  const w = structuredClone(worldFromMap(m, m.world));
  m.world = w;

  for (const h of hazards) {
    if (!h.cells?.length) continue;
    if (h.kind === "fire") {
      for (const c of h.cells) {
        const k = `${c.x},${c.y}`;
        w.fire[k] = Math.max(w.fire[k] ?? 0, 3);
      }
      // Also keep a fire hazard marker for UI
      const existing = w.hazards.find((x) => x.id === h.id || (x.kind === "fire" && x.id.startsWith("combo-")));
      if (existing) {
        const keys = new Set(existing.cells.map((c) => `${c.x},${c.y}`));
        for (const c of h.cells) if (!keys.has(`${c.x},${c.y}`)) existing.cells.push(c);
      } else {
        w.hazards.push({ id: h.id || `combo-fire-${randomUUID().slice(0, 8)}`, kind: "fire" as any, cells: [...h.cells], text: h.text ?? "Fire", roundsLeft: 5 });
      }
      continue;
    }
    // Merge same-kind combo hazards by id or replace cells for same id
    const idx = w.hazards.findIndex((x) => x.id === h.id);
    if (idx >= 0) {
      w.hazards[idx] = { ...w.hazards[idx]!, kind: h.kind as any, cells: h.cells, text: h.text ?? w.hazards[idx]!.text, roundsLeft: w.hazards[idx]!.roundsLeft ?? 5 };
    } else {
      // Merge into existing same-kind if overlapping heavily
      const same = w.hazards.find((x) => x.kind === h.kind && h.kind !== "web");
      if (same && h.id.startsWith("combo-")) {
        const keys = new Set(same.cells.map((c) => `${c.x},${c.y}`));
        for (const c of h.cells) if (!keys.has(`${c.x},${c.y}`)) same.cells.push(c);
        if (h.text) same.text = h.text;
      } else {
        w.hazards.push({
          id: h.id || `combo-${h.kind}-${randomUUID().slice(0, 8)}`,
          kind: h.kind as any,
          cells: [...h.cells],
          text: h.text,
          roundsLeft: h.kind === "steam" || h.kind === "shock" ? 3 : 5,
        });
      }
    }
  }
  w.log.push({ round: w.round, text: `Combo effects applied: ${hazards.map((h) => h.kind).join(", ")}` });
  saveMap(db, { ...m, worldView: undefined }, "sim-combo");
  return { ok: true };
}


export type SpellTargetResult = { lines: string[]; dmLines: string[]; spell: string; cast: string | null; damage?: number };

function effectNames(res: SpellResolution): string[] {
  const names = [...res.conditions];
  if (res.tag && (res.group === "buff" || res.group === "save-condition") && !names.includes(res.tag)) names.push(res.tag);
  return names;
}

function grantEffects(combatId: string, casterId: string, targetId: string, res: SpellResolution, dc: number, opts: { conditions?: boolean; ongoing?: boolean } = {}, ctx?: ApplyBeatCtx) {
  const names = opts.conditions === false ? [] : effectNames(res);
  if (!names.length && !(opts.ongoing && res.ongoing)) return;
  mutateCombat(combatId, (s) => {
    let next = s;
    for (const name of names) {
      next = applyCondition(next, targetId, name);
      if (res.until !== "instant") {
        const until = res.repeatSave ? "save" as const : res.until === "start" ? "start" as const : res.until === "concentration" ? "concentration" as const : "end" as const;
        next = pushRider(next, { kind: "condition", combatantId: targetId, name, until, save: res.save, dc, casterId, rounds: res.conditionRounds });
      }
    }
    if (opts.ongoing !== false && res.ongoing) {
      next = pushRider(next, { kind: "damage", combatantId: targetId, dice: res.ongoing.dice, damageType: res.ongoing.type, when: res.ongoing.when, rounds: res.ongoing.rounds, label: `${res.ongoing.dice} ${res.ongoing.type}`, casterId: res.until === "concentration" ? casterId : null });
    }
    return next;
  });
  const incap = names.some((n) => /paralyz|stun|unconscious|incapacitat|petrif/i.test(n));
  let proneBreak = false;
  if (ctx?.db && ctx.campaignId && names.some((n) => n.toLowerCase() === "prone")) {
    try { proneBreak = getTableSettings(ctx.db, ctx.campaignId).houseRules.proneBreaksConcentration === true; } catch { proneBreak = false; }
  }
  if (incap || proneBreak) dropConcentration(combatId, targetId, ctx);
  if (incap) settleGrapples(combatId, ctx);
}

function dropConcentration(combatId: string, targetId: string, ctx?: ApplyBeatCtx) {
  const who = getCombat(combatId)?.combatants.find((c) => c.id === targetId);
  if (!who?.concentrating && !(who?.isPc && ctx?.db)) return;
  mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === targetId ? { ...c, concentrating: null } : c)) }));
  if (who?.isPc && ctx?.db && ctx.registry) {
    try { endConcentration(ctx.db, ctx.registry, targetId, getCombat(combatId)?.sessionId ?? null); } catch { /* no spellbook */ }
  }
}

/**
 * Map previews (tactical-RPG-style aim): the engine resolves a confirmed spell on every creature it covers —
 * spends the slot, then per target: a spell attack vs AC, a saving throw vs the caster's DC (half on a
 * success when the spell says so), or healing. Damage goes through the tracker and the map token.
 */
/** Range, line of sight, and "willing creature" checks. Area spells skip the per-creature range check. */
function illegalTargets(combatId: string, casterId: string, casterName: string, spellName: string, rule: { selfOnly: boolean; willing: boolean; see: boolean; rangeFt: number; area: boolean }, targetIds: string[], ctx: ApplyBeatCtx): string | null {
  if (rule.selfOnly || rule.area) return null;
  const tokens = tokensOf(combatId, casterId, targetIds[0] ?? "", ctx);
  for (const id of [...new Set(targetIds)]) {
    const who = getCombat(combatId)?.combatants.find((c) => c.id === id);
    if (!who) continue;
    if (rule.willing) {
      const friendly = who.isPc || who.side === "ally" || who.disposition === "friendly" || who.disposition === "neutral" || who.id === casterId;
      if (!friendly) return `${who.name} is not a willing target for ${spellName}`;
    }
    const pair = tokensOf(combatId, casterId, id, ctx);
    if (pair?.actor && pair.target) {
      const dist = edgeDistFt(pair.actor, pair.target);
      if (dist > rule.rangeFt) return `${who.name} is out of range for ${spellName} (${dist} ft, range ${rule.rangeFt})`;
      if (rule.see) {
        const unseen = (who.conditions ?? []).some((c) => /^(invisible|hidden)$/i.test(c)) || !hasLine(ctx, pair.actor, pair.target);
        if (unseen) return `${casterName} cannot see ${who.name}`;
      }
    }
  }
  void tokens;
  return null;
}

function hasLine(ctx: ApplyBeatCtx, from: { x: number; y: number }, to: { x: number; y: number }): boolean {
  const map = ctx.db && ctx.campaignId ? getActiveMap(ctx.db, ctx.campaignId) : null;
  if (!map) return true;
  return hasLineOfSight3d(map, from, to);
}

/** Tokens for a grapple check. A cast outside a planning window still has the campaign map. */
function grappleTokens(combatId: string, aId: string, bId: string, ctx: ApplyBeatCtx) {
  const via = tokensOf(combatId, aId, bId, ctx);
  if (via?.actor && via.target) return via;
  const campaignId = ctx.campaignId;
  if (!ctx.db || !campaignId) return null;
  const m = getActiveMap(ctx.db, campaignId);
  const combat = getCombat(combatId);
  if (!m || !combat) return null;
  const a = combat.combatants.find((c) => c.id === aId);
  const b = combat.combatants.find((c) => c.id === bId);
  if (!a || !b) return null;
  return { m, actor: tokenForCombatant(m, a), target: tokenForCombatant(m, b) };
}

/** A failed-save push (Thunderwave and the like) moves a grappled creature and ends the grapple once they leave reach. */
function pushGrappled(combatId: string, casterId: string, targetId: string, feet: number, ctx: ApplyBeatCtx): boolean {
  const target = getCombat(combatId)?.combatants.find((c) => c.id === targetId);
  if (!target?.grappledBy && !(target?.conditions ?? []).some((c) => c.toLowerCase() === "grappled")) return false;
  const pair = grappleTokens(combatId, casterId, targetId, ctx);
  if (!pair?.actor || !pair.target || !ctx.db) return false;
  const steps = Math.max(1, Math.round(feet / 5));
  const dx = Math.sign(pair.target.x - pair.actor.x) || 1;
  const dy = Math.sign(pair.target.y - pair.actor.y);
  const x = pair.target.x + dx * steps;
  const y = pair.target.y + dy * steps;
  const tokens = pair.m.tokens.map((t) => (t.id === pair.target!.id ? { ...t, x, y } : t));
  saveMap(ctx.db, { ...pair.m, tokens, worldView: undefined }, "push");
  settleGrapples(combatId, ctx);
  return true;
}

function resolveToll(combatId: string, name: string, casterId: string, casterLevel: number, dc: number, targetIds: string[], ctx: ApplyBeatCtx): SpellTargetResult {
  const rng = ctx.rng ?? Math.random;
  const lines: string[] = [];
  const dmLines: string[] = [];
  let damage = 0;
  for (const targetId of targetIds.slice(0, 2)) {
    const target = getCombat(combatId)?.combatants.find((c) => c.id === targetId);
    if (!target || target.hp <= 0) continue;
    const bonus = target.isPc ? pcSaveBonus(ctx, targetId, "wis") : monsterSave(ctx, target.monsterSlug, "wis");
    const sv = rollD20(bonus, "normal", rng);
    const total = sv.total + d4Mod(combatId, targetId, rng);
    const saved = total >= dc;
    const dice = tollDamageDice(casterLevel, target.hp < target.maxHp);
    const full = saved ? 0 : rollDice(`${dice.count}d${dice.faces}`, rng).total;
    const dealt = spellAdjusted(combatId, target, full, "necrotic", ctx, casterId);
    const dmg = dealt ? applyDamageTo(combatId, targetId, dealt, { ...ctx, attackerId: casterId }, null) : target.hp;
    if (!saved) damage += dealt;
    lines.push(`${target.name} ${saved ? "saves" : "fails the save"} against Toll the Dead (${total} vs DC ${dc})${saved ? "" : `: ${dealt} necrotic (${dice.count}d${dice.faces})`}`);
    dmLines.push(`Toll the Dead: ${target.name} ${total} vs DC ${dc} — ${full} (HP ${dmg}/${target.maxHp})`);
  }
  if (!lines.length) lines.push(`${name} tolls, and no creature answers`);
  return { lines, dmLines, spell: "Toll the Dead", cast: null, damage };
}

/** Turn Undead: an action that spends Channel Divinity. */
export function turnUndeadAction(combatId: string, casterId: string, ctx: ApplyBeatCtx): { ok: boolean; lines: string[]; error?: string } {
  if (!ctx.db || !ctx.registry) return { ok: false, lines: [], error: "engine context missing" };
  const combat = getCombat(combatId);
  const actor = combat?.combatants.find((c) => c.id === casterId);
  if (!combat || !actor) return { ok: false, lines: [], error: "No fight" };
  const gate = canSpend(combat, casterId, "action");
  if (!gate.ok) return { ok: false, lines: [], error: gate.reason };
  const ch = getCharacter(ctx.db, casterId);
  if (!ch) return { ok: false, lines: [], error: "No sheet" };
  const pools = syncClassResources(ch.sheet as any);
  const spent = spendChannelUse(pools);
  if (spent.error) return { ok: false, lines: [], error: spent.error };
  saveSheet(ctx.db, casterId, { ...ch.sheet, resources: spent.pools });
  try { mutateCombat(combatId, (s) => spendEconomy(s, casterId, "action", "turn undead")); } catch { /* economy best-effort */ }
  const sb = spellbookContext(ctx.registry, ch as any);
  const dc = sb.profile.saveDC ?? 10;
  const cleric = (Array.isArray((ch.sheet as any).classes) && (ch.sheet as any).classes.find((c: any) => c.slug === "cleric")?.level) || (ch.sheet.classSlug === "cleric" ? ch.sheet.level : 1);
  const rng = ctx.rng ?? Math.random;
  const lines: string[] = [`${actor.name} turns undead (DC ${dc})`];
  for (const foe of combat.combatants) {
    if (foe.id === casterId || foe.hp <= 0) continue;
    const kind = creatureTypeOf(ctx, foe);
    if (!/\bundead\b/i.test(kind)) continue;
    const dist = pairDistanceFt(combatId, casterId, foe.id, ctx) ?? 100;
    const cr = Number(entityBySlug(ctx.registry, ctx.catalogId ?? "", "monster", foe.monsterSlug ?? "")?.data?.crValue ?? 0);
    const bonus = monsterSave(ctx, foe.monsterSlug, "wis");
    const total = rollD20(bonus, "normal", rng).total;
    const outcome = turnUndeadOutcome({ distFt: dist, canPerceive: perceives(foe.conditions), saveTotal: total, dc, cr, clericLevel: cleric });
    if (outcome === "destroyed") {
      mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === foe.id ? { ...c, hp: 0 } : c)) }));
      lines.push(`${foe.name} is destroyed`);
    } else if (outcome === "turned") {
      mutateCombat(combatId, (s) => applyCondition(s, foe.id, "turned"));
      lines.push(`${foe.name} is turned for 1 minute (${total} vs DC ${dc})`);
    } else if (outcome === "saved") lines.push(`${foe.name} saves (${total} vs DC ${dc})`);
  }
  return { ok: true, lines };
}

export function resolveSpellTargets(combatId: string, casterId: string, spellSlug: string, targetIds: string[], ctx: ApplyBeatCtx): SpellTargetResult {
  const rng = ctx.rng ?? Math.random;
  if (!ctx.db || !ctx.registry) throw new Error("engine context missing");
  const ch = getCharacter(ctx.db, casterId);
  if (!ch) throw new Error("caster not found");
  const sb = spellbookContext(ctx.registry, ch as any);
  const spell = sb.spells.get(spellSlug);
  if (!spell) throw new Error(`${ch.name} can't cast that spell`);
  const castLevelGuess = ctx.slotLevel ?? Number(spell.data?.level ?? 0);
  const preview = spellResolution(spell, castLevelGuess, { level: (ch.sheet as any)?.level ?? 1, abilityMod: sb.profile.abilityMod });
  const subSlug = String((ch.sheet as any)?.subclassSlug ?? "");
  let targeting = preview.targeting;
  if (targetIds.length === 2 && reaperAllows(subSlug, spell, 2, 0, classLevelOf(ch.sheet as any, "cleric"))) {
    const gap = pairDistanceFt(combatId, targetIds[0], targetIds[1], ctx);
    if (gap == null || gap > 5) throw new Error("Reaper: those two creatures must be within 5 feet of each other");
    targeting = { ...preview.targeting, limit: Math.max(preview.targeting.limit ?? 1, 2) };
  }
  const counted = spellTargetError(spell.name, targeting, targetIds, ctx.strictTargets ? casterId : undefined);
  if (counted) throw new Error(counted);
  if (ctx.strictTargets) {
    const illegal = illegalTargets(combatId, casterId, ch.name, spell.name, preview.targeting, targetIds, ctx);
    if (illegal) throw new Error(illegal);
  }
  if (!ctx.skipSlot) gateTurnSpell(combatId, casterId, spell, ctx);
  const countered = takeCounterspell(combatId, casterId, rng, (ability) => pcSaveBonus(ctx, casterId, ability));
  if (countered?.cancelled) return { lines: [countered.line], dmLines: [countered.line], spell: spell.name, cast: null };
  const out = ctx.skipSlot ? null : castFromSpellbook(ctx.db, ctx.registry, casterId, { slug: spell.slug, sessionId: ctx.sessionId ?? null, ...(ctx.slotLevel ? { slotLevel: ctx.slotLevel } : {}) });
  if (!ctx.skipSlot) rememberTurnSpell(combatId, casterId, spell);
  const castLevel = Number((out as any)?.cast?.castLevel ?? ctx.slotLevel ?? spell.data?.level ?? 0);
  const harmfulSpell = preview.group === "attack" || preview.group === "missile" || preview.group === "save-damage" || preview.group === "auto-damage" || (preview.group === "save-condition" && preview.conditions.length > 0);
  const poke = (id: string, harmed: boolean) => {
    if (!ctx.db || !ctx.campaignId) return;
    const campaignId = ctx.campaignId;
    const caster = getCombat(combatId)?.combatants.find((c) => c.id === casterId);
    const fromParty = !caster || Boolean(caster.isPc) || caster.side === "ally";
    try {
      noteAggression(ctx.db, campaignId, combatId, ctx.sessionId ?? getCombat(combatId)?.sessionId, id, {
        targeted: !ctx.areaSpillover, harmful: harmfulSpell, harmed, fromParty,
      });
    } catch { /* attitude is best-effort */ }
  };
  if (spell.slug === "toll-the-dead" || spell.data?.houseRule === "toll-the-dead") {
    return resolveToll(combatId, ch.name, casterId, Number((ch.sheet as any)?.level ?? 1), sb.profile.saveDC ?? 10, targetIds, ctx);
  }
  if (spell.slug === "magic-missile") {
    const mm = resolveMagicMissile(combatId, ch.name, castLevel, targetIds, ctx);
    for (const id of targetIds) poke(id, mm.damage > 0);
    return { lines: mm.lines.length ? mm.lines : [`${ch.name} casts Magic Missile — no creature in range`], dmLines: mm.dmLines, spell: spell.name, cast: (out as any)?.cast?.text ?? null, damage: mm.damage };
  }
  const mech = spellResolution(spell, castLevel, { level: (ch.sheet as any)?.level ?? 1, abilityMod: sb.profile.abilityMod });
  const searing = mech.group === "choice" && /searing|damage/i.test(String(ctx.choice ?? ""));
  const dmgExpr = String(mech.damage ?? "").replace(/\s+/g, "");
  const half = /half as much damage|half damage/i.test(spell.textMarkdown ?? "");
  const lines: string[] = [];
  const dmLines: string[] = [];
  const fx = (list: CombatFx[]) => { try { ctx.fx?.(list); } catch { /* cosmetic */ } };
  // One damage roll for an area (5e: roll once, every creature in the area takes the same).
  const areaRoll = targetIds.length > 1 && mech.save && /^\d+d\d+/.test(dmgExpr) ? rollDice(dmgExpr, rng).total : null;
  const shares = mech.pool ? dividePool(targetIds.map((id) => getCombat(combatId)?.combatants.find((c) => c.id === id)).filter((c): c is NonNullable<typeof c> => Boolean(c)), mech.pool) : null;
  const seenVolley = new Set<string>();
  for (const targetId of targetIds.slice(0, 20)) {
    if (mech.targeting.volley && targetIds.length > 1) {
      if (seenVolley.has(targetId)) continue;
      seenVolley.add(targetId);
    }
    const target = getCombat(combatId)?.combatants.find((c) => c.id === targetId);
    if (!target || (target.hp <= 0 && spell.slug !== "spare-the-dying" && !mech.heal)) continue;
    if (mech.heal && !searing) {
      if (mech.aid) mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === targetId ? { ...c, maxHp: c.maxHp + (mech.aid ?? 0) } : c)) }));
      const fresh = getCombat(combatId)?.combatants.find((c) => c.id === targetId) ?? target;
      const amount = shares ? (shares.get(targetId) ?? 0) : healAmount(String(mech.heal), rng, sb.profile.abilityMod ?? 0, fresh);
      const hp = healCombatant(combatId, targetId, amount, ctx);
      if (mech.ends.length) mutateCombat(combatId, (s) => mech.ends.reduce((n, name) => removeCondition(n, targetId, name), s));
      grantEffects(combatId, casterId, targetId, mech, sb.profile.saveDC ?? 10, { conditions: false, ongoing: Boolean(mech.ongoing) }, ctx);
      lines.push(`${ch.name}'s ${spell.name} heals ${target.name} ${amount} (HP ${hp})`);
      continue;
    }
    const cv = coverOnAttack(combatId, casterId, targetId, ctx);
    if (mech.attack && sb.profile.attackBonus != null) {
      if (cv.cover === "total") { lines.push(`${ch.name}'s ${spell.name} — ${target.name} has total cover`); dmLines.push(`${spell.name}: total cover`); continue; }
      const ac = acOf(combatId, targetId, ctx) + shieldAcBonus(combatId, targetId) + cv.ac;
      const dist = ctx.distFt ?? 10;
      const md = withHouseAttack(casterId, targetId, attackMode(combatId, casterId, targetId, mech.attack === "ranged", dist), ctx);
      const modeTxt = md.mode === "normal" ? "" : ` with ${md.mode === "advantage" ? "Advantage" : "Disadvantage"} (${md.why.join(", ")})`;
      const split = mech.targeting.volley && targetIds.length > 1 ? assignVolley(targetIds, mech.targeting.volley.count).get(targetId) ?? 0 : 0;
      const beams = split > 0 ? split : spellBeamCount(spell.textMarkdown, Number((ch.sheet as any)?.level) || 1);
      if (mech.targeting.volley && targetIds.length > 1 && split <= 0) continue;
      const volley = spellAttackVolley(combatId, target, spell, mech, dmgExpr, sb.profile.attackBonus, ac, md.mode, dist, beams, ctx, casterId);
      consumeHelpAfterAttack(combatId, casterId, targetId, ctx);
      fx([attackFx({ attackerId: casterId, attackerName: ch.name, targetId, targetName: target.name, hit: volley.hit, crit: volley.crit, isPc: target.isPc })]);
      if (!volley.hit && volley.damage <= 0) { poke(targetId, false); lines.push(`${ch.name}'s ${spell.name} at ${target.name}${modeTxt}: ${volley.roll} vs AC — miss`); dmLines.push(`${spell.name} vs AC ${ac}: ${volley.roll} miss`); continue; }
      if (volley.hit) grantEffects(combatId, casterId, targetId, mech, sb.profile.saveDC ?? 10, { conditions: false, ongoing: true }, ctx);
      if (volley.hit && mech.drain && volley.damage > 0) {
        const back = Math.floor(volley.damage / 2);
        const healed = healCombatant(combatId, casterId, back, ctx);
        lines.push(`${ch.name} regains ${back} hit points (HP ${healed})`);
      }
      poke(targetId, volley.damage > 0);
      lines.push(`${ch.name}'s ${spell.name} ${volley.hit ? "hits" : "splashes"} ${target.name}${modeTxt}${volley.crit ? " — critical!" : ""}: ${volley.damage} ${mech.damageType ?? ""} damage${target.isPc ? ` (HP ${volley.hp})` : `, ${hpWord(volley.hp, target.maxHp)}`}`.replace(/ {2,}/g, " "));
      dmLines.push(`${spell.name} vs AC ${ac}: ${volley.roll} ${volley.hit ? "hit" : "splash"} — ${volley.damage} (HP ${volley.hp}/${target.maxHp})`);
      continue;
    }
    if (mech.save && sb.profile.saveDC != null) {
      const bonus = target.isPc ? pcSaveBonus(ctx, targetId, mech.save) : monsterSave(ctx, target.monsterSlug, mech.save);
      const dodge = mech.save === "dex" && isDodging(combatId, targetId);
      const elder = elderPresses(combatId, casterId, targetId, spell, ctx);
      const sv = rollD20(bonus, dodge && elder ? "normal" : elder ? "disadvantage" : dodge ? "advantage" : "normal", rng);
      const total = sv.total + d4Mod(combatId, targetId, rng);
      const saved = total >= sb.profile.saveDC;
      const full = areaRoll ?? (/^\d+d\d+/.test(dmgExpr) ? rollDice(dmgExpr, rng).total : 0);
      const dmg = spellAdjusted(combatId, target, saved ? (half ? Math.floor(full / 2) : 0) : full, mech.damageType, ctx, casterId);
      let pushed = "";
      if (!saved) {
        grantEffects(combatId, casterId, targetId, mech, sb.profile.saveDC ?? 10, { ongoing: Boolean(mech.ongoing) }, ctx);
        const push = String(spell.textMarkdown ?? "").match(/pushed (\d+) feet/i);
        if (push && pushGrappled(combatId, casterId, targetId, Number(push[1]), ctx)) pushed = ` — pushed ${push[1]} ft`;
      }
      fx([attackFx({ attackerId: casterId, attackerName: ch.name, targetId, targetName: target.name, hit: !saved || dmg > 0, isPc: target.isPc })]);
      const hpLeft = dmg ? applyDamageTo(combatId, targetId, dmg, { ...ctx, attackerId: casterId }, null) : target.hp;
      const held = !saved && mech.conditions.length ? ` — ${mech.conditions.join(" and ")}` : "";
      lines.push(`${target.name} ${saved ? "saves" : "fails the save"} against ${spell.name} (${total} vs DC ${sb.profile.saveDC})${dmg ? `: ${dmg} ${mech.damageType ?? ""} damage${target.isPc ? ` (HP ${hpLeft})` : `, ${hpWord(hpLeft, target.maxHp)}`}` : ""}${held}${pushed}`.replace(/ {2,}/g, " "));
      poke(targetId, dmg > 0 || (!saved && mech.conditions.length > 0));
      dmLines.push(`${spell.name}: ${target.name} save ${total} vs DC ${sb.profile.saveDC} — ${dmg} (HP ${hpLeft}/${target.maxHp})`);
      continue;
    }
    if (/^\d+d\d+/.test(dmgExpr)) {
      const rolled = areaRoll ?? rollDice(dmgExpr, rng).total;
      const dmg = spellAdjusted(combatId, target, rolled, mech.damageType, ctx, casterId);
      grantEffects(combatId, casterId, targetId, mech, sb.profile.saveDC ?? 10, { conditions: false, ongoing: true }, ctx);
      const hpLeft = applyDamageTo(combatId, targetId, dmg, { ...ctx, attackerId: casterId }, null);
      poke(targetId, dmg > 0);
      lines.push(`${ch.name}'s ${spell.name} hits ${target.name}: ${dmg} ${mech.damageType ?? ""} damage${target.isPc ? ` (HP ${hpLeft})` : `, ${hpWord(hpLeft, target.maxHp)}`}`.replace(/ {2,}/g, " "));
      dmLines.push(`${spell.name}: ${dmg} (HP ${hpLeft}/${target.maxHp})`);
      continue;
    }
    if (spell.slug === "spare-the-dying" && target.isPc && ctx.db) {
      try {
        const sheet: any = getCharacter(ctx.db, target.id)?.sheet ?? {};
        saveSheet(ctx.db, target.id, { ...sheet, deathSaves: { success: 3, fail: sheet.deathSaves?.fail ?? 0, stable: true } } as any);
      } catch { /* no sheet */ }
    }
    if (mech.temp) {
      const gained = rollDice(mech.temp, rng).total;
      mutateCombat(combatId, (s) => grantTempHp(s, targetId, gained));
      lines.push(`${target.name} gains ${gained} temporary hit points`);
    }
    grantEffects(combatId, casterId, targetId, mech, sb.profile.saveDC ?? 10, { ongoing: Boolean(mech.ongoing) }, ctx);
    lines.push(`${ch.name} casts ${spell.name} on ${target.name} (${mech.components}) — ${mech.narration}`);
  }
  if (!targetIds.length) lines.push(`${ch.name} casts ${spell.name} (${mech.components}) — ${mech.narration}`);
  lines.push(...placeSummon(combatId, casterId, spell, castLevel, ctx));
  placeZone(combatId, casterId, spell, mech, sb.profile.saveDC ?? 10, ctx, targetIds);
  if (mech.repeat && targetIds[0]) {
    mutateCombat(combatId, (s) => pushRider(s, { kind: "repeat", casterId, targetId: targetIds[0]!, dice: mech.repeat!.dice, damageType: mech.repeat!.type, slot: mech.repeat!.slot, rounds: 10, label: spell.name }));
  }
  return { lines, dmLines, spell: spell.name, cast: (out as any)?.cast?.text ?? null };
}

function dividePool(targets: { id: string; hp: number; maxHp: number }[], pool: number): Map<string, number> {
  const out = new Map<string, number>();
  if (!targets.length || pool <= 0) return out;
  let left = pool;
  const share = Math.floor(pool / targets.length);
  const extra = pool % targets.length;
  targets.forEach((t, i) => {
    const room = Math.max(0, t.maxHp - t.hp);
    const give = Math.min(room, share + (i < extra ? 1 : 0), left);
    out.set(t.id, give);
    left -= give;
  });
  for (const t of targets) {
    if (left <= 0) break;
    const room = Math.max(0, t.maxHp - t.hp - (out.get(t.id) ?? 0));
    const give = Math.min(room, left);
    out.set(t.id, (out.get(t.id) ?? 0) + give);
    left -= give;
  }
  return out;
}

function placeSummon(combatId: string, casterId: string, spell: { slug: string; name: string; textMarkdown?: string; data?: any }, castLevel: number, ctx: ApplyBeatCtx): string[] {
  const spec = summonProfile(spell as any, castLevel, ctx.choice);
  if (!spec || !ctx.db) return [];
  const campaignId = stCampaign(combatId, ctx);
  if (!campaignId) return [];
  const caster = getCombat(combatId)?.combatants.find((c) => c.id === casterId);
  const lines: string[] = [];
  for (let i = 0; i < spec.count; i++) {
    let hp = spec.hp;
    let speed = spec.speedFt;
    if (spec.monsterSlug && ctx.registry && ctx.catalogId) {
      const mon = entityBySlug(ctx.registry, ctx.catalogId, "monster", spec.monsterSlug)?.data ?? {};
      if (hp == null) hp = Number(mon.hp) || 1;
      const walk = String((mon.speed as any)?.walk ?? "").match(/(\d+)/);
      if (walk) speed = Number(walk[1]);
    }
    hp = hp ?? 1;
    const id = randomUUID();
    const name = spec.count > 1 ? `${spec.name} ${i + 1}` : spec.name;
    combatAddCombatant(combatId, {
      id, name, initiative: (caster?.initiative ?? 10) - 0.01 * (i + 1),
      hp, maxHp: hp, isPc: false, monsterSlug: spec.monsterSlug, side: "ally",
      summonedBy: casterId, summonSpell: spell.slug, speedFt: speed,
    });
    const map = getActiveMap(ctx.db, campaignId);
    if (map) {
      const anchor = caster ? tokenForCombatant(map, caster) : null;
      const placed = addTokens(map, [{
        name, kind: "monster", monsterSlug: spec.monsterSlug, combatantId: id,
        hp, maxHp: hp, side: "ally", speedFt: speed, size: spec.size,
        near: anchor ? { x: anchor.x + 1, y: anchor.y } : "party",
      }]);
      saveMap(ctx.db, placed.map, "summon");
    }
    lines.push(`${name} appears`);
  }
  return lines;
}

function placeZone(combatId: string, casterId: string, spell: { slug: string; name: string; textMarkdown?: string; data?: any }, mech: SpellResolution, dc: number, ctx: ApplyBeatCtx, targetIds: string[] = []) {
  if (!mech.zoneTick || !ctx.db) return;
  const area = spellArea(spell);
  if (!area) return;
  const campaignId = stCampaign(combatId, ctx);
  if (!campaignId) return;
  const map = getActiveMap(ctx.db, campaignId);
  if (!map) return;
  const caster = getCombat(combatId)?.combatants.find((c) => c.id === casterId);
  const tok = caster ? tokenForCombatant(map, caster) : null;
  const anchored = area.shape === "emanation";
  let ox = (tok?.x ?? 0) + 0.5;
  let oy = (tok?.y ?? 0) + 0.5;
  let mapNow = map;
  let sphereId: string | null = null;
  if (!anchored && /diameter/i.test(spell.textMarkdown ?? "")) {
    const focusId = targetIds.find((id) => id !== casterId) ?? targetIds[0];
    const focus = focusId ? tokenForCombatant(map, { id: focusId, name: "" }) : tok;
    const fx = focus?.x ?? tok?.x ?? 1;
    const fy = focus?.y ?? tok?.y ?? 1;
    const beside = [[1, 0], [-1, 0], [0, 1], [0, -1]]
      .map(([dx, dy]) => nearestFreeCell(map, fx + dx!, fy + dy!, 1))
      .find((spot) => spot && Math.abs(spot.x - fx) + Math.abs(spot.y - fy) === 1);
    const spot = beside ?? nearestFreeCell(map, fx, fy, 1);
    if (spot) {
      ox = spot.x + 0.5;
      oy = spot.y + 0.5;
      const placed = addTokens(map, [{ name: spell.name, kind: "object", x: spot.x, y: spot.y, size: 1, lightFt: 20 }]);
      mapNow = placed.map;
      sphereId = placed.added[0]?.id ?? null;
    }
  }
  saveMap(ctx.db, {
    ...mapNow,
    templates: [...mapNow.templates, {
      id: randomUUID(),
      shape: area.shape,
      sizeFt: area.sizeFt,
      ...(area.widthFt ? { widthFt: area.widthFt } : {}),
      ox, oy,
      spellSlug: spell.slug,
      casterId,
      tokenId: anchored ? tok?.id ?? null : sphereId,
      label: spell.name,
      tickWhen: mech.zoneTick.when,
      tickEnter: mech.zoneTick.enter,
      tickSave: mech.zoneTick.save,
      tickDamage: mech.zoneTick.damage,
      tickType: mech.zoneTick.type,
      tickHalf: mech.zoneTick.half,
      tickDc: dc,
      ticked: {},
    }],
  }, "zone");
}

/** Roll one zone save against a creature and remember that it has been resolved this round. */
function strikeZone(combatId: string, templateId: string, combatantId: string, ctx: ApplyBeatCtx, mark = true): { damage: number; note: string } | null {
  if (!ctx.db) return null;
  const campaignId = stCampaign(combatId, ctx);
  if (!campaignId) return null;
  const who = getCombat(combatId)?.combatants.find((c) => c.id === combatantId);
  const map0 = getActiveMap(ctx.db, campaignId);
  const t = map0?.templates.find((x) => x.id === templateId);
  if (!who || !t?.tickDamage) return null;
  const round = getCombat(combatId)?.round ?? 1;
  const rng = ctx.rng ?? Math.random;
  const dc = t.tickDc ?? 10;
  const bonus = who.isPc ? pcSaveBonus(ctx, combatantId, t.tickSave || "dex") : monsterSave(ctx, who.monsterSlug, t.tickSave || "dex");
  const sv = rollD20(bonus, "normal", rng);
  const total = sv.total + d4Mod(combatId, combatantId, rng);
  const saved = t.tickSave ? total >= dc : false;
  let full = 0;
  try { full = rollDice(t.tickDamage, rng).total; } catch { full = Number(t.tickDamage) || 0; }
  const rolled = saved ? (t.tickHalf ? Math.floor(full / 2) : 0) : full;
  const dmg = spellAdjusted(combatId, who, rolled, t.tickType, ctx, t.casterId ?? undefined);
  if (dmg > 0) applyDamageTo(combatId, combatantId, dmg, ctx, null);
  if (mark) {
    const marked = getActiveMap(ctx.db, campaignId) ?? map0!;
    saveMap(ctx.db, { ...marked, templates: marked.templates.map((x) => (x.id === t.id ? { ...x, ticked: { ...(x.ticked ?? {}), [combatantId]: round } } : x)) }, "zone");
  }
  return { damage: dmg, note: `${who.name} ${saved ? "saves" : "fails"} ${t.label ?? "the zone"} (${total} vs DC ${dc})${dmg ? `: ${dmg}` : ""}` };
}

/** Bonus action: roll Flaming Sphere up to 30 feet. Entering a creature's space forces its save and the sphere stops. */
export function moveSpellZone(combatId: string, casterId: string, x: number, y: number, ctx: ApplyBeatCtx): { damage: number; note: string } | null {
  if (!ctx.db) return null;
  const campaignId = stCampaign(combatId, ctx);
  if (!campaignId) return null;
  const map = getActiveMap(ctx.db, campaignId);
  const zone = map?.templates.find((t) => t.casterId === casterId && t.spellSlug === "flaming-sphere" && t.tickDamage);
  if (!map || !zone) return null;
  const round = getCombat(combatId)?.round ?? 1;
  if (zone.movedRound === round) return { damage: 0, note: "Flaming Sphere already moved this turn" };
  const start = { x: Math.floor(zone.ox), y: Math.floor(zone.oy) };
  const dest = { x: Math.round(x), y: Math.round(y) };
  let cx = start.x;
  let cy = start.y;
  let rammed: string | null = null;
  for (let step = 0; step < 6 && (cx !== dest.x || cy !== dest.y); step++) {
    const nx = cx + Math.sign(dest.x - cx);
    const ny = cy + Math.sign(dest.y - cy);
    const occupant = map.tokens.find((t) => t.combatantId && t.x === nx && t.y === ny && t.id !== zone.tokenId);
    if (occupant?.combatantId) { rammed = occupant.combatantId; break; }
    cx = nx;
    cy = ny;
  }
  const fresh = getActiveMap(ctx.db, campaignId) ?? map;
  saveMap(ctx.db, {
    ...fresh,
    templates: fresh.templates.map((t) => (t.id === zone.id ? { ...t, ox: cx + 0.5, oy: cy + 0.5, movedRound: round } : t)),
    tokens: fresh.tokens.map((t) => (t.id === zone.tokenId ? { ...t, x: cx, y: cy } : t)),
  }, "zone");
  const feet = Math.max(Math.abs(cx - start.x), Math.abs(cy - start.y)) * 5;
  let note = feet ? `Flaming Sphere rolls ${feet} ft` : "Flaming Sphere stays";
  let damage = 0;
  if (rammed) {
    const hit = strikeZone(combatId, zone.id, rammed, ctx, false);
    damage = hit?.damage ?? 0;
    if (hit) note = `${note} and rams — ${hit.note}`;
  }
  return { damage, note };
}

/** A zone save when a creature starts or ends its turn in the area, or enters it. At most once per turn. */
function tickZones(combatId: string, combatantId: string, when: "start" | "end" | "enter", ctx: ApplyBeatCtx): string[] {
  if (!ctx.db) return [];
  const campaignId = stCampaign(combatId, ctx);
  if (!campaignId) return [];
  const who = getCombat(combatId)?.combatants.find((c) => c.id === combatantId);
  const map0 = getActiveMap(ctx.db, campaignId);
  if (!who || !map0) return [];
  const tok = tokenForCombatant(map0, who);
  if (!tok) return [];
  const round = getCombat(combatId)?.round ?? 1;
  const notes: string[] = [];
  for (const t of map0.templates) {
    if (!t.tickDamage) continue;
    if (when === "enter" ? !t.tickEnter : t.tickWhen !== when) continue;
    if (t.casterId === combatantId && t.shape === "emanation") continue;
    if ((t.ticked ?? {})[combatantId] === round) continue;
    const fresh = getActiveMap(ctx.db, campaignId) ?? map0;
    const now = tokenForCombatant(fresh, who);
    if (!now || !tokensInTemplate(fresh, t).some((x) => x.id === now.id)) continue;
    const hit = strikeZone(combatId, t.id, combatantId, ctx);
    if (hit) notes.push(hit.note);
  }
  return notes;
}

/** Heat Metal and the same bonus-action repeat: one use per round while the spell lasts. */
export function takeSpellRepeat(combatId: string, casterId: string, ctx: ApplyBeatCtx): { damage: number; note: string } | null {
  const st = getCombat(combatId);
  const rider = (st?.riders ?? []).find((r) => r.kind === "repeat" && r.casterId === casterId);
  if (!rider || rider.kind !== "repeat") return null;
  const round = st?.round ?? 1;
  if (rider.lastRound === round) return { damage: 0, note: `${rider.label} was already repeated this turn` };
  const rng = ctx.rng ?? Math.random;
  let rolled = 0;
  try { rolled = rollDice(rider.dice, rng).total; } catch { rolled = Number(rider.dice) || 0; }
  const who = st?.combatants.find((c) => c.id === rider.targetId);
  const dmg = who ? spellAdjusted(combatId, who, rolled, rider.damageType, ctx, rider.casterId) : rolled;
  const hp = dmg > 0 ? applyDamageTo(combatId, rider.targetId, dmg, ctx, null) : who?.hp ?? 0;
  mutateCombat(combatId, (s) => ({ ...s, riders: (s.riders ?? []).map((r) => (r.id === rider.id && r.kind === "repeat" ? { ...r, lastRound: round } : r)) }));
  return { damage: dmg, note: `${rider.label} repeats: ${dmg} ${rider.damageType} (HP ${hp})` };
}

/** SRD 5.2.1 Magic Missile: 3 darts, 1d4+1 force each, +1 dart per slot level above 1st. Auto-hit, split across the chosen targets. */
function resolveMagicMissile(combatId: string, casterName: string, castLevel: number, targetIds: string[], ctx: ApplyBeatCtx): { lines: string[]; dmLines: string[]; damage: number } {
  const rng = ctx.rng ?? Math.random;
  const darts = 3 + Math.max(0, (Math.round(castLevel) || 1) - 1);
  const living = targetIds.filter((id) => {
    const t = getCombat(combatId)?.combatants.find((c) => c.id === id);
    return Boolean(t && t.hp > 0);
  });
  if (!living.length) return { lines: [`${casterName}'s Magic Missile finds no target`], dmLines: [], damage: 0 };
  const by = new Map<string, { name: string; darts: number; damage: number; hp: number; isPc: boolean }>();
  for (let i = 0; i < darts; i++) {
    const id = living[i % living.length]!;
    const target = getCombat(combatId)!.combatants.find((c) => c.id === id)!;
    if (shieldAcBonus(combatId, id) > 0) {
      const cur = by.get(id) ?? { name: target.name, darts: 0, damage: 0, hp: target.hp, isPc: Boolean(target.isPc) };
      cur.darts += 1;
      by.set(id, cur);
      continue;
    }
    const rolled = rollDice("1d4+1", rng).total;
    const dmg = spellAdjusted(combatId, target, rolled, "force", ctx, ctx.attackerId);
    const hp = applyDamageTo(combatId, id, dmg, ctx, null);
    const cur = by.get(id) ?? { name: target.name, darts: 0, damage: 0, hp, isPc: Boolean(target.isPc) };
    cur.darts += 1;
    cur.damage += dmg;
    cur.hp = hp;
    by.set(id, cur);
  }
  const lines: string[] = [];
  const dmLines: string[] = [];
  let damage = 0;
  for (const [id, v] of by) {
    damage += v.damage;
    lines.push(v.damage === 0 && shieldAcBonus(combatId, id) > 0
      ? `${casterName}'s Magic Missile: Shield wards ${v.name}`
      : `${casterName}'s Magic Missile: ${v.darts} dart${v.darts === 1 ? "" : "s"} hit ${v.name} for ${v.damage} force damage${v.isPc ? ` (HP ${v.hp})` : ""}`);
    dmLines.push(`Magic Missile ${v.name}: ${v.darts} darts, ${v.damage} force (HP ${v.hp})`);
    void id;
  }
  return { lines, dmLines, damage };
}

/** A PC's saving-throw bonus (ability modifier, + proficiency when the sheet lists the save). */
function pcSaveBonus(ctx: ApplyBeatCtx, characterId: string, ability: string): number {
  try {
    const s: any = getCharacter(ctx.db!, characterId)?.sheet ?? {};
    const mod = Math.floor(((Number(s.abilities?.[ability]) || 10) - 10) / 2);
    const prof = Array.isArray(s.saveProficiencies) && s.saveProficiencies.includes(ability) ? Number(s.proficiencyBonus ?? 2) : 0;
    return mod + prof;
  } catch {
    return 0;
  }
}

/** Ongoing damage, repeat saves, and conditions that expire at the start or end of a turn. */
function angelMenace(combatId: string, combatantId: string, ctx: ApplyBeatCtx): string[] {
  const combat = getCombat(combatId);
  const who = combat?.combatants.find((c) => c.id === combatantId);
  if (!combat || !who || who.hp <= 0 || who.isPc || !ctx.db) return [];
  const tags = (who.conditions ?? []).map((c) => c.toLowerCase());
  if (tags.includes("angel-fear") || tags.includes("angel-saved")) return [];
  for (const pal of combat.combatants) {
    if (!pal.isPc || pal.hp <= 0) continue;
    const sheet = sheetOf(ctx, pal.id);
    if (!sheet || (sheet.houseMarks?.angelRounds ?? 0) <= 0) continue;
    const dist = pairDistanceFt(combatId, pal.id, combatantId, ctx);
    if (dist == null || dist > 30) continue;
    let dc = 10;
    try { dc = spellbookContext(ctx.registry!, getCharacter(ctx.db, pal.id) as any).profile.saveDC ?? 10; } catch { /* sheet DC */ }
    const bonus = monsterSave(ctx, who.monsterSlug, "wis");
    const total = rollD20(bonus, "normal", ctx.rng ?? Math.random).total;
    const saved = total >= dc;
    mutateCombat(combatId, (s) => applyCondition(s, who.id, saved ? "angel-saved" : "angel-fear"));
    return [`${who.name} ${saved ? "resists" : "is frightened by"} the Avenging Angel (${total} vs DC ${dc})`];
  }
  return [];
}

function houseTurnEdge(combatId: string, combatantId: string, when: "start" | "end", ctx: ApplyBeatCtx): string[] {
  if (when === "start") {
    const feared = angelMenace(combatId, combatantId, ctx);
    if (feared.length) return feared;
  }
  const who = getCombat(combatId)?.combatants.find((c) => c.id === combatantId);
  if (!who?.isPc || !ctx.db || who.hp <= 0) return [];
  const sheet = sheetOf(ctx, combatantId);
  if (!sheet) return [];
  const notes: string[] = [];
  const marks = { ...(sheet.houseMarks ?? {}) };
  let changed = false;
  if (when === "start" && (marks.elderRounds ?? 0) > 0) {
    const hp = healCombatant(combatId, combatantId, 10, ctx);
    notes.push(`${who.name} regains 10 (Elder Champion, HP ${hp})`);
  }
  if (when === "end") {
    if ((marks.elderRounds ?? 0) > 0) { marks.elderRounds = Math.max(0, (marks.elderRounds ?? 0) - 1); changed = true; }
    if ((marks.vowRounds ?? 0) > 0) {
      marks.vowRounds = Math.max(0, (marks.vowRounds ?? 0) - 1);
      if (!marks.vowRounds) marks.vowTargetId = null;
      changed = true;
    }
    if ((marks.angelRounds ?? 0) > 0) { marks.angelRounds = Math.max(0, (marks.angelRounds ?? 0) - 1); changed = true; }
    if (sheet.subclassSlug === "oath-of-redemption") {
      const die = rollDice("1d6", ctx.rng ?? Math.random).total;
      const heal = protectiveSpiritHeal(who.hp, who.maxHp, classLevelOf(sheet, "paladin"), die);
      if (heal > 0) {
        const hp = healCombatant(combatId, combatantId, heal, ctx);
        notes.push(`${who.name} regains ${heal} (Protective Spirit, HP ${hp})`);
      }
    }
  }
  if (changed) saveSheet(ctx.db, combatantId, { ...sheet, houseMarks: marks });
  return notes;
}

export function applyTick(combatId: string, combatantId: string, when: "start" | "end", ctx: ApplyBeatCtx): string[] {
  const st = getCombat(combatId);
  if (!st) return [];
  const rng = ctx.rng ?? Math.random;
  const ticked = tickRiders(
    st,
    combatantId,
    when,
    (ability) => {
      const who = st.combatants.find((c) => c.id === combatantId);
      const bonus = who?.isPc ? pcSaveBonus(ctx, combatantId, ability || "con") : monsterSave(ctx, who?.monsterSlug, ability || "con");
      return rollD20(bonus, "normal", rng).total + d4Mod(combatId, combatantId, rng);
    },
    (expr) => {
      if (/^\d+$/.test(expr)) return Number(expr);
      try { return rollDice(expr, rng).total; } catch { return 0; }
    },
  );
  mutateCombat(combatId, () => ticked.state);
  for (const d of ticked.damage) {
    if (d.type === "healing") healCombatant(combatId, d.combatantId, d.amount, ctx);
    else if (d.type === "temp") mutateCombat(combatId, (s) => grantTempHp(s, d.combatantId, d.amount));
    else applyDamageTo(combatId, d.combatantId, d.amount, { ...ctx, spellDamage: true }, d.type, { ...MAGICAL, spell: true });
  }
  return [...ticked.notes, ...tickZones(combatId, combatantId, when, ctx), ...houseTurnEdge(combatId, combatantId, when, ctx)];
}

function deathSaveText(name: string, face: number, saves: { success: number; fail: number; stable?: boolean; dead?: boolean }, regain: number): string {
  if (face === 20 || regain > 0) return `${name} death save: natural 20 — back to 1 hit point.`;
  if (face === 1) return `${name} death save: natural 1 — two failures${saves.dead ? ", and dies" : ` (${saves.fail} failed)`}.`;
  if (saves.dead) return `${name} death save: ${face} — failure, and dies.`;
  if (saves.stable) return `${name} death save: ${face} — success, and stabilizes.`;
  if (face >= 10) return `${name} death save: ${face} — success (${saves.success} succeeded).`;
  return `${name} death save: ${face} — failure (${saves.fail} failed).`;
}

function logPlayerRoll(combatId: string, ctx: ApplyBeatCtx, payload: Record<string, unknown>) {
  const sid = getCombat(combatId)?.sessionId;
  if (!ctx.db || !sid) return;
  try { appendEvent(ctx.db, sid, "roll", payload); } catch { /* the log is best-effort */ }
}

/** Death saving throw at the start of a PC's turn while they are at 0 HP. The roll is written to the session log. */
export function rollCombatDeathSave(combatId: string, combatantId: string, ctx: ApplyBeatCtx) {
  const who = getCombat(combatId)?.combatants.find((c) => c.id === combatantId);
  if (!who?.isPc || who.hp > 0 || !ctx.db) return null;
  const sheet: any = getCharacter(ctx.db, who.id)?.sheet ?? {};
  if (sheet.deathSaves?.dead || sheet.deathSaves?.stable) return { face: null, saves: sheet.deathSaves, regain: 0, text: null as string | null };
  const roll = rollD20(0, "normal", ctx.rng ?? Math.random);
  const result = deathSaveRoll(sheet.deathSaves, roll.kept, d4Mod(combatId, combatantId, ctx.rng ?? Math.random));
  const text = deathSaveText(who.name, roll.kept, result.saves, result.regain);
  if (result.regain > 0) {
    try { updateCharacterHp(ctx.db, who.id, result.regain); } catch { /* */ }
    const cur: any = getCharacter(ctx.db, who.id)?.sheet ?? sheet;
    saveSheet(ctx.db, who.id, { ...cur, deathSaves: result.saves, conditions: (cur.conditions ?? []).filter((c: string) => c !== "unconscious" && c !== "dead") } as any);
    combatSetHp(combatId, who.id, Math.max(1, Number(getCharacter(ctx.db, who.id)?.sheet?.currentHp ?? 1)));
    mutateCombat(combatId, (s) => ({ ...s, combatants: s.combatants.map((c) => (c.id === who.id ? { ...c, conditions: c.conditions.filter((x) => x !== "unconscious" && x !== "dead") } : c)) }));
  } else {
    const conds = result.saves.dead ? [...new Set([...(sheet.conditions ?? []), "dead"])] : sheet.conditions;
    saveSheet(ctx.db, who.id, { ...sheet, deathSaves: result.saves, conditions: conds } as any);
    if (result.saves.dead) mutateCombat(combatId, (s) => applyCondition(s, who.id, "dead"));
  }
  logPlayerRoll(combatId, ctx, {
    characterName: who.name, kind: "save", label: "Death save", text, expr: "1d20",
    dice: [roll.kept], rolls: [roll.kept], total: roll.kept, nat20: roll.kept === 20, nat1: roll.kept === 1,
    outcome: result.saves.dead || (roll.kept !== 20 && roll.kept < 10) ? "failure" : "success",
  });
  mutateCombat(combatId, (s) => ({ ...s, announcements: [...(s.announcements ?? []), text].slice(-8) }));
  return { face: roll.kept, text, ...result };
}

function deathSavesForDowned(combatId: string, ctx: ApplyBeatCtx): { id: string; name: string; initiative: number; text: string; dead: boolean; face: number | null }[] {
  const out: { id: string; name: string; initiative: number; text: string; dead: boolean; face: number | null }[] = [];
  for (const c of getCombat(combatId)?.combatants ?? []) {
    if (!c.isPc || c.hp > 0) continue;
    const rolled = rollCombatDeathSave(combatId, c.id, ctx);
    if (!rolled?.text) continue;
    out.push({ id: c.id, name: c.name, initiative: c.initiative, text: rolled.text, dead: Boolean(rolled.saves.dead), face: rolled.face });
  }
  return out;
}

/** End the current turn (its riders), advance, then the next creature's start-of-turn riders and death save. One undo step. */
export function crossTurn(combatId: string, ctx: ApplyBeatCtx) {
  const before = getCombat(combatId);
  if (!before) throw new Error("No fight");
  batchCombat(combatId, () => {
    const ending = getCombat(combatId)?.combatants[getCombat(combatId)!.turnIndex];
    if (ending) applyTick(combatId, ending.id, "end", ctx);
    combatNextTurn(combatId);
    mutateCombat(combatId, (s) => ({ ...s, announcements: [] }));
    const up = getCombat(combatId)?.combatants[getCombat(combatId)!.turnIndex];
    const mode = getCombat(combatId)?.combatMode;
    if (mode !== "simultaneous" && up?.isPc && (getCombat(combatId)?.combatants.find((c) => c.id === up.id)?.hp ?? 1) <= 0) rollCombatDeathSave(combatId, up.id, ctx);
    if (up) applyTick(combatId, up.id, "start", ctx);
  });
  return getCombat(combatId)!;
}
