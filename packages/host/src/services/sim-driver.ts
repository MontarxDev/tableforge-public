/**
 * Simultaneous combat driver (Phase 3.3): the server runs the round so a table without a human DM
 * (or a busy one) never stalls.
 *
 *   planning ─(everyone ready / timer)→ reactions ─(short window)→ resolving: beats play one by one
 *   (attack rolls, damage, movement — engine-adjudicated, HP broadcast after each, hit/miss FX)
 *   → done: one AI montage narration beat, then the next round's planning window opens (monster
 *   intents filled) — unless the fight is over.
 *
 * The DM keeps manual control: advancing playback by hand switches the driver off for that round.
 */
import { worldFromMap, type CombatFx, type SimultaneousState } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import {
  advanceBeat,
  beginPlanning,
  buildResolve,
  fillMonsterIntents,
  getSimPlan,
  onSimPhase,
  persistHazardsToMap,
  resolveReaction,
  setDefaultReactionsCtx,
} from "./simultaneous.js";
import { getCombat } from "./combat.js";
import { getActiveMap } from "./battlemap.js";
import { getCampaign } from "./campaigns.js";
import { getTableSettings } from "./table-settings.js";
import { publish } from "./realtime.js";

export type SimDriverDeps = {
  db: Db;
  registry?: CatalogRegistry;
  /** recordCombat for the combat's campaign (map sync, HP broadcast, fx diff). */
  record: (campaignId: string, combatId: string) => void;
  /** One quiet AI DM narration beat (montage). Resolves when the narration is out. */
  narrate?: (campaignId: string, sessionId: string, cue: string) => Promise<void>;
  /** Shield-known check for the reaction window. */
  hasShield?: (campaignId: string, combatantId: string) => boolean;
};

const envMs = (k: string, d: number) => {
  const v = Number(process.env[k]);
  return Number.isFinite(v) && v >= 0 ? v : d;
};
const BEAT_MS = () => envMs("TF_SIM_BEAT_MS", 1700);
const REACTION_MS = () => envMs("TF_SIM_REACTION_MS", 8000);
const NEXT_ROUND_MS = () => envMs("TF_SIM_NEXT_MS", 2500);

let deps: SimDriverDeps | null = null;
const playing = new Map<string, ReturnType<typeof setTimeout>>();
const manual = new Set<string>();
const finished = new Set<string>(); // `${combatId}:${round}` rounds already wrapped up
let reactionGen = 0;

export function emitFx(campaignId: string, fx: CombatFx[]) {
  if (fx.length) publish(campaignId, { type: "fx", fx });
}

export function configureSimDriver(d: SimDriverDeps | null) {
  deps = d;
  if (!d) {
    onSimPhase(null);
    setDefaultReactionsCtx(null);
    return;
  }
  setDefaultReactionsCtx((campaignId) => ({ db: d.db, campaignId, hasShield: d.hasShield ? (id: string) => d.hasShield!(campaignId, id) : undefined }));
  onSimPhase((st) => {
    if (st.phase === "reactions") scheduleResolve(st);
    else if (st.phase === "done") void wrapUp(st);
  });
}

/** The DM is stepping through the montage by hand this round: stop auto-play. */
export function simManual(combatId: string, on: boolean) {
  if (on) {
    manual.add(combatId);
    stopPlay(combatId);
  } else manual.delete(combatId);
}

function stopPlay(combatId: string) {
  const t = playing.get(combatId);
  if (t) clearTimeout(t);
  playing.delete(combatId);
}

function scheduleResolve(st: SimultaneousState) {
  const pending = st.reactions.filter((r) => r.status === "pending").length;
  const combatId = st.combatId;
  const gen = ++reactionGen;
  const resume = st.beats.length > 0;
  setTimeout(() => {
    if (gen !== reactionGen) return;
    const cur = getSimPlan(combatId);
    if (!cur || cur.phase !== "reactions" || !deps) return;
    // Unanswered reactions lapse (the moment passed).
    for (const r of cur.reactions.filter((x) => x.status === "pending")) {
      try {
        resolveReaction(combatId, r.id, "skipped");
      } catch {
        /* already answered */
      }
    }
    if (resume && cur.beats.length > 0) {
      cur.phase = "resolving";
      autoPlay(combatId);
      return;
    }
    try {
      resolveNow(combatId);
    } catch (e: any) {
      console.warn("[sim] resolve:", e?.message ?? e);
    }
  }, pending ? REACTION_MS() : 400);
}

/** The player answered. Keep playing the montage instead of waiting out the clock. */
export function continueAfterReaction(combatId: string) {
  const st = getSimPlan(combatId);
  if (!st || st.phase !== "reactions") return;
  if (st.reactions.some((r) => r.status === "pending")) return;
  reactionGen += 1;
  if (!deps) return;
  st.phase = "resolving";
  autoPlay(combatId);
}

