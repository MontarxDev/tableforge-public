/**
 * Build view setup panels. Only one panel is open at a time (as tabs), so the map
 * stays above the fold at 1280px instead of being pushed down by seven stacked strips.
 */
import type { BattleMap } from "@tableforge/shared";

export const BUILD_PANELS = [
  { id: "look", label: "Look", modes: ["map"] },
  { id: "rooms", label: "Rooms", modes: ["map"] },
  { id: "stages", label: "Stages", modes: ["map", "place"] },
  { id: "rules", label: "Rules", modes: ["map", "place"] },
  { id: "encounters", label: "Encounters", modes: ["map", "place"] },
  { id: "timers", label: "Timers", modes: ["map", "place"] },
  { id: "handouts", label: "Handouts", modes: ["map", "place"] },
] as const;

export type BuildPanel = (typeof BUILD_PANELS)[number]["id"];
export type BuildMode = "map" | "place" | "library";

/** Panels shown in this mode. "look" works without a map (start from…); the rest need one, except handouts. */
export function panelsFor(mode: BuildMode, hasMap: boolean): BuildPanel[] {
  if (mode === "library") return [];
  return BUILD_PANELS.filter((p) => (p.modes as readonly string[]).includes(mode) && (hasMap || p.id === "look" || p.id === "handouts")).map((p) => p.id);
}

/** Keep the chosen panel if it is available, else fall back to the first one (null = collapsed). */
export function resolvePanel(want: BuildPanel | null, mode: BuildMode, hasMap: boolean): BuildPanel | null {
  const list = panelsFor(mode, hasMap);
  if (want === null) return null;
  return list.includes(want) ? want : list[0] ?? null;
}

/** Small count shown on a tab ("Rules 2"). */
export function panelCount(id: BuildPanel, m: BattleMap | null): number | null {
  if (!m) return null;
  if (id === "stages") return m.stages?.length || null;
  if (id === "rules") return m.triggers?.length || null;
  if (id === "encounters") return m.encounterTables?.length || null;
  if (id === "timers") return m.timers?.length || null;
  return null;
}

/** Journal NPCs for the Place palette: hidden ones included and flagged, visible first. */
export function paletteNpcs<T extends { kind: string; hidden?: boolean; title: string }>(entries: T[]): (T & { hiddenNpc: boolean })[] {
  return entries
    .filter((e) => e.kind === "npc")
    .map((e) => ({ ...e, hiddenNpc: Boolean(e.hidden) }))
    .sort((a, b) => Number(a.hiddenNpc) - Number(b.hiddenNpc));
}

/** Tool to use when the Build view switches to Place: keep a chosen piece tool, otherwise select. */
export function placeStartTool<T extends string>(current: T | "move"): T | "move" {
  return current === "token" || current === "pin" ? current : "move";
}

/** What a Build-view click with the token tool does: edit the piece already there, or place a new one. */
export function buildTokenClick(buildMode: boolean, pieceThere: boolean): "select" | "place" {
  return buildMode && pieceThere ? "select" : "place";
}
