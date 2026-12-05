import { startTimer } from "./map-timers";
import type { MapTimer } from "./map-timers";
/**
 * If/then map triggers for the DM Build view.
 * WHEN a condition matches an event, THEN (or ELSE) a list of actions runs.
 * Pure evaluation and apply, so the host can persist, log, undo, or dry-run.
 */
import { revealCells, type BattleMap, type MapToken } from "./battlemap";
import { applyStage, findStage } from "./map-stage";
import { WEATHER_LIGHTING, isMapWeather } from "./map-weather";

export const TRIGGER_WHEN_TYPES = [
  "trap",
  "enter-zone",
  "door-opened",
  "creature-dies",
  "hp-below",
  "round",
  "dm-button",
  "skill-check-fails",
  "timer-zero",
] as const;
export type TriggerWhenType = (typeof TRIGGER_WHEN_TYPES)[number];

export type MapZone = { x: number; y: number; w: number; h: number };

export type TriggerWhen =
  | { type: "trap"; tokenId: string }
  | { type: "enter-zone"; zone: MapZone; tokenId?: string }
  | { type: "door-opened"; x: number; y: number }
  | { type: "creature-dies"; tokenId?: string }
  | { type: "hp-below"; tokenId: string; hp: number }
  | { type: "round"; n: number }
  | { type: "dm-button"; label: string }
  | { type: "skill-check-fails"; skill?: string }
  | { type: "timer-zero"; timerId: string };

export const TRIGGER_ACTION_TYPES = [
  "spawn",
  "move",
  "reveal",
  "hide",
  "go-to-stage",
  "play-sound",
  "change-music",
  "reveal-fog",
  "show-narration",
  "show-handout",
  "start-combat",
  "set-weather",
  "start-timer",
] as const;
export type TriggerActionType = (typeof TRIGGER_ACTION_TYPES)[number];

export type SpawnSpec = { name: string; kind?: MapToken["kind"]; x: number; y: number; size?: number; hidden?: boolean; monsterSlug?: string | null; artUrl?: string | null; hp?: number | null; journalEntryId?: string | null };

export type TriggerAction =
  | { type: "spawn"; tokens: SpawnSpec[] }
  | { type: "move"; tokenId: string; x: number; y: number }
  | { type: "reveal"; tokenId: string }
  | { type: "hide"; tokenId: string }
  | { type: "go-to-stage"; stageId: string }
  | { type: "play-sound"; soundId: string }
  | { type: "change-music"; trackId: string | null }
  | { type: "reveal-fog"; cells?: { x: number; y: number }[]; rect?: MapZone }
  | { type: "show-narration"; text: string }
  | { type: "show-handout"; handoutId: string }
  | { type: "start-combat" }
  | { type: "set-weather"; weather: string }
  | { type: "start-timer"; timerId: string };

export type MapTrigger = {
  id: string;
  name: string;
  when: TriggerWhen;
  then: TriggerAction[];
  else?: TriggerAction[];
  enabled?: boolean;
  once?: boolean;
  firedCount?: number;
  /** "Else by round N": if the WHEN has not happened by combat round N, run ELSE then. */
  elseRound?: number;
};

export type TriggerEvent = {
  type: TriggerWhenType;
  tokenId?: string;
  x?: number;
  y?: number;
  hp?: number;
  round?: number;
  skill?: string;
  buttonLabel?: string;
  timerId?: string;
  /** When false, this is a resolution of the WHEN that did not happen and fires ELSE. Default true. */
  happened?: boolean;
};

export type TriggerSideEffect =
  | { type: "music"; mood: string | null }
  | { type: "sound"; soundId: string }
  | { type: "narration"; text: string }
  | { type: "handout"; handoutId: string }
  | { type: "start-combat" }
  | { type: "weather"; weather: string }
  | { type: "timer"; timerId: string };

