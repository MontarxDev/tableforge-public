import type { BattleMap } from "@tableforge/shared";

/** Shown on a player's Map tab when nothing has been placed or revealed yet (TF-004). */
export const MAP_UNREVEALED_MESSAGE =
  "Nothing revealed yet. Your DM will show the map when you arrive.";

/** True when this viewer has no PC token and no explored / visible cells. */
export function isMapUnrevealedForViewer(m: BattleMap, meUserId: string | null): boolean {
  if (m.tokens.some((t) => t.kind === "pc" && t.ownerUserId && t.ownerUserId === meUserId)) return false;
  if (!m.fog?.enabled) return false;
  const rows = m.fog.mode === "los" && m.fog.visible?.length ? m.fog.visible : m.fog.revealed;
  return !rows?.some((row) => row.includes("1"));
}
