/**
 * Countdown timers on a map. Round clocks tick when combat advances;
 * realtime clocks use a host deadline. At zero they can fire timer-zero rules.
 */
import type { BattleMap } from "./battlemap";

export const MAP_TIMER_KINDS = ["rounds", "realtime"] as const;
export type MapTimerKind = (typeof MAP_TIMER_KINDS)[number];

export type MapTimer = {
  id: string;
  name: string;
  kind: MapTimerKind;
  /** Remaining rounds, or remaining seconds when the clock is not running. */
  remaining: number;
  /** Original length (rounds or seconds). */
  duration: number;
  /** Realtime deadline (epoch ms) while the clock is running. */
  deadline?: number;
  running?: boolean;
  /** Players see the clock unless this is false. */
  visible?: boolean;
  expired?: boolean;
  /** Last combat round this timer was decremented for (idempotent ticks). */
  tickedAtRound?: number;
};

export function isMapTimerKind(s: unknown): s is MapTimerKind {
  return typeof s === "string" && (MAP_TIMER_KINDS as readonly string[]).includes(s);
}

export function remainingOf(t: MapTimer, now = Date.now()): number {
  if (t.expired) return 0;
  if (t.kind === "realtime" && t.running && t.deadline != null) return Math.max(0, Math.ceil((t.deadline - now) / 1000));
  return Math.max(0, t.remaining);
}

/** Player-visible clocks only, with remaining computed from the deadline. */
export function publicTimers(timers: MapTimer[] | undefined, now = Date.now()): MapTimer[] | undefined {
  const vis = (timers ?? [])
    .filter((t) => t.visible !== false)
    .map((t) => {
      const remaining = remainingOf(t, now);
      return {
        id: t.id,
        name: t.name,
        kind: t.kind,
        remaining,
        duration: t.duration,
        running: t.running,
        expired: Boolean(t.expired) || (Boolean(t.running) && remaining <= 0),
        ...(t.kind === "realtime" && t.deadline != null ? { deadline: t.deadline } : {}),
      };
    });
  return vis.length ? vis : undefined;
}

export function formatTimer(t: Pick<MapTimer, "kind" | "remaining" | "expired">, nowRemaining?: number): string {
  const n = nowRemaining ?? t.remaining;
  if (t.expired || n <= 0) return "0";
  if (t.kind === "rounds") return n === 1 ? "1 round" : `${n} rounds`;
  const m = Math.floor(n / 60);
  const s = n % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, "0")}` : `0:${String(s).padStart(2, "0")}`;
}

function replace(m: BattleMap, timers: MapTimer[]): BattleMap {
  return { ...m, timers };
}

export function upsertTimer(m: BattleMap, timer: MapTimer): BattleMap {
  const list = m.timers ?? [];
  return replace(m, list.some((t) => t.id === timer.id) ? list.map((t) => (t.id === timer.id ? timer : t)) : [...list, timer]);
}

export function removeTimer(m: BattleMap, id: string): BattleMap {
  return replace(m, (m.timers ?? []).filter((t) => t.id !== id));
}

export function startTimer(m: BattleMap, id: string, now = Date.now(), combatRound?: number): BattleMap {
  return replace(
    m,
    (m.timers ?? []).map((t) => {
      if (t.id !== id || t.expired) return t;
      const remaining = remainingOf(t, now);
      if (remaining <= 0) return { ...t, remaining: 0, running: false, expired: true, deadline: undefined };
      if (t.kind === "realtime") return { ...t, running: true, expired: false, remaining, deadline: now + remaining * 1000 };
      return { ...t, running: true, expired: false, remaining, ...(combatRound != null ? { tickedAtRound: combatRound } : {}) };
    }),
  );
}

export function pauseTimer(m: BattleMap, id: string, now = Date.now()): BattleMap {
  return replace(
    m,
    (m.timers ?? []).map((t) => {
      if (t.id !== id || !t.running) return t;
      const remaining = remainingOf(t, now);
      return { ...t, running: false, remaining, deadline: undefined, expired: remaining <= 0 };
    }),
  );
}

function expire(t: MapTimer): MapTimer {
  return { ...t, remaining: 0, running: false, expired: true, deadline: undefined };
}

export type TimerTick = { type: "round"; combatRound?: number } | { type: "realtime"; now?: number };

/** Advance running clocks. Returns ids that just hit zero (so the host can fire timer-zero rules). */
export function tickTimers(m: BattleMap, ev: TimerTick, now = Date.now()): { map: BattleMap; expired: string[] } {
  const expired: string[] = [];
  const timers = (m.timers ?? []).map((t) => {
    if (!t.running || t.expired) return t;
    if (ev.type === "round") {
      if (t.kind !== "rounds") return t;
      if (ev.combatRound != null && t.tickedAtRound === ev.combatRound) return t;
      const next = t.remaining - 1;
      if (next <= 0) {
        expired.push(t.id);
        return expire({ ...t, tickedAtRound: ev.combatRound });
      }
      return { ...t, remaining: next, tickedAtRound: ev.combatRound };
    }
    if (t.kind !== "realtime") return t;
    const left = remainingOf(t, ev.now ?? now);
    if (left > 0) return { ...t, remaining: left };
    expired.push(t.id);
    return expire(t);
  });
  return { map: replace(m, timers), expired };
}

export function findTimer(m: Pick<BattleMap, "timers">, id: string): MapTimer | undefined {
  return (m.timers ?? []).find((t) => t.id === id);
}
