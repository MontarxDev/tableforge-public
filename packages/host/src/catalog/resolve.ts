import { getEntity, type EntityType } from "@tableforge/shared";
import type { CatalogRegistry } from "./loader.js";

export function resolveEntity(
  registry: CatalogRegistry,
  catalogId: string,
  type: EntityType,
  slug: string,
) {
  const { index } = registry.get(catalogId);
  return getEntity(index, catalogId, type, slug);
}
