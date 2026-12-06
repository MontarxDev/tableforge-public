export type CatalogId = string;

export const SRD_2014_CATALOG_ID = "dnd.srd51.ccby.v1";
export const SRD_2024_CATALOG_ID = "dnd.srd521.ccby.v1";

/**
 * Rules edition for a catalog id. 5e 2014 RAW is Tableforge's default: only explicit 2024
 * catalog ids (SRD 5.2.1 / 5e-2024 / 2024) resolve to "2024".
 */
export function editionForCatalog(catalogId?: string | null): "2014" | "2024" {
  return /srd521\b|srd521\.|5e-2024|\b2024\b/i.test(String(catalogId ?? "")) ? "2024" : "2014";
}

export type EntityType =
  | "class"
  | "subclass"
  | "species"
  | "background"
  | "feat"
  | "spell"
  | "monster"
  | "item"
  | "condition"
  | "rule_fragment";

export const ENTITY_TYPES: EntityType[] = [
  "class",
  "subclass",
  "species",
  "background",
  "feat",
  "spell",
  "monster",
  "item",
  "condition",
  "rule_fragment",
];

export type Entity = {
  catalogId: CatalogId;
  entityType: EntityType;
  slug: string;
  name: string;
  data: Record<string, unknown>;
  textMarkdown?: string;
  /** Alternate slugs (legacy catalog slugs, variant slugs) that resolve to this entity. */
  aliases?: string[];
};

export type CatalogIndex = Map<string, Entity>;

function key(type: EntityType, slug: string): string {
  return `${type}:${slug}`;
}

/** Lowercase-hyphen slug, matching catalog + monster-art keys (e.g. "Adult Red Dragon" -> "adult-red-dragon"). */
export function toSlug(name: string): string {
  return String(name)
    .toLowerCase()
    .replace(/[’'"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function buildCatalogIndex(entities: Entity[]): CatalogIndex {
  const index: CatalogIndex = new Map();
  for (const e of entities) {
    index.set(key(e.entityType, e.slug), e);
  }
  // Aliases never shadow a real slug.
  for (const e of entities) {
    for (const a of e.aliases ?? []) {
      const k = key(e.entityType, a);
      if (!index.has(k)) index.set(k, e);
    }
  }
  return index;
}

export function getEntity(
  index: CatalogIndex,
  catalogId: CatalogId,
  type: EntityType,
  slug: string,
): Entity {
  const entity = index.get(key(type, slug));
  if (!entity) {
    throw new Error(`Entity not found: ${type}:${slug}`);
  }
  if (entity.catalogId !== catalogId) {
    throw new Error(
      `Catalog mismatch: entity belongs to ${entity.catalogId}, requested ${catalogId}`,
    );
  }
  return entity;
}

/** Unique entities (aliases collapsed), optionally filtered by type. */
export function listEntities(index: CatalogIndex, type?: EntityType): Entity[] {
  const seen = new Set<Entity>();
  const out: Entity[] = [];
  for (const e of index.values()) {
    if (seen.has(e)) continue;
    seen.add(e);
    if (!type || e.entityType === type) out.push(e);
  }
  return out;
}

function normName(s: string): string {
  return String(s).toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Resolve a name or slug typed by a human/LLM ("adult red dragon", "Fireball", "fire-ball").
 * Exact slug → exact name → prefix → all-tokens-contained. Returns best matches first.
 */
export function findEntities(
  index: CatalogIndex,
  type: EntityType,
  query: string,
  limit = 5,
): Entity[] {
  const q = normName(query);
  if (!q) return [];
  const direct = index.get(key(type, toSlug(query)));
  const all = listEntities(index, type);
  const scored: Array<{ e: Entity; s: number }> = [];
  const qTokens = q.split(" ");
  for (const e of all) {
    const n = normName(e.name);
    let s = 0;
    if (direct === e) s = 100;
    else if (n === q) s = 90;
    else if (n.startsWith(q)) s = 70 - (n.length - q.length) / 100;
    else if (qTokens.every((t) => n.includes(t))) s = 50 - (n.length - q.length) / 100;
    else {
      const hit = qTokens.filter((t) => t.length > 2 && n.includes(t)).length;
      if (hit) s = (20 * hit) / qTokens.length;
    }
    if (s > 0) scored.push({ e, s });
  }
  scored.sort((a, b) => b.s - a.s || a.e.name.localeCompare(b.e.name));
  return scored.slice(0, limit).map((x) => x.e);
}
