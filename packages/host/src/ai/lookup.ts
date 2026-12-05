import { findEntities, spellResolution, type Entity, type EntityType } from "@tableforge/shared";
import type { CatalogRegistry } from "../catalog/loader.js";
import { entityBySlug } from "../routes/battlemap.js";

/** Host-side rules/catalog lookups shared by DM tools and HTTP routes. */

const MAX_TEXT = 3500;
const clip = (s: string | undefined, n = MAX_TEXT) => {
  const t = String(s ?? "");
  return t.length > n ? `${t.slice(0, n)}… [truncated]` : t;
};

function spellGroupOf(e: Entity) {
  try {
    const res = spellResolution(e as any);
    return { group: res.group, save: res.save, attack: res.attack, damage: res.damage, damageType: res.damageType, heal: res.heal, conditions: res.conditions, choices: res.choices, components: res.components, narration: res.narration };
  } catch {
    return null;
  }
}

function sourceLabel(registry: CatalogRegistry, catalogId: string) {
  const m = registry.get(catalogId).manifest;
  return m.rules_name ?? m.display_name;
}

export function entityCite(registry: CatalogRegistry, catalogId: string, e: Entity) {
  const page = (e.data as any)?.page;
  const src = (e.data as any)?.source ?? `SRD ${registry.get(catalogId).manifest.srd_version ?? ""}`.trim();
  return `${src}${page ? ` p.${page}` : ""} — ${e.name}`;
}

export async function lookupRule(registry: CatalogRegistry, catalogId: string, query: string, limit = 3) {
  const rules = registry.rules(catalogId);
  if (!rules.size) return { ok: false as const, error: `No rules text indexed for ${catalogId}` };
  const hits = await rules.search(query, Math.min(Math.max(limit, 1), 6));
  return {
    ok: true as const,
    data: {
      ruleset: sourceLabel(registry, catalogId),
      query,
      retrieval: rules.status,
      results: hits.map((h) => ({ id: h.id, cite: h.cite, section: h.section, text: clip(h.text, 1800) })),
      note: hits.length
        ? "Rule by this text. Cite the section when explaining a ruling."
        : "No matching rule found — say so and make a fair, clearly-labelled DM ruling.",
    },
  };
}

function entityLookup(
  registry: CatalogRegistry,
  catalogId: string,
  type: EntityType,
  name: string,
  summarize: (e: Entity) => Record<string, unknown>,
) {
  const { index } = registry.get(catalogId);
  const hits = findEntities(index, type, name, 5);
  if (!hits.length) return { ok: false as const, error: `No ${type} named "${name}" in ${sourceLabel(registry, catalogId)}` };
  const [best, ...rest] = hits;
  return {
    ok: true as const,
    data: {
      ruleset: sourceLabel(registry, catalogId),
      slug: best.slug,
      name: best.name,
      cite: entityCite(registry, catalogId, best),
      ...summarize(best),
      text: clip(best.textMarkdown),
      otherMatches: rest.map((e) => e.name),
    },
  };
}

export function lookupSpell(registry: CatalogRegistry, catalogId: string, name: string) {
  return entityLookup(registry, catalogId, "spell", name, (e) => {
    const d = e.data as any;
    return {
      level: d.level,
      school: d.school,
      castingTime: d.castingTime,
      range: d.range,
      components: d.components,
      duration: d.duration,
      concentration: d.concentration,
      ritual: d.ritual,
      classes: d.classes,
      resolution: spellGroupOf(e),
    };
  });
}

export function lookupMonster(registry: CatalogRegistry, catalogId: string, name: string) {
  // Prefer the same slug resolution as start_encounter (goblin → goblin-warrior, not Goblin Boss).
  const preferred = entityBySlug(registry, catalogId, "monster", name);
  if (preferred) {
    const d = preferred.data as any;
    const rest = findEntities(registry.get(catalogId).index, "monster", name, 5).filter((e) => e.slug !== preferred.slug);
    return {
      ok: true as const,
      data: {
        ruleset: sourceLabel(registry, catalogId),
        slug: preferred.slug,
        name: preferred.name,
        cite: entityCite(registry, catalogId, preferred),
        artSlug: preferred.slug,
        ac: d.ac,
        hp: d.hp,
        hpRoll: d.hpRoll,
        initiative: d.initiative,
        cr: d.cr,
        xp: d.xp,
        speed: d.speed,
        abilities: d.abilities,
        forms: d.forms,
        text: clip(preferred.textMarkdown),
        otherMatches: rest.map((e) => e.name),
      },
    };
  }
  return entityLookup(registry, catalogId, "monster", name, (e) => {
    const d = e.data as any;
    return {
      artSlug: e.slug,
      ac: d.ac,
      hp: d.hp,
      hpRoll: d.hpRoll,
      initiative: d.initiative,
      cr: d.cr,
      xp: d.xp,
      speed: d.speed,
      abilities: d.abilities,
      forms: d.forms,
    };
  });
}

export function lookupItem(registry: CatalogRegistry, catalogId: string, name: string) {
  return entityLookup(registry, catalogId, "item", name, (e) => {
    const d = e.data as any;
    return { category: d.category, rarity: d.rarity, attunement: d.attunement, cost: d.cost, damage: d.damage, baseAc: d.baseAc, properties: d.properties, mastery: d.mastery };
  });
}

const OPTION_TYPES: Record<string, EntityType> = {
  class: "class",
  subclass: "subclass",
  species: "species",
  race: "species",
  background: "background",
  feat: "feat",
  condition: "condition",
};

/** Class/subclass/species/background/feat/condition lookup. For classes, `level` narrows to features gained at or below it. */
export function lookupCharacterOption(
  registry: CatalogRegistry,
  catalogId: string,
  kind: string,
  name: string,
  level?: number,
) {
  const type = OPTION_TYPES[String(kind).toLowerCase()];
  if (!type) return { ok: false as const, error: `kind must be one of ${Object.keys(OPTION_TYPES).join(", ")}` };
  return entityLookup(registry, catalogId, type, name, (e) => {
    const d = e.data as any;
    if ((type === "class" || type === "subclass") && Array.isArray(d.features)) {
      const feats = d.features.filter((f: any) => !level || f.level <= level);
      return {
        hitDie: d.hitDie,
        savingThrows: d.savingThrows,
        spellcasting: d.spellcasting,
        level: level ?? null,
        levelRow: level ? d.levels?.find((l: any) => l.level === level) : undefined,
        features: feats.map((f: any) => ({ level: f.level, name: f.name, text: clip(f.text, 900) })),
      };
    }
    return {};
  });
}
