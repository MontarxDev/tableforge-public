/**
 * Anti-cheat helpers that know about both rules editions (SRD + each edition's imported books):
 * catalog-wide name matchers for spells and magic items, and "that's from the other edition" lookups.
 */
import { listEntities, type CatalogIndex, type Entity, type EntityType } from "@tableforge/shared";
import type { CatalogRegistry } from "./loader.js";

const PAIR: Record<string, { other: string; edition: string; otherEdition: string }> = {
  "dnd.srd51.ccby.v1": { other: "dnd.srd521.ccby.v1", edition: "2014", otherEdition: "2024" },
  "dnd.srd521.ccby.v1": { other: "dnd.srd51.ccby.v1", edition: "2024", otherEdition: "2014" },
};
export const MAGIC_RARITIES = new Set(["common", "uncommon", "rare", "very rare", "legendary", "artifact", "varies"]);
/** Tableforge guideline for when a character would normally first hold an item of each rarity. */
export const RARITY_MIN_LEVEL: Record<string, number> = { common: 1, uncommon: 1, rare: 5, "very rare": 11, legendary: 17, artifact: 20 };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const key = (s: string) => s.toLowerCase().replace(/[’]/g, "'");

export type NameMatch = { re: RegExp | null; byName: Map<string, Entity> };
function matcher(ents: Entity[], wrap: (alt: string) => string, minLen: number): NameMatch {
  const byName = new Map<string, Entity>();
  for (const e of ents) {
    const k = key(e.name);
    if (k.length >= minLen && !byName.has(k)) byName.set(k, e);
  }
  const alts = [...byName.keys()].sort((a, b) => b.length - a.length).map((n) => esc(n).replace(/'/g, "['’]"));
  return { re: alts.length ? new RegExp(wrap(alts.join("|")), "gi") : null, byName };
}

export function editionOf(catalogId: string | undefined) {
  return catalogId ? PAIR[catalogId] ?? null : null;
}

type Cached = { castable: NameMatch; magic: NameMatch };
const cache = new WeakMap<CatalogIndex, Cached>();
const CAST = (alt: string) => `\\b(?:cast|casts|casting)\\s+(?:the\\s+spell\\s+|my\\s+|a\\s+|an\\s+)?(${alt})(?![\\w'])`;
const CLAIM_ITEM = (alt: string) => `\\b(?:my|i\\s+(?:draw|pull out|take out|use|activate|wield|wear|don|put on|attune to|have|grab|hold up|raise))\\s+(?:the\\s+|a\\s+|an\\s+|my\\s+)?(${alt})(?![\\w'])`;

/** Spells named right after "cast", and magic items claimed with "my …"/"I use …", in this catalog. */
export function catalogClaims(registry: CatalogRegistry | undefined, catalogId: string | undefined): Cached | null {
  if (!registry || !catalogId || !registry.has(catalogId)) return null;
  const { index } = registry.get(catalogId);
  let hit = cache.get(index);
  if (!hit) {
    const mine = (t: EntityType) => listEntities(index, t).filter((e) => e.catalogId === catalogId);
    const magic = mine("item").filter((e) => (e.data as any)?.magic === true || MAGIC_RARITIES.has(String((e.data as any)?.rarity ?? "").toLowerCase()));
    hit = { castable: matcher(mine("spell"), CAST, 4), magic: matcher(magic, CLAIM_ITEM, 5) };
    cache.set(index, hit);
  }
  return hit;
}

export type OtherEditionHit = { entity: Entity; type: EntityType; edition: string; campaignEdition: string };
const otherCache = new WeakMap<CatalogIndex, WeakMap<CatalogIndex, Array<{ type: EntityType; m: NameMatch }>>>();
const IDENTITY = (alt: string) => `\\b(?:i'?m|i am|playing)\\s+(?:a|an)\\s+(${alt})(?![\\w'])`;
const IDENTITY_OR_MY = (alt: string) => `\\b(?:i'?m|i am|playing)\\s+(?:a|an)\\s+(${alt})(?![\\w'])|\\b(?:my|i use|using)\\s+(${alt})(?![\\w'])`;

/** Options, spells and items the player names that exist only in the other edition's rules. */
export function otherEditionClaims(registry: CatalogRegistry | undefined, catalogId: string | undefined, text: string): OtherEditionHit[] {
  const pair = editionOf(catalogId);
  if (!registry || !pair || !registry.has(catalogId!) || !registry.has(pair.other)) return [];
  const mine = registry.get(catalogId!).index;
  const theirs = registry.get(pair.other).index;
  let byMine = otherCache.get(mine);
  if (!byMine) otherCache.set(mine, (byMine = new WeakMap()));
  let ms = byMine.get(theirs);
  if (!ms) {
    ms = [];
    for (const type of ["species", "subclass", "feat", "spell", "class"] as EntityType[]) {
      const hereEnts = listEntities(mine, type);
      const here = new Set(hereEnts.flatMap((e) => [e.slug, key(e.name), ...(e.aliases ?? [])]));
      const hereNames = hereEnts.map((e) => key(e.name)).filter((n) => n.length >= 5);
      // Renamed across editions ("Acid Arrow" / "Melf's Acid Arrow") is the same option, not a cheat.
      const renamed = (n: string) => hereNames.some((h) => n.includes(h) || h.includes(n));
      const only = listEntities(theirs, type).filter((e) => e.catalogId === pair.other && !here.has(e.slug) && !here.has(key(e.name)) && !(e.aliases ?? []).some((a) => here.has(a)) && !renamed(key(e.name)));
      const wrap = type === "spell" ? CAST : type === "species" || type === "class" ? IDENTITY : IDENTITY_OR_MY;
      ms.push({ type, m: matcher(only, wrap, 4) });
    }
    byMine.set(theirs, ms);
  }
  const out: OtherEditionHit[] = [];
  for (const { type, m } of ms) {
    if (!m.re) continue;
    for (const hit of text.matchAll(m.re)) {
      const name = (hit[1] ?? hit[2] ?? "").toLowerCase().replace(/[’]/g, "'");
      const e = m.byName.get(name);
      if (e && !out.some((o) => o.entity === e)) out.push({ entity: e, type, edition: pair.otherEdition, campaignEdition: pair.edition });
    }
  }
  return out;
}

const TYPE_WORD: Record<string, string> = { species: "species", subclass: "subclass", feat: "feat", spell: "spell", class: "class", background: "background", item: "item", monster: "creature" };

/** Plain-language reason a builder/sheet option isn't allowed in this campaign. */
export function explainMissing(registry: CatalogRegistry, catalogId: string, type: string, slug: string): string {
  const pair = editionOf(catalogId);
  const word = TYPE_WORD[type] ?? type;
  if (pair && registry.has(pair.other)) {
    const e = registry.get(pair.other).index.get(`${type}:${slug}`);
    if (e) {
      const src = (e.data as any)?.imported ? ` (${(e.data as any).source})` : "";
      return `${e.name}${src} is a ${word} from the ${pair.otherEdition} rules; this campaign uses the ${pair.edition} rules.`;
    }
  }
  return `There's no ${word} called "${slug}" in this campaign's rules${pair ? " or in the rulebooks you imported for it" : ""}.`;
}
