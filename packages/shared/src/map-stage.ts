/**
 * Named map stages (Arrival, Alarm raised, Boss fight). A stage stores a
 * snapshot of token placement, visibility, fog, lighting, background and music,
 * then reapplies it when the DM advances or a trigger fires.
 */
import type { BattleMap, MapToken } from "./battlemap";
import type { MapBackground } from "./map-background";
import type { MapLighting } from "./vision";
import type { MapWeather } from "./map-weather";

export type StageToken = {
  id: string;
  x: number;
  y: number;
  hidden?: boolean;
  /** When set and the token is missing from the map, it is spawned on apply. */
  spawn?: Pick<MapToken, "name" | "kind" | "size"> & Partial<MapToken>;
};

export type MapStageSnapshot = {
  tokens: StageToken[];
  /** Full revealed-fog grid (same shape as BattleMap.fog.revealed). */
  fogRevealed?: string[];
  lighting?: MapLighting | null;
  background?: MapBackground | null;
  /** Scene mood id (tavern, combat, boss, …) or null to silence. */
  music?: string | null;
  weather?: MapWeather | null;
};

export type MapStage = {
  id: string;
  name: string;
  snapshot: MapStageSnapshot;
};

export function captureStage(m: BattleMap, name: string, id: string): MapStage {
  return {
    id,
    name: name.trim().slice(0, 80) || "Stage",
    snapshot: {
      tokens: m.tokens.map((t) => ({
        id: t.id,
        x: t.x,
        y: t.y,
        hidden: Boolean(t.hidden),
        spawn: { name: t.name, kind: t.kind, size: t.size, monsterSlug: t.monsterSlug, artUrl: t.artUrl, hp: t.hp, maxHp: t.maxHp, journalEntryId: t.journalEntryId },
      })),
      fogRevealed: m.fog.revealed.slice(),
      lighting: m.lighting ?? null,
      background: m.background ?? null,
      music: m.stageMusic ?? null,
      weather: m.weather ?? null,
    },
  };
}

export function upsertStage(m: BattleMap, stage: MapStage): BattleMap {
  const stages = [...(m.stages ?? []).filter((s) => s.id !== stage.id), stage];
  return { ...m, stages };
}

export function removeStage(m: BattleMap, id: string): BattleMap {
  return {
    ...m,
    stages: (m.stages ?? []).filter((s) => s.id !== id),
    activeStageId: m.activeStageId === id ? null : m.activeStageId,
  };
}

export function applyStage(m: BattleMap, stage: MapStage): BattleMap {
  const snap = stage.snapshot;
  const byId = new Map(m.tokens.map((t) => [t.id, t]));
  const tokens: MapToken[] = [];
  for (const s of snap.tokens) {
    const existing = byId.get(s.id);
    if (existing) {
      tokens.push({ ...existing, x: s.x, y: s.y, hidden: s.hidden ?? existing.hidden });
      byId.delete(s.id);
    } else if (s.spawn) {
      tokens.push({
        id: s.id,
        name: s.spawn.name,
        kind: s.spawn.kind,
        size: s.spawn.size ?? 1,
        x: s.x,
        y: s.y,
        hidden: s.hidden,
        monsterSlug: s.spawn.monsterSlug ?? null,
        artUrl: s.spawn.artUrl ?? null,
        hp: s.spawn.hp ?? null,
        maxHp: s.spawn.maxHp ?? s.spawn.hp ?? null,
        journalEntryId: s.spawn.journalEntryId ?? null,
      });
    }
  }
  // Keep tokens that were not in the snapshot (e.g. PCs added later) where they stand.
  for (const leftover of byId.values()) tokens.push(leftover);
  return {
    ...m,
    tokens,
    fog: snap.fogRevealed ? { ...m.fog, revealed: snap.fogRevealed } : m.fog,
    lighting: snap.lighting !== undefined ? snap.lighting : m.lighting,
    background: snap.background !== undefined ? snap.background : m.background,
    activeStageId: stage.id,
    stageMusic: snap.music !== undefined ? snap.music : m.stageMusic,
    weather: snap.weather !== undefined ? snap.weather : m.weather,
  };
}

export function findStage(m: Pick<BattleMap, "stages">, id: string | null | undefined): MapStage | null {
  if (!id) return null;
  return (m.stages ?? []).find((s) => s.id === id) ?? null;
}
