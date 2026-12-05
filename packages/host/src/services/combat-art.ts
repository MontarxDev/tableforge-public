import { resolvePortraitUrl } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { defaultArtRoot, monsterArtFor } from "./art.js";
import { getActiveMap, monsterStats, npcArt } from "./battlemap.js";
import { getCharacter } from "./characters.js";

/**
 * Tracker portraits = the map's token art: a custom upload first, then the combatant's token on the
 * active battle map (SRD monster art, the codex NPC portrait, the PC's portrait), then the same
 * resolvers the map uses (PC sheet portrait, NPC bust, monster art / creature-type art). The client
 * shows "?" only when every one of these comes back empty.
 */
export function withCombatArt<T extends { combatants: any[] }>(db: Db | undefined, campaignId: string | null | undefined, state: T, artRoot = defaultArtRoot()): T {
  if (!state?.combatants) return state;
  let map: ReturnType<typeof getActiveMap> = null;
  try {
    map = db && campaignId ? getActiveMap(db, campaignId) : null;
  } catch {
    map = null;
  }
  const combatants = state.combatants.map((c) => {
    if (c.artUrl) return { ...c, displayArtUrl: c.artUrl };
    const tok =
      map?.tokens.find((t) => t.combatantId === c.id) ??
      map?.tokens.find((t) => t.characterId && t.characterId === c.id) ??
      map?.tokens.find((t) => t.kind !== "pc" && t.name === c.name);
    let url: string | null = tok?.artUrl ?? null;
    if (!url && c.isPc && db) {
      try {
        const sheet: any = getCharacter(db, c.id)?.sheet ?? null;
        if (sheet) url = resolvePortraitUrl({ portraitUrl: sheet.portraitUrl, speciesSlug: sheet.speciesSlug, raceSlug: sheet.raceSlug, classSlug: sheet.classSlug }) ?? null;
      } catch {
        /* not a character id */
      }
    }
    if (!url && !c.isPc && !c.monsterSlug && db && campaignId) url = npcArt(db, campaignId, c.name) || null;
    if (!url && !c.isPc) url = monsterArtFor({ monsterSlug: c.monsterSlug, creatureType: c.creatureType, name: c.name }, artRoot);
    return { ...c, displayArtUrl: url ?? c.displayArtUrl ?? null };
  });
  return { ...state, combatants };
}

/**
 * Walking speed for a combatant that doesn't say: the PC's sheet, the SRD stat block's walk speed,
 * else 30 ft. Theatre-of-the-mind fights track movement from it (see movementOf).
 */
export function withSpeeds<C extends { id?: string; isPc?: boolean; monsterSlug?: string | null; speedFt?: number }>(db: Db | undefined, campaignId: string | null | undefined, list: C[]): C[] {
  return list.map((c) => {
    if (c.speedFt && c.speedFt > 0) return c;
    let ft: number | undefined;
    try {
      if (c.isPc && db && c.id) ft = Number((getCharacter(db, c.id)?.sheet as any)?.speed) || undefined;
      else if (c.monsterSlug && db && campaignId) ft = monsterStats(db, campaignId, c.monsterSlug).speedFt;
    } catch {
      /* unknown id / catalog */
    }
    return { ...c, speedFt: ft && ft > 0 ? ft : 30 };
  });
}