/** Build the montage (with map hazards for spell combos) and start auto-playing it. */
export function resolveNow(combatId: string) {
  const st = getSimPlan(combatId);
  if (!st || !deps) return;
  if (st.phase === "planning" || st.phase === "reactions") {
    let hazards: any[] = [];
    try {
      const m = getActiveMap(deps.db, st.campaignId);
      if (m) hazards = (m.world ? m.world.hazards : worldFromMap(m, m.world).hazards) ?? [];
    } catch {
      /* no map */
    }
    const out = buildResolve(combatId, { hazards });
    try {
      persistHazardsToMap(st.campaignId, deps.db, out.hazardPatch.hazards.filter((h: any) => String(h.id).startsWith("combo-") || ["steam", "shock", "fire", "web"].includes(h.kind)));
    } catch {
      /* best-effort */
    }
  }
  manual.delete(combatId);
  autoPlay(combatId);
}

export function autoPlay(combatId: string) {
  stopPlay(combatId);
  const step = () => {
    playing.delete(combatId);
    const st = getSimPlan(combatId);
    if (!st || !deps || manual.has(combatId) || st.phase !== "resolving") return;
    try {
      const campaign = getCampaign(deps.db, st.campaignId);
      advanceBeat(combatId, {
        db: deps.db,
        registry: deps.registry,
        catalogId: campaign?.catalogId,
        record: (id) => deps?.record(st.campaignId, id),
        fx: (fx) => emitFx(st.campaignId, fx),
      });
    } catch (e: any) {
      console.warn("[sim] beat:", e?.message ?? e);
      return;
    }
    const after = getSimPlan(combatId);
    if (after?.phase === "resolving") playing.set(combatId, setTimeout(step, BEAT_MS()));
  };
  playing.set(combatId, setTimeout(step, Math.min(600, BEAT_MS())));
}

/** Montage narration + the next planning window (or the end of the fight). */
async function wrapUp(st: SimultaneousState) {
  if (!deps) return;
  const key = `${st.combatId}:${st.round}`;
  if (finished.has(key)) return;
  finished.add(key);
  stopPlay(st.combatId);
  const d = deps;
  const combat = getCombat(st.combatId);
  if (!combat || combat.status !== "active") return;
  const foes = combat.combatants.filter((c) => !c.isPc && c.side !== "ally" && c.hp > 0);
  const pcsUp = combat.combatants.filter((c) => c.isPc && c.hp > 0);
  const lines = st.beats.filter((b) => b.outcome !== "skip" || /can't reach|down/.test(b.summary)).map((b, i) => `${i + 1}. ${b.summary}`);
  // A classic fight can take one simultaneous round (the DM opened it); afterwards it goes back to turns.
  const simFight = combat.combatMode === "simultaneous";
  const turnName = combat.combatants[combat.turnIndex ?? 0]?.name;
  const ending = !foes.length
    ? "Every foe is down: narrate the victory, then call end_encounter."
    : !pcsUp.length
      ? (st.beats.some((b) => /death save/i.test(b.summary))
        ? "Death saves are already in the beats — narrate those results."
        : "Every player character is down: narrate the party falling — death saves come next.")
      : simFight
        ? "Then say the next planning window is open — ask each player what they plan, without deciding for them."
        : `Then say the fight goes back to turns${turnName ? ` — it is ${turnName}'s turn` : ""}; ask that player what they do, without deciding for them.`;
  const cue = `[Table cue, not a player] Simultaneous round ${st.round} already resolved by the engine (HP, damage and movement applied — do NOT roll_dice, apply_damage, request_check or next_turn for these). Beats in order:\n${lines.join("\n")}\nNarrate them as ONE montage in 3–5 sentences. Use only the names, hits, and damage numbers in those beats. Do not add creatures, props, or wounds that are not listed. Never write a player character's words, thoughts or next action. ${ending}`;
  // The montage (or the engine beats, when the prose is rejected) lands in this round, before the next window.
  const narration = d.narrate ? d.narrate(st.campaignId, st.sessionId, cue).catch(() => {}) : Promise.resolve();
  await narration;
  if (!foes.length || !pcsUp.length || !simFight) return;
  setTimeout(() => {
    const now = getCombat(st.combatId);
    const plan = getSimPlan(st.combatId);
    if (!now || now.status !== "active" || !plan || plan.phase !== "done" || !deps) return;
    try {
      const settings = getTableSettings(d.db, st.campaignId);
      beginPlanning({ combatId: st.combatId, campaignId: st.campaignId, sessionId: st.sessionId, round: now.round, timerSec: settings.simPlanTimerSec });
      const campaign = getCampaign(d.db, st.campaignId);
      if (d.registry && campaign) fillMonsterIntents(st.combatId, { db: d.db, campaignId: st.campaignId, registry: d.registry, catalogId: campaign.catalogId });
    } catch (e: any) {
      console.warn("[sim] next round:", e?.message ?? e);
    }
  }, NEXT_ROUND_MS());
}
