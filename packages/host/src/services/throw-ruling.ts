import { constrainThrow, viewForPlayer, type Ruling } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { getActiveMap } from "./battlemap.js";
import { getCharacter } from "./characters.js";
import { monsterData } from "./world.js";

/**
 * Throwing a creature: pin the ruling to the creature in the actor's grip and the target the player
 * chose, checked against the throw range (see shared/src/throw.ts). Only tokens the player can see count.
 */
export function constrainThrowRuling(
  deps: { db: Db; registry?: CatalogRegistry; catalogId?: string },
  campaignId: string,
  characterId: string,
  userId: string,
  action: string,
  ruling: Ruling,
): { ruling: Ruling; notes: string[] } {
  const map = getActiveMap(deps.db, campaignId);
  const me = map?.tokens.find((t) => t.characterId === characterId);
  if (!map || !me) return { ruling, notes: [] };
  const sheet = (getCharacter(deps.db, characterId)?.sheet ?? {}) as any;
  const seen = new Set(viewForPlayer(map, { userId }).tokens.map((t) => t.id));
  const out = constrainThrow(ruling, action, {
    map,
    actorTokenId: me.id,
    str: Number(sheet.abilities?.str ?? 10),
    sizeOf: (t) => {
      if (t.characterId) return String((getCharacter(deps.db, t.characterId)?.sheet as any)?.size ?? "medium");
      const d = monsterData({ registry: deps.registry, catalogId: deps.catalogId }, t);
      return String(d?.size ?? (t.size && t.size >= 2 ? "large" : "medium"));
    },
    canSee: (t) => seen.has(t.id),
  });
  return { ruling: out.ruling, notes: out.notes };
}
