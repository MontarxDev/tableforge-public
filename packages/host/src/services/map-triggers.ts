import { randomUUID } from "node:crypto";
import {
  TRIGGER_ACTION_TYPES,
  TRIGGER_WHEN_TYPES,
  enabledTriggers,
  fireTrigger,
  isSceneMood,
  isSfxId,
  WEATHER_AMBIENCE,
  isMapWeather,
  planUndo,
  type UndoPlan,
  type BattleMap,
  type TriggerAction,
  type TriggerEvent,
  type TriggerFireResult,
  type TriggerSideEffect,
  type TriggerWhen,
  type MapTrigger,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { saveMap, withMonsterStats } from "./battlemap.js";
import { scheduleRealtimeTimers } from "./map-timers.js";
import { setAmbienceOverlay, setSceneMood } from "./audio-state.js";
import { appendEvent } from "./event-log.js";
import { latestSessionId } from "./spellbook.js";
import { showOnTable } from "./handouts.js";

export function isTriggerWhen(w: any): w is TriggerWhen {
  if (!w || typeof w !== "object" || !TRIGGER_WHEN_TYPES.includes(w.type)) return false;
  switch (w.type) {
    case "trap":
      return typeof w.tokenId === "string" && w.tokenId.length > 0;
    case "enter-zone":
      return w.zone && Number.isFinite(w.zone.x) && Number.isFinite(w.zone.y) && Number.isFinite(w.zone.w) && Number.isFinite(w.zone.h);
    case "door-opened":
      return Number.isFinite(w.x) && Number.isFinite(w.y);
    case "creature-dies":
      return w.tokenId == null || typeof w.tokenId === "string";
    case "hp-below":
      return typeof w.tokenId === "string" && Number.isFinite(w.hp);
    case "round":
      return Number.isFinite(w.n);
    case "dm-button":
      return typeof w.label === "string" && w.label.trim().length > 0;
    case "skill-check-fails":
      return w.skill == null || typeof w.skill === "string";
    case "timer-zero":
      return typeof w.timerId === "string" && w.timerId.length > 0;
    default:
      return false;
  }
}

export function isTriggerAction(a: any): a is TriggerAction {
  if (!a || typeof a !== "object" || !TRIGGER_ACTION_TYPES.includes(a.type)) return false;
  switch (a.type) {
    case "spawn":
      return Array.isArray(a.tokens) && a.tokens.every((t: any) => t && typeof t.name === "string" && Number.isFinite(t.x) && Number.isFinite(t.y));
    case "move":
      return typeof a.tokenId === "string" && Number.isFinite(a.x) && Number.isFinite(a.y);
    case "reveal":
    case "hide":
      return typeof a.tokenId === "string";
    case "go-to-stage":
      return typeof a.stageId === "string";
    case "play-sound":
      return typeof a.soundId === "string";
    case "change-music":
      return a.trackId === null || typeof a.trackId === "string";
    case "reveal-fog":
      return Array.isArray(a.cells) || (a.rect && Number.isFinite(a.rect.x));
    case "show-narration":
      return typeof a.text === "string";
    case "show-handout":
      return typeof a.handoutId === "string";
    case "start-combat":
      return true;
    case "set-weather":
      return typeof a.weather === "string";
    case "start-timer":
      return typeof a.timerId === "string";
    default:
      return false;
  }
}

export function parseTriggerBody(b: any, fallback?: MapTrigger): MapTrigger | null {
  const when = b.when ?? fallback?.when;
  const then = b.then ?? fallback?.then;
  if (!isTriggerWhen(when) || !Array.isArray(then) || !then.length || !then.every(isTriggerAction)) return null;
  const els = b.else !== undefined ? b.else : fallback?.else;
  if (els != null && (!Array.isArray(els) || !els.every(isTriggerAction))) return null;
  const rawElseRound = "elseRound" in b ? b.elseRound : fallback?.elseRound;
  const elseRound = rawElseRound == null || rawElseRound === "" ? undefined : Number.isFinite(Number(rawElseRound)) ? Math.max(1, Math.min(99, Math.floor(Number(rawElseRound)))) : undefined;
  const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 80) : fallback?.name ?? "New rule";
  return {
    id: fallback?.id ?? randomUUID(),
    name,
    when,
    then,
    ...(els?.length ? { else: els } : {}),
    enabled: typeof b.enabled === "boolean" ? b.enabled : fallback?.enabled,
    once: typeof b.once === "boolean" ? b.once : fallback?.once,
    firedCount: fallback?.firedCount ?? 0,
    ...(elseRound != null ? { elseRound } : {}),
  };
}

