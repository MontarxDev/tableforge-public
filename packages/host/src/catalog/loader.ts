import fs from "node:fs";
import path from "node:path";
import {
  buildCatalogIndex,
  type CatalogIndex,
  type Entity,
} from "@tableforge/shared";
import { loadRulesFromDisk, RulesIndex } from "../rules/rules-index.js";

export type CatalogManifest = {
  catalog_id: string;
  system_id: string;
  edition_id: string;
  display_name: string;
  license_spdx: string;
  srd_version?: string;
  rules_name?: string;
  /** Exact attribution statement required by the source license (CC-BY-4.0 for the D&D SRDs). */
  attribution?: string;
  sources?: Array<Record<string, unknown>>;
  counts?: Record<string, number>;
  content_hash: string;
};

/** Reads entities.json (legacy single file) and/or entities/*.json shards. */
function readEntities(dir: string): Entity[] {
  const out: Entity[] = [];
  const single = path.join(dir, "entities.json");
  if (fs.existsSync(single)) out.push(...(JSON.parse(fs.readFileSync(single, "utf8")) as Entity[]));
  const shardDir = path.join(dir, "entities");
  if (fs.existsSync(shardDir)) {
    for (const f of fs.readdirSync(shardDir).filter((f) => f.endsWith(".json")).sort()) {
      out.push(...(JSON.parse(fs.readFileSync(path.join(shardDir, f), "utf8")) as Entity[]));
    }
  }
  return out;
}

export function loadCatalogFromDisk(
  rootDir: string,
  catalogId: string,
): { manifest: CatalogManifest; index: CatalogIndex; entities: Entity[]; rules: RulesIndex } {
  const dir = path.join(rootDir, catalogId);
  const manifestPath = path.join(dir, "manifest.json");
  const hasEntities =
    fs.existsSync(path.join(dir, "entities.json")) || fs.existsSync(path.join(dir, "entities"));
  if (!fs.existsSync(manifestPath) || !hasEntities) {
    throw new Error(`Catalog not found on disk: ${catalogId}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as CatalogManifest;
  if (manifest.catalog_id !== catalogId) {
    throw new Error(`Manifest catalog_id mismatch: ${manifest.catalog_id} vs ${catalogId}`);
  }
  const entities = readEntities(dir);
  for (const e of entities) {
    if (e.catalogId !== catalogId) {
      throw new Error(`Entity ${e.entityType}:${e.slug} has catalogId ${e.catalogId}, expected ${catalogId}`);
    }
  }
  const index = buildCatalogIndex(entities);
  const rules = loadRulesFromDisk(dir, catalogId);
  return { manifest, index, entities, rules };
}

export function assertCampaignCatalog(
  campaignCatalogId: string,
  requestedCatalogId: string,
): void {
  if (campaignCatalogId !== requestedCatalogId) {
    throw new Error(
      `Campaign catalog locked to ${campaignCatalogId}; cannot use ${requestedCatalogId}`,
    );
  }
}

export type RegisteredCatalog = {
  manifest: CatalogManifest;
  index: CatalogIndex;
  rules?: RulesIndex;
  /** The shipped catalog before the user's imported rulebooks were layered on top (see catalog/overlay.ts). */
  base?: { manifest: CatalogManifest; index: CatalogIndex; rules?: RulesIndex };
};

export class CatalogRegistry {
  private byId = new Map<string, RegisteredCatalog>();

  register(catalogId: string, data: RegisteredCatalog) {
    this.byId.set(catalogId, data);
  }

  get(catalogId: string) {
    const hit = this.byId.get(catalogId);
    if (!hit) throw new Error(`Unknown catalog: ${catalogId}`);
    return hit;
  }

  has(catalogId: string) {
    return this.byId.has(catalogId);
  }

  ids() {
    return [...this.byId.keys()];
  }

  rules(catalogId: string): RulesIndex {
    const hit = this.get(catalogId);
    if (!hit.rules) hit.rules = new RulesIndex(catalogId, []);
    return hit.rules;
  }
}

/** Edition aliases → locked catalog ids. "2024" rules = SRD 5.2.1, "2014" rules = SRD 5.1. */
export const EDITION_CATALOGS: Record<string, string> = {
  "5e-2024": "dnd.srd521.ccby.v1",
  "2024": "dnd.srd521.ccby.v1",
  "5.2.1": "dnd.srd521.ccby.v1",
  "5.5e": "dnd.srd521.ccby.v1",
  "5e-2014": "dnd.srd51.ccby.v1",
  "2014": "dnd.srd51.ccby.v1",
  "5.1": "dnd.srd51.ccby.v1",
};

export function resolveCatalogId(input: string): string {
  return EDITION_CATALOGS[input] ?? input;
}