export type TriggerUndo = {
  tokens: MapToken[];
  fogRevealed: string[];
  lighting: BattleMap["lighting"];
  background: BattleMap["background"];
  activeStageId: BattleMap["activeStageId"];
  stageMusic: BattleMap["stageMusic"];
  weather: BattleMap["weather"];
  triggers: MapTrigger[];
  timers: MapTimer[];
};

export type TriggerLogEntry = {
  id: string;
  triggerId: string;
  name: string;
  usedElse: boolean;
  at: string;
  /** The map just before this firing. */
  undo: TriggerUndo;
  /** The map just after this firing. Undo only reverts what still matches this (later edits are kept). */
  after?: TriggerUndo;
};

export type TriggerFireResult = {
  map: BattleMap;
  usedElse: boolean;
  actions: TriggerAction[];
  effects: TriggerSideEffect[];
  log: TriggerLogEntry;
};

const inZone = (z: MapZone, x: number, y: number) => x >= z.x && y >= z.y && x < z.x + z.w && y < z.y + z.h;

/** Same subject as the WHEN (this trap, this door, this check), ignoring whether it actually happened. */
export function subjectMatches(when: TriggerWhen, ev: TriggerEvent): boolean {
  if (when.type !== ev.type) return false;
  switch (when.type) {
    case "trap":
      return ev.tokenId === when.tokenId;
    case "enter-zone":
      if (ev.x == null || ev.y == null || !inZone(when.zone, ev.x, ev.y)) return false;
      return !when.tokenId || when.tokenId === ev.tokenId;
    case "door-opened":
      return ev.x === when.x && ev.y === when.y;
    case "creature-dies":
      return !when.tokenId || when.tokenId === ev.tokenId;
    case "hp-below":
      return ev.tokenId === when.tokenId;
    case "round":
      return ev.round === when.n;
    case "dm-button":
      return ev.buttonLabel === when.label;
    case "skill-check-fails":
      return !when.skill || when.skill.toLowerCase() === (ev.skill ?? "").toLowerCase();
    case "timer-zero":
      return ev.timerId === when.timerId;
  }
}

export function whenMatches(when: TriggerWhen, ev: TriggerEvent): boolean {
  if (!subjectMatches(when, ev)) return false;
  if (when.type === "hp-below") return ev.hp != null && ev.hp < when.hp;
  return ev.happened !== false;
}

export function shouldFire(t: MapTrigger, ev: TriggerEvent): { fire: boolean; usedElse: boolean } {
  if (t.enabled === false) return { fire: false, usedElse: false };
  if (t.once && (t.firedCount ?? 0) > 0) return { fire: false, usedElse: false };
  // Deadline: the WHEN never happened and combat has reached the else round.
  if (ev.type === "round" && t.when.type !== "round" && t.elseRound != null && ev.round === t.elseRound) {
    if ((t.firedCount ?? 0) === 0 && t.else?.length) return { fire: true, usedElse: true };
    return { fire: false, usedElse: false };
  }
  if (!subjectMatches(t.when, ev)) return { fire: false, usedElse: false };
  if (whenMatches(t.when, ev)) return { fire: true, usedElse: false };
  if (t.else?.length) return { fire: true, usedElse: true };
  return { fire: false, usedElse: false };
}

export function snapshotUndo(m: BattleMap): TriggerUndo {
  return {
    tokens: m.tokens.map((t) => ({ ...t })),
    fogRevealed: m.fog.revealed.slice(),
    lighting: m.lighting,
    background: m.background,
    activeStageId: m.activeStageId,
    stageMusic: m.stageMusic,
    weather: m.weather,
    triggers: (m.triggers ?? []).map((x) => ({ ...x, when: { ...x.when }, then: x.then.map((a) => ({ ...a })), else: x.else?.map((a) => ({ ...a })) })),
    timers: (m.timers ?? []).map((x) => ({ ...x })),
  };
}