export function runTriggers(m: BattleMap, ev: TriggerEvent): { map: BattleMap; results: TriggerFireResult[]; effects: TriggerSideEffect[] } {
  let map = m;
  const results: TriggerFireResult[] = [];
  const effects: TriggerSideEffect[] = [];
  for (const t of enabledTriggers(map)) {
    const r = fireTrigger(map, t, ev, {
      logId: randomUUID(),
      at: new Date().toISOString(),
      newTokenId: () => randomUUID(),
    });
    if (!r) continue;
    map = r.map;
    results.push(r);
    effects.push(...r.effects);
  }
  return { map, results, effects };
}

export function applyTriggerEffects(db: Db, campaignId: string, effects: TriggerSideEffect[]) {
  for (const e of effects) {
    if (e.type === "music") {
      const mood = e.mood && isSceneMood(e.mood) ? e.mood : null;
      setSceneMood(db, campaignId, mood, "dm");
    }
    if (e.type === "sound" && isSfxId(e.soundId)) {
      const sid = latestSessionId(db, campaignId);
      if (sid) appendEvent(db, sid, "sfx", { sfx: e.soundId });
    }
    if (e.type === "handout") {
      try {
        showOnTable(db, e.handoutId, true, { sessionId: latestSessionId(db, campaignId) });
      } catch {
        /* missing or already gone */
      }
    }
    if (e.type === "weather") {
      const loop = isMapWeather(e.weather) ? WEATHER_AMBIENCE[e.weather] : null;
      setAmbienceOverlay(db, campaignId, loop ?? null);
    }
  }
}

/** SRD stats for spawned creatures; the log's "after" snapshot gets them too so undo still matches. */
function withStatsKeepingLog(db: Db, campaignId: string, map: BattleMap, spawned: Set<string>): BattleMap {
  const next = withMonsterStats(db, campaignId, map, spawned);
  if (next === map) return map;
  const byId = new Map(next.tokens.map((t) => [t.id, t]));
  const triggerLog = (next.triggerLog ?? []).map((l) =>
    l.after ? { ...l, after: { ...l.after, tokens: l.after.tokens.map((t) => (spawned.has(t.id) ? { ...(byId.get(t.id) ?? t) } : t)) } } : l,
  );
  return { ...next, triggerLog };
}

/** Persist matching triggers. Returns the (possibly unchanged) map. */
export function fireEvent(db: Db, m: BattleMap, ev: TriggerEvent, reason = "trigger"): { map: BattleMap; results: TriggerFireResult[]; effects: TriggerSideEffect[] } {
  const out = runTriggers(m, ev);
  if (!out.results.length) return { map: m, results: [], effects: [] };
  const before = new Set(m.tokens.map((t) => t.id));
  const spawned = new Set(out.map.tokens.filter((t) => !before.has(t.id)).map((t) => t.id));
  const saved = saveMap(db, withStatsKeepingLog(db, m.campaignId, out.map, spawned), reason);
  applyTriggerEffects(db, m.campaignId, out.effects);
  if (out.effects.some((e) => e.type === "timer")) scheduleRealtimeTimers(db, saved);
  return { ...out, map: saved };
}

/** Dry-run: evaluate without save or side effects. */
export function testEvent(m: BattleMap, ev: TriggerEvent) {
  return runTriggers(m, ev);
}

export function undoLog(db: Db, m: BattleMap, logId: string): { map: BattleMap; plan: UndoPlan } | null {
  const out = planUndo(m, logId);
  if (!out) return null;
  const saved = saveMap(db, out.map, "trigger-undo");
  // Put the room's sound back with the weather / music this undo restored.
  if ((m.weather ?? null) !== (saved.weather ?? null)) {
    const loop = saved.weather && isMapWeather(saved.weather) ? WEATHER_AMBIENCE[saved.weather] : null;
    setAmbienceOverlay(db, m.campaignId, loop ?? null);
  }
  if ((m.stageMusic ?? null) !== (saved.stageMusic ?? null)) {
    setSceneMood(db, m.campaignId, saved.stageMusic && isSceneMood(saved.stageMusic) ? saved.stageMusic : null, "dm");
  }
  return { map: saved, plan: out.plan };
}
