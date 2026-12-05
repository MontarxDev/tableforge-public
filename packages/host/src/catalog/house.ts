/**
 * Load the house pack from data/house and merge it onto the 2014 SRD catalog.
 * The JSON stays outside the SRD folder. Campaigns locked to that catalog can see the house entities.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCatalogIndex, listEntities, type Entity } from "@tableforge/shared";
import type { CatalogRegistry } from "./loader.js";
import { overlayCatalog, type UserLayer } from "./overlay.js";

const SRD51 = "dnd.srd51.ccby.v1";

export function housePackPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../../../data/house/2014.json");
}

const MOUNTAIN = {
  slug: "mountain-dwarf",
  name: "Mountain Dwarf",
  source: "tableforge-house",
  house: true,
  abilityBonuses: [{ ability: "str", bonus: 2 }],
  traits: [{ name: "Dwarven Armor Training", text: "You are proficient with light armor and medium armor." }],
};

export function houseLayer(file = housePackPath()): UserLayer {
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as { entities: Array<Omit<Entity, "catalogId">> };
  return {
    entities: raw.entities,
    rules: [],
    hash: "tableforge-house-2014",
    books: [{ id: "tableforge-house", title: "Tableforge house rules (not the SRD)" }],
  };
}

/** Append Mountain Dwarf onto the dwarf species. A full species overlay would wipe the other lineages. */
export function appendMountainDwarf(registry: CatalogRegistry, catalogId = SRD51) {
  if (!registry.has(catalogId)) return;
  const cur = registry.get(catalogId);
  const list = listEntities(cur.index).filter((e) => e.catalogId === catalogId);
  const i = list.findIndex((e) => e.entityType === "species" && e.slug === "dwarf");
  if (i < 0) return;
  const prev = Array.isArray(list[i].data.lineages) ? (list[i].data.lineages as Array<{ slug?: string }>) : [];
  if (prev.some((l) => l.slug === "mountain-dwarf")) return;
  const lineages = [...prev, MOUNTAIN];
  list[i] = { ...list[i], data: { ...list[i].data, lineages } };
  const index = buildCatalogIndex(list);
  registry.register(catalogId, { ...cur, index });
}

/**
 * Merge the house pack into the 2014 catalog and keep that merge as the base,
 * so a later imported-book overlay does not drop it.
 */
export function applyHousePack(registry: CatalogRegistry, catalogId = SRD51) {
  if (!registry.has(catalogId)) return;
  overlayCatalog(registry, catalogId, houseLayer());
  appendMountainDwarf(registry, catalogId);
  const cur = registry.get(catalogId);
  registry.register(catalogId, {
    ...cur,
    base: { manifest: cur.manifest, index: cur.index, rules: cur.rules },
  });
}
