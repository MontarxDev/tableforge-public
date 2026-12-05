/**
 * Layer the user's imported rulebooks on top of a shipped SRD catalog, per edition.
 * The merged catalog keeps the SRD catalog id, so campaigns, the builder, the DM's rules
 * look-ups and the anti-cheat checks all see "SRD + the books you own" with no other changes.
 * On a conflict the book wins, but SRD fields the book parse couldn't rebuild are kept.
 */
import { buildCatalogIndex, listEntities, type Entity } from "@tableforge/shared";
import type { CatalogRegistry } from "./loader.js";
import { RulesIndex, type RuleChunk } from "../rules/rules-index.js";

export type UserLayer = {
  entities: Array<Omit<Entity, "catalogId">>;
  rules: RuleChunk[];
  /** Short hash of the layer (changes the merged content_hash → fresh embeddings cache). */
  hash: string;
  books: Array<{ id: string; title: string }>;
};

const filled = (v: unknown) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0);

export function mergeEntity(base: Entity, user: Omit<Entity, "catalogId">): Entity {
  const u = user.data ?? {};
  let data: Record<string, unknown>;
  if (base.entityType === "class") {
    // Keep the SRD level table when the book page didn't parse completely; if it did, the book's filled fields win.
    data = { ...base.data, bookFeatures: u.features ?? [], source: u.source, bookId: u.bookId, edition: u.edition, imported: true };
    if (!u.partial) {
      for (const [k, v] of Object.entries(u)) {
        if (k === "partial") continue;
        if (filled(v)) data[k] = v;
      }
    }
  } else {
    data = { ...base.data };
    for (const [k, v] of Object.entries(u)) if (filled(v) || !(k in data)) data[k] = v;
  }
  const aliases = [...new Set([...(base.aliases ?? []), ...(user.aliases ?? []), ...(user.slug !== base.slug ? [user.slug] : [])])].filter((a) => a !== base.slug);
  return { ...base, name: user.name || base.name, data, textMarkdown: user.textMarkdown || base.textMarkdown, ...(aliases.length ? { aliases } : {}) };
}

/** Swap `catalogId` in the registry for base + layer (or back to the plain base when the layer is empty). */
export function overlayCatalog(registry: CatalogRegistry, catalogId: string, layer: UserLayer | null) {
  const cur = registry.get(catalogId);
  const base = cur.base ?? { manifest: cur.manifest, index: cur.index, rules: cur.rules };
  if (!layer || (!layer.entities.length && !layer.rules.length)) {
    registry.register(catalogId, { manifest: base.manifest, index: base.index, rules: base.rules, base });
    return { added: 0, replaced: 0, rules: 0 };
  }
  const list = listEntities(base.index).filter((e) => e.catalogId === catalogId);
  const byKey = new Map<string, number>();
  list.forEach((e, i) => {
    byKey.set(`${e.entityType}:${e.slug}`, i);
    for (const a of e.aliases ?? []) if (!byKey.has(`${e.entityType}:${a}`)) byKey.set(`${e.entityType}:${a}`, i);
  });
  const out = [...list];
  const replacedIdx = new Set<number>();
  let added = 0;
  for (const u of layer.entities) {
    const hit = [u.slug, ...(u.aliases ?? [])].map((s) => byKey.get(`${u.entityType}:${s}`)).find((i) => i !== undefined);
    if (hit !== undefined) {
      out[hit] = mergeEntity(out[hit], u);
      replacedIdx.add(hit);
    } else {
      byKey.set(`${u.entityType}:${u.slug}`, out.length);
      out.push({ ...u, catalogId } as Entity);
      added++;
    }
  }
  const index = buildCatalogIndex(out);
  const baseChunks = base.rules?.chunks ?? [];
  const rules = new RulesIndex(catalogId, [...baseChunks, ...layer.rules]);
  const counts: Record<string, number> = {};
  for (const e of out) counts[e.entityType] = (counts[e.entityType] ?? 0) + 1;
  counts.rule_chunk = rules.size;
  const manifest = {
    ...base.manifest,
    content_hash: `${base.manifest.content_hash}+${layer.hash}`,
    counts,
    user_books: layer.books,
  } as typeof base.manifest;
  registry.register(catalogId, { manifest, index, rules, base });
  return { added, replaced: replacedIdx.size, rules: layer.rules.length };
}
