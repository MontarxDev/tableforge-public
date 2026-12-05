import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import type { Db } from "./db/client.js";
import { catalogs } from "./db/schema.js";
import { applyHousePack } from "./catalog/house.js";
import { CatalogRegistry, loadCatalogFromDisk } from "./catalog/loader.js";
import type { Embedder } from "./rules/embedder.js";

export function resolveCatalogRoot(explicit?: string): string {
  if (explicit) return explicit;
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../../data/catalogs");
}

export function bootCatalogs(db: Db, catalogRoot: string): CatalogRegistry {
  const registry = new CatalogRegistry();
  const ids = fs
    .readdirSync(catalogRoot)
    .filter((d) => fs.existsSync(path.join(catalogRoot, d, "manifest.json")));
  for (const id of ids) {
    const loaded = loadCatalogFromDisk(catalogRoot, id);
    registry.register(id, { manifest: loaded.manifest, index: loaded.index, rules: loaded.rules });
    const existing = db.select().from(catalogs).where(eq(catalogs.catalogId, id)).get();
    if (existing && existing.contentHash !== loaded.manifest.content_hash) {
      db.update(catalogs)
        .set({ contentHash: loaded.manifest.content_hash, displayName: loaded.manifest.display_name })
        .where(eq(catalogs.catalogId, id))
        .run();
    }
    if (!existing) {
      db.insert(catalogs)
        .values({
          catalogId: loaded.manifest.catalog_id,
          systemId: loaded.manifest.system_id,
          editionId: loaded.manifest.edition_id,
          displayName: loaded.manifest.display_name,
          licenseSpdx: loaded.manifest.license_spdx,
          contentHash: loaded.manifest.content_hash,
          createdAt: new Date().toISOString(),
        })
        .run();
    }
  }
  if (!registry.has("dnd.srd51.ccby.v1")) {
    throw new Error("Required catalog dnd.srd51.ccby.v1 missing");
  }
  applyHousePack(registry);
  return registry;
}

/**
 * Kick off optional nomic-embed-text embeddings for every catalog's rules (Omarchy/local Ollama).
 * Non-blocking; BM25 keyword search serves lookups until (or unless) embeddings are ready.
 */
export function enableRuleEmbeddings(
  registry: CatalogRegistry,
  embedder: Embedder | null,
  cacheDir: string,
): Promise<void> {
  if (!embedder) return Promise.resolve();
  return (async () => {
    for (const id of registry.ids()) {
      const rules = registry.rules(id);
      if (!rules.size) continue;
      const ok = await rules.enableEmbeddings(embedder, cacheDir, registry.get(id).manifest.content_hash);
      console.log(`rules RAG ${id}: ${ok ? `hybrid (${embedder.model})` : "bm25 (embeddings unavailable)"}`);
      if (!ok) return;
    }
  })();
}