export function applyUndo(m: BattleMap, undo: TriggerUndo): BattleMap {
  return {
    ...m,
    tokens: undo.tokens.map((t) => ({ ...t })),
    fog: { ...m.fog, revealed: undo.fogRevealed.slice() },
    lighting: undo.lighting,
    background: undo.background,
    activeStageId: undo.activeStageId,
    stageMusic: undo.stageMusic,
    weather: undo.weather,
    triggers: undo.triggers.map((x) => ({ ...x, when: { ...x.when }, then: x.then.map((a) => ({ ...a })), else: x.else?.map((a) => ({ ...a })) })),
    timers: (undo.timers ?? []).map((x) => ({ ...x })),
  };
}

function cellsFromRect(r: MapZone): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) out.push({ x, y });
  return out;
}

export function applyActions(m: BattleMap, actions: TriggerAction[], newId: (i: number) => string): { map: BattleMap; effects: TriggerSideEffect[] } {
  let map = m;
  const effects: TriggerSideEffect[] = [];
  for (const a of actions) {
    if (a.type === "spawn") {
      const added: MapToken[] = a.tokens.map((s, i) => ({
        id: newId(i),
        name: s.name,
        kind: s.kind ?? "monster",
        x: s.x,
        y: s.y,
        size: s.size ?? 1,
        hidden: s.hidden,
        monsterSlug: s.monsterSlug ?? null,
        artUrl: s.artUrl ?? null,
        hp: s.hp ?? null,
        maxHp: s.hp ?? null,
        journalEntryId: s.journalEntryId ?? null,
      }));
      map = { ...map, tokens: [...map.tokens, ...added] };
    } else if (a.type === "move") {
      map = { ...map, tokens: map.tokens.map((t) => (t.id === a.tokenId ? { ...t, x: a.x, y: a.y } : t)) };
    } else if (a.type === "reveal" || a.type === "hide") {
      const hidden = a.type === "hide";
      map = { ...map, tokens: map.tokens.map((t) => (t.id === a.tokenId ? { ...t, hidden } : t)) };
    } else if (a.type === "go-to-stage") {
      const stage = findStage(map, a.stageId);
      if (stage) map = applyStage(map, stage);
    } else if (a.type === "reveal-fog") {
      const cells = [...(a.cells ?? []), ...(a.rect ? cellsFromRect(a.rect) : [])];
      if (cells.length) map = { ...map, fog: { ...map.fog, revealed: revealCells(map, cells, "1") } };
    } else if (a.type === "change-music") {
      map = { ...map, stageMusic: a.trackId };
      effects.push({ type: "music", mood: a.trackId });
    } else if (a.type === "play-sound") effects.push({ type: "sound", soundId: a.soundId });
    else if (a.type === "show-narration") effects.push({ type: "narration", text: a.text });
    else if (a.type === "show-handout") effects.push({ type: "handout", handoutId: a.handoutId });
    else if (a.type === "start-combat") effects.push({ type: "start-combat" });
    else if (a.type === "set-weather") {
      const weather = isMapWeather(a.weather) ? a.weather : "clear";
      map = { ...map, weather: weather === "clear" ? null : weather, ...(WEATHER_LIGHTING[weather] ? { lighting: WEATHER_LIGHTING[weather] } : {}) };
      effects.push({ type: "weather", weather });
    }
    else if (a.type === "start-timer") {
      map = startTimer(map, a.timerId);
      effects.push({ type: "timer", timerId: a.timerId });
    }
  }
  return { map, effects };
}

