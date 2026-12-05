import { Hono } from "hono";
import type { CatalogRegistry } from "../catalog/loader.js";
import { findEntities, listEntities, ENTITY_TYPES, type Entity, type EntityType } from "@tableforge/shared";
import { lookupRule } from "../ai/lookup.js";

/** Compact projection for pickers (no long text / stat-block arrays). */
function summarize(e: Entity) {
  const d = e.data as any;
  const keep: Record<string, unknown> = {};
  const fields: Record<string, string[]> = {
    class: ["hitDie", "primaryAbility", "savingThrows", "skillChoices", "spellcasting", "subclasses", "startingEquipment", "startingEquipmentOptions", "startingEquipmentFixed", "startingEquipmentChoices", "levels"],
    subclass: ["class", "summary"],
    species: ["size", "sizeOptions", "speed", "creatureType", "abilityBonuses", "lineages", "term"],
    background: ["abilityScores", "feat", "featNote", "skillProficiencies", "toolProficiency", "equipment", "equipmentOptions", "equipmentFixed", "gold"],
    feat: ["category", "prerequisite", "repeatable"],
    spell: ["level", "school", "classes", "castingTime", "range", "duration", "concentration", "ritual", "components"],
    monster: ["size", "type", "alignment", "ac", "hp", "hpRoll", "initiative", "cr", "crValue", "xp", "abilities", "forms", "formOf"],
    item: ["category", "magic", "cost", "weight", "rarity", "attunement", "damage", "damageType", "properties", "mastery", "baseAc", "armorType", "dexBonus", "maxDexBonus"],
    condition: ["summary"],
  };
  for (const k of fields[e.entityType] ?? []) if (d?.[k] !== undefined) keep[k] = d[k];
  // Imported rulebook entries: pickers show the book, and the builder marks classes it can't build from.
  if (d?.imported) {
    keep.imported = true;
    keep.source = d.source;
    if (d.partial) keep.partial = true;
  }
  if (e.entityType === "species" && Array.isArray(d?.lineages)) keep.lineages = d.lineages.map((l: any) => ({ slug: l.slug, name: l.name, abilityBonuses: l.abilityBonuses, speed: l.speed }));
  return { catalogId: e.catalogId, entityType: e.entityType, slug: e.slug, name: e.name, data: keep };
}

export function createCatalogRoutes(registry: CatalogRegistry) {
  const app = new Hono();
  app.get("/catalogs", (c) => {
    const catalogs = registry.ids().map((id) => {
      const v = registry.get(id);
      return { catalogId: id, ...v.manifest, rulesChunks: v.rules?.size ?? 0, rulesRetrieval: v.rules?.status ?? "bm25" };
    });
    return c.json({ catalogs });
  });

  /** License/attribution notices for the in-app About / credits view. */
  app.get("/catalogs/attribution", (c) => {
    const notices = registry
      .ids()
      .map((id) => registry.get(id).manifest)
      .map((m) => ({
        catalogId: m.catalog_id,
        displayName: m.display_name,
        license: m.license_spdx,
        attribution: m.attribution ?? null,
        sources: m.sources ?? [],
      }));
    return c.json({ notices });
  });

  app.get("/catalogs/:id/entities", (c) => {
    const catalogId = c.req.param("id");
    try {
      const { index, manifest } = registry.get(catalogId);
      const typeFilter = c.req.query("entityType") as EntityType | undefined;
      if (typeFilter && !ENTITY_TYPES.includes(typeFilter)) return c.json({ error: `Unknown entityType ${typeFilter}` }, 400);
      const q = c.req.query("q");
      const limit = Number(c.req.query("limit") ?? 0) || undefined;
      const summary = c.req.query("summary") === "1";
      let entities: Entity[];
      if (q && typeFilter) entities = findEntities(index, typeFilter, q, limit ?? 25);
      else {
        entities = listEntities(index, typeFilter).filter((e) => e.catalogId === catalogId);
        entities.sort((a, b) => a.name.localeCompare(b.name));
        if (limit) entities = entities.slice(0, limit);
      }
      return c.json({ catalogId, manifest, entities: summary ? entities.map(summarize) : entities });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Not found" }, 404);
    }
  });

  app.get("/catalogs/:id/entities/:type/:slug", (c) => {
    try {
      const { index } = registry.get(c.req.param("id"));
      const type = c.req.param("type") as EntityType;
      const hit = index.get(`${type}:${c.req.param("slug")}`);
      if (!hit || hit.catalogId !== c.req.param("id")) return c.json({ error: "Not found" }, 404);
      return c.json(hit);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Not found" }, 404);
    }
  });

  app.get("/catalogs/:id/rules/search", async (c) => {
    const q = c.req.query("q") ?? "";
    if (!q.trim()) return c.json({ error: "q required" }, 400);
    try {
      const res = await lookupRule(registry, c.req.param("id"), q, Number(c.req.query("limit") ?? 5));
      if (!res.ok) return c.json({ error: res.error }, 404);
      return c.json(res.data);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Not found" }, 404);
    }
  });

  return app;
}
