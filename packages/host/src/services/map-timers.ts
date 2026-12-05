import { fireEvent } from "./map-triggers.js";
import { getActiveMap, getMap, mapsWithRunningClocks, saveMap } from "./battlemap.js";
import { startTimer, tickTimers, type TimerTick } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { BattleMap } from "@tableforge/shared";

/** Tick clocks on a map and fire timer-zero rules for any that just ran out. */
export function applyTimerTick(db: Db, m: BattleMap, ev: TimerTick, now = Date.now(), reason = "timer"): BattleMap {
  const { map: ticked, expired } = tickTimers(m, ev, now);
  let map = saveMap(db, ticked, reason);
  for (const id of expired) {
    const out = fireEvent(db, map, { type: "timer-zero", timerId: id }, reason);
    map = out.map;
  }
  scheduleRealtimeTimers(db, map, now);
  return map;
}

export function tickCampaignRoundTimers(db: Db, campaignId: string, combatRound: number): BattleMap | null {
  const m = getActiveMap(db, campaignId);
  if (!m || !(m.timers ?? []).some((t) => t.running && t.kind === "rounds" && !t.expired)) return m;
  return applyTimerTick(db, m, { type: "round", combatRound }, Date.now(), "timer-round");
}

export function tickCampaignRealtimeTimers(db: Db, campaignId: string, now = Date.now()): BattleMap | null {
  const m = getActiveMap(db, campaignId);
  if (!m || !(m.timers ?? []).some((t) => t.running && t.kind === "realtime" && !t.expired)) return m;
  return applyTimerTick(db, m, { type: "realtime", now }, now, "timer-realtime");
}

const lastRound = new Map<string, number>();

/** Combat moved to a new round: tick round clocks, then fire "round N" rules (and "else by round N" deadlines) once. */
export function onCombatRound(db: Db, campaignId: string, combatRound: number): BattleMap | null {
  let m = tickCampaignRoundTimers(db, campaignId, combatRound);
  if (!m || lastRound.get(campaignId) === combatRound) return m;
  lastRound.set(campaignId, combatRound);
  if ((m.triggers ?? []).some((t) => t.enabled !== false && (t.when.type === "round" || t.elseRound != null))) {
    m = fireEvent(db, m, { type: "round", round: combatRound }, "trigger").map;
  }
  return m;
}

const realtimeTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

/** Make sure running "seconds" clocks on this map actually run out on the host and fire their rules. */
export function scheduleRealtimeTimers(db: Db, m: BattleMap, now = Date.now()) {
  for (const t of m.timers ?? []) {
    if (t.kind !== "realtime" || !t.running || t.expired || t.deadline == null) continue;
    const key = `${m.id}:${t.id}`;
    const prev = realtimeTimeouts.get(key);
    if (prev) clearTimeout(prev);
    const handle = setTimeout(() => {
      realtimeTimeouts.delete(key);
      try {
        const cur = getMap(db, m.id);
        if (cur) applyTimerTick(db, cur, { type: "realtime", now: Date.now() }, Date.now(), "timer-realtime");
      } catch {
        /* map deleted or db closed */
      }
    }, Math.max(0, t.deadline - now) + 150);
    (handle as any).unref?.();
    realtimeTimeouts.set(key, handle);
  }
}

export function startMapTimer(db: Db, m: BattleMap, id: string, now = Date.now(), combatRound?: number): BattleMap {
  return saveMap(db, startTimer(m, id, now, combatRound), "timer-start");
}

export function mapById(db: Db, id: string) {
  return getMap(db, id);
}

/**
 * Host start: re-arm every running "seconds" clock saved in the database. Clocks whose deadline
 * passed while the host was down run out right away and fire their rules.
 */
export function resumeRealtimeTimers(db: Db, now = Date.now()): number {
  let n = 0;
  try {
    for (const m of mapsWithRunningClocks(db)) {
      scheduleRealtimeTimers(db, m, now);
      n += (m.timers ?? []).filter((t) => t.kind === "realtime" && t.running && !t.expired).length;
    }
  } catch {
    /* no battle_maps table yet */
  }
  return n;
}

/** Test hook: forget scheduled clocks (simulates a host restart). */
export function clearRealtimeTimers() {
  for (const h of realtimeTimeouts.values()) clearTimeout(h);
  realtimeTimeouts.clear();
}