export function fireTrigger(m: BattleMap, t: MapTrigger, ev: TriggerEvent, ids: { logId: string; at: string; newTokenId: (i: number) => string }): TriggerFireResult | null {
  const { fire, usedElse } = shouldFire(t, ev);
  if (!fire) return null;
  const actions = usedElse ? (t.else ?? []) : t.then;
  const undo = snapshotUndo(m);
  const applied = applyActions(m, actions, ids.newTokenId);
  const list = applied.map.triggers ?? m.triggers ?? [];
  const bumped = { ...t, firedCount: (t.firedCount ?? 0) + 1 };
  const triggers = list.some((x) => x.id === t.id) ? list.map((x) => (x.id === t.id ? bumped : x)) : [...list, bumped];
  const fired: BattleMap = { ...applied.map, triggers };
  const log: TriggerLogEntry = { id: ids.logId, triggerId: t.id, name: t.name, usedElse, at: ids.at, undo, after: snapshotUndo(fired) };
  // Keep the last 30 firings (each carries before/after snapshots for undo).
  const map: BattleMap = { ...fired, triggerLog: [...(m.triggerLog ?? []), log].slice(-30) };
  return { map, usedElse, actions, effects: applied.effects, log };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const SCALARS = ["lighting", "background", "activeStageId", "stageMusic", "weather"] as const;
type Scalar = (typeof SCALARS)[number];
const SCALAR_LABEL: Record<Scalar, string> = { lighting: "lighting", background: "background", activeStageId: "stage", stageMusic: "music", weather: "weather" };

export type UndoPlan = {
  /** What this undo will put back, in plain words ("Removes Goblin ×3", "Weather back to clear"). */
  reverts: string[];
  /** Things this firing changed that were changed again later, so undo leaves them alone. */
  keeps: string[];
};

/**
 * Undo only this firing's own effects: each token, fog cell, setting and clock it changed goes back,
 * unless something later changed it again (then the later change is kept).
 * Log entries from before `after` was recorded fall back to restoring the whole snapshot.
 */
export function planUndo(m: BattleMap, logId: string): { map: BattleMap; plan: UndoPlan } | null {
  const log = (m.triggerLog ?? []).find((l) => l.id === logId);
  if (!log) return null;
  const rest = (m.triggerLog ?? []).filter((l) => l.id !== logId);
  if (!log.after) {
    return { map: { ...applyUndo(m, log.undo), triggerLog: rest }, plan: { reverts: ["Everything back to how it was before this rule fired"], keeps: [] } };
  }
  const before = log.undo;
  const after = log.after;
  const reverts: string[] = [];
  const keeps: string[] = [];
  const beforeTok = new Map(before.tokens.map((t) => [t.id, t]));
  const afterTok = new Map(after.tokens.map((t) => [t.id, t]));
  let tokens = m.tokens.slice();
  const removed: string[] = [];
  // Tokens this firing added: take them off again.
  for (const t of after.tokens) {
    if (beforeTok.has(t.id)) continue;
    if (tokens.some((x) => x.id === t.id)) {
      tokens = tokens.filter((x) => x.id !== t.id);
      removed.push(t.name);
    }
  }
  if (removed.length) {
    const counts = new Map<string, number>();
    for (const n of removed) counts.set(n, (counts.get(n) ?? 0) + 1);
    reverts.push(`Removes ${[...counts].map(([n, c]) => (c > 1 ? `${n} ×${c}` : n)).join(", ")}`);
  }
  // Tokens this firing moved, hid or revealed: put back only if nobody touched them since.
  // Rules only move, hide or reveal existing tokens, so only those fields are compared and put back
  // (HP, art and other edits made since are never touched).
  const pos = (t: MapToken) => ({ x: t.x, y: t.y, hidden: Boolean(t.hidden) });
  for (const b of before.tokens) {
    const a = afterTok.get(b.id);
    if (a && same(pos(a), pos(b))) continue;
    const cur = tokens.find((x) => x.id === b.id);
    if (!a) {
      if (!cur) {
        tokens.push({ ...b });
        reverts.push(`Brings back ${b.name}`);
      }
      continue;
    }
    if (!cur) continue;
    if (same(pos(cur), pos(a))) {
      tokens = tokens.map((x) => (x.id === b.id ? { ...x, x: b.x, y: b.y, hidden: b.hidden } : x));
      reverts.push(`${b.name} back to how it was`);
    } else keeps.push(`${b.name} (changed again later)`);
  }
  // Fog: hide again the cells this firing uncovered.
  // Fog rows are strings of "0"/"1"…; re-cover each square this firing uncovered, if it is still as the firing left it.
  let covered = 0;
  const fogRevealed = m.fog.revealed.map((row, y) => {
    const b = before.fogRevealed[y] ?? "";
    const a = after.fogRevealed[y] ?? "";
    if (a === b) return row;
    const chars = row.split("");
    for (let x = 0; x < chars.length; x++) {
      if (a[x] !== b[x] && chars[x] === a[x] && b[x] != null) {
        chars[x] = b[x];
        covered++;
      }
    }
    return chars.join("");
  });
  if (covered) reverts.push(`Covers ${covered} fog square${covered === 1 ? "" : "s"} again`);
  // Lighting, weather, stage, music, background.
  const scalars: Partial<Pick<BattleMap, Scalar>> = {};
  for (const k of SCALARS) {
    if (same(before[k], after[k])) continue;
    if (same(m[k], after[k])) {
      (scalars as any)[k] = before[k];
      reverts.push(`${SCALAR_LABEL[k][0].toUpperCase()}${SCALAR_LABEL[k].slice(1)} back to ${before[k] ?? (k === "weather" ? "clear" : "none")}`);
    } else keeps.push(`${SCALAR_LABEL[k]} (changed again later)`);
  }
  // Clocks this firing started or changed.
  const beforeTimers = new Map(before.timers.map((t) => [t.id, t]));
  const afterTimers = new Map((after.timers ?? []).map((t) => [t.id, t]));
  const timers = (m.timers ?? []).map((cur) => {
    const b = beforeTimers.get(cur.id);
    const a = afterTimers.get(cur.id);
    if (!b || !a || same(a, b)) return cur;
    if (same(cur, a)) {
      reverts.push(`Clock "${cur.name || cur.id}" back to how it was`);
      return { ...b };
    }
    keeps.push(`clock "${cur.name || cur.id}" (changed again later)`);
    return cur;
  });
  // The rule itself can fire again (one fewer firing); every other rule is left as it is now.
  const triggers = (m.triggers ?? []).map((t) => (t.id === log.triggerId ? { ...t, firedCount: Math.max(0, (t.firedCount ?? 1) - 1) } : t));
  if (!reverts.length) reverts.push("Nothing left to put back (it was all changed again later)");
  return { map: { ...m, ...scalars, tokens, fog: { ...m.fog, revealed: fogRevealed }, timers, triggers, triggerLog: rest }, plan: { reverts, keeps } };
}

export function undoTriggerLog(m: BattleMap, logId: string): BattleMap | null {
  return planUndo(m, logId)?.map ?? null;
}

/** "Removes Goblin ×3 · Weather back to clear" for an Undo button's label/tooltip. */
export function describeUndo(m: BattleMap, logId: string): string {
  const p = planUndo(m, logId)?.plan;
  if (!p) return "";
  return [p.reverts.join(" · "), p.keeps.length ? `Keeps later changes: ${p.keeps.join(", ")}` : ""].filter(Boolean).join(". ");
}

export function enabledTriggers(m: Pick<BattleMap, "triggers">): MapTrigger[] {
  return (m.triggers ?? []).filter((t) => t.enabled !== false);
}

/** A made-up event that satisfies (or, with happened=false, resolves without) this WHEN. For dry runs. */
export function sampleEvent(when: TriggerWhen, happened = true): TriggerEvent {
  const ev: TriggerEvent = { type: when.type, happened };
  if (when.type === "trap") ev.tokenId = when.tokenId;
  if (when.type === "enter-zone") {
    ev.x = when.zone.x;
    ev.y = when.zone.y;
    ev.tokenId = when.tokenId;
  }
  if (when.type === "door-opened") {
    ev.x = when.x;
    ev.y = when.y;
  }
  if (when.type === "creature-dies") ev.tokenId = when.tokenId;
  if (when.type === "hp-below") {
    ev.tokenId = when.tokenId;
    ev.hp = happened ? when.hp - 1 : when.hp;
  }
  if (when.type === "round") ev.round = when.n;
  if (when.type === "dm-button") ev.buttonLabel = when.label;
  if (when.type === "skill-check-fails") ev.skill = when.skill;
  if (when.type === "timer-zero") ev.timerId = when.timerId;
  return ev;
}

export type RuleCheck = {
  id: string;
  name: string;
  enabled: boolean;
  /** THEN would run if the WHEN happened now. */
  thenFires: boolean;
  /** ELSE would run if it did not (or at the else round). */
  elseFires: boolean;
  /** Plain-words problems that would stop this rule from doing what it says. */
  problems: string[];
};

function actionProblems(m: BattleMap, actions: TriggerAction[], label: string): string[] {
  const out: string[] = [];
  const has = (id: string) => m.tokens.some((t) => t.id === id);
  const inMap = (x: number, y: number) => x >= 0 && y >= 0 && x < m.cols && y < m.rows;
  for (const a of actions) {
    if (a.type === "spawn") {
      if (!a.tokens.length) out.push(`${label}: spawn has no creatures`);
      if (a.tokens.some((t) => !inMap(t.x, t.y))) out.push(`${label}: a spawn square is off the map`);
    }
    if ((a.type === "move" || a.type === "reveal" || a.type === "hide") && !has(a.tokenId)) out.push(`${label}: ${a.type} points at a token that is no longer on the map`);
    if (a.type === "move" && !inMap(a.x, a.y)) out.push(`${label}: move target is off the map`);
    if (a.type === "go-to-stage" && !findStage(m, a.stageId)) out.push(`${label}: that stage was deleted`);
    if (a.type === "start-timer" && !(m.timers ?? []).some((t) => t.id === a.timerId)) out.push(`${label}: that clock was deleted`);
  }
  return out;
}

/**
 * Dry-run every rule on the map against the map as it is now: would THEN fire, would ELSE fire,
 * and is anything it refers to missing. Pure; nothing is saved.
 */
export function checkAllTriggers(m: BattleMap): RuleCheck[] {
  const ids = { logId: "test", at: new Date(0).toISOString(), newTokenId: (i: number) => `test-${i}` };
  return (m.triggers ?? []).map((t) => {
    const problems: string[] = [];
    const enabled = t.enabled !== false;
    const w = t.when;
    const hasTok = (id?: string) => !id || m.tokens.some((x) => x.id === id);
    if ((w.type === "trap" || w.type === "hp-below" || w.type === "creature-dies" || w.type === "enter-zone") && !hasTok((w as { tokenId?: string }).tokenId)) problems.push("It watches a token that is no longer on the map");
    if (w.type === "timer-zero" && !(m.timers ?? []).some((x) => x.id === w.timerId)) problems.push("It watches a clock that was deleted");
    problems.push(...actionProblems(m, t.then, "Then"), ...actionProblems(m, t.else ?? [], "Else"));
    if (!enabled) problems.push("It is switched off");
    if (t.once && (t.firedCount ?? 0) > 0) problems.push("It already fired once and is set to fire only once");
    const probe = { ...t, enabled: true };
    const thenFires = enabled && Boolean(fireTrigger(m, probe, sampleEvent(w, true), ids)) && !(t.once && (t.firedCount ?? 0) > 0);
    const elseEv = t.elseRound != null && w.type !== "round" ? ({ type: "round", round: t.elseRound } as TriggerEvent) : sampleEvent(w, false);
    const elseRun = fireTrigger(m, probe, elseEv, ids);
    const elseFires = enabled && Boolean(elseRun?.usedElse) && !(t.once && (t.firedCount ?? 0) > 0);
    return { id: t.id, name: t.name, enabled, thenFires, elseFires, problems };
  });
}
