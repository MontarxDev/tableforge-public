import { getEntity, isRareRarity, itemArtUrl, MOMENT_DEFAULTS, resolvePortraitUrl } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { getCharacter } from "./characters.js";
import { codexFor } from "./codex.js";
import { emitMoment } from "./moments.js";

/** Public gain of a rare+ magic item → "Rare Treasure" cinematic + journal note (never for secret DM gifts). */
export function maybeRareLootMoment(db: Db, registry: CatalogRegistry, characterId: string, slug: string, sessionId?: string | null) {
  try {
    const ch = getCharacter(db, characterId);
    if (!ch) return false;
    const ent = getEntity(registry.get(ch.catalogId).index, ch.catalogId, "item", slug);
    const rarity = String((ent.data as any).rarity ?? "");
    if (!isRareRarity(rarity)) return false;
    try {
      codexFor(db)?.noteItem(ch.campaignId, sessionId ?? null, { name: ent.name, slug: ent.slug, rarity, holder: ch.name });
    } catch {
      /* journal is best-effort */
    }
    emitMoment(ch.campaignId, {
      kind: "rare-loot",
      title: MOMENT_DEFAULTS["rare-loot"].title,
      line: `${ch.name} claims ${ent.name} (${rarity}).`,
      artUrl: MOMENT_DEFAULTS["rare-loot"].art,
      insetUrl: itemArtUrl(ent.slug, { category: (ent.data as any).category, itemType: (ent.data as any).itemType, name: ent.name }) || resolvePortraitUrl(ch.sheet),
      characterId: ch.id,
    });
    return true;
  } catch {
    return false;
  }
}
