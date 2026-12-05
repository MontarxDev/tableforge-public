/** Default artwork paths for species×class portraits and SRD monsters. */

export const SRD_SPECIES = [
  "dragonborn",
  "dwarf",
  "elf",
  "gnome",
  "half-elf",
  "half-orc",
  "halfling",
  "human",
  "tiefling",
] as const;

/** @deprecated Alias of SRD_SPECIES — portrait keys use species slugs. */
export const SRD_RACES = SRD_SPECIES;

export const SRD_CLASSES = [
  "barbarian",
  "bard",
  "cleric",
  "druid",
  "fighter",
  "monk",
  "paladin",
  "ranger",
  "rogue",
  "sorcerer",
  "warlock",
  "wizard",
] as const;

export type SrdSpecies = (typeof SRD_SPECIES)[number];
export type SrdRace = SrdSpecies;
export type SrdClass = (typeof SRD_CLASSES)[number];

export const CREATURE_TYPES = [
  "aberration",
  "beast",
  "celestial",
  "construct",
  "dragon",
  "elemental",
  "fey",
  "fiend",
  "giant",
  "humanoid",
  "monstrosity",
  "ooze",
  "plant",
  "undead",
] as const;

export type CreatureType = (typeof CREATURE_TYPES)[number];

/**
 * Map alternate / edition-specific monster slugs onto a shared art file.
 * Keys and values are lowercase-hyphen art filenames (no .webp).
 * Covers SRD 5.1 ↔ 5.2.1 renames and our older generation aliases.
 */
export const MONSTER_ART_ALIASES: Record<string, string> = {
  // 5.2.1 named variants → base art. Used only when the variant has no distinct file of its own.
  "goblin-warrior": "goblin",
  "goblin-boss": "goblin",
  "goblin-minion": "goblin",
  "hobgoblin-warrior": "hobgoblin",
  "hobgoblin-captain": "hobgoblin",
  "bugbear-warrior": "bugbear",
  "bugbear-stalker": "bugbear",
  "kobold-warrior": "kobold",
  "gnoll-warrior": "gnoll",
  "orc-warrior": "orc", // if present
  "cultist-fanatic": "cult-fanatic",
  "priest-acolyte": "acolyte",
  "animated-flying-sword": "flying-sword",
  "animated-rug-of-smothering": "rug-of-smothering",
  "azer-sentinel": "azer",
  "centaur-trooper": "centaur",
  "merfolk-skirmisher": "merfolk",
  "minotaur-of-baphomet": "minotaur",
  "succubus": "succubus-incubus",
  "incubus": "succubus-incubus",
  "giant-venomous-snake": "giant-poisonous-snake",
  "giant-seahorse": "giant-sea-horse",
  "half-dragon": "half-red-dragon-veteran",
  // Older generation filenames → official catalog slugs
  "dragon-red-adult": "adult-red-dragon",
  "dragon-red-young": "young-red-dragon",
  "dragon-blue-adult": "adult-blue-dragon",
  "dragon-blue-young": "young-blue-dragon",
  "dragon-green-adult": "adult-green-dragon",
  "dragon-green-young": "young-green-dragon",
  "dragon-black-adult": "adult-black-dragon",
  "dragon-black-young": "young-black-dragon",
  "dragon-white-adult": "adult-white-dragon",
  "dragon-white-young": "young-white-dragon",
  "dragon-gold-adult": "adult-gold-dragon",
  "dragon-silver-adult": "adult-silver-dragon",
  "dragon-bronze-adult": "adult-bronze-dragon",
  "dragon-copper-adult": "adult-copper-dragon",
  "dragon-brass-adult": "adult-brass-dragon",
  "dragon-wyrmling": "red-dragon-wyrmling",
  "brown-bear": "brown-bear",
  "constrictor-snake": "constrictor-snake",
  "ghost-apparition": "ghost",
};

export function normalizeSlug(s: string | null | undefined): string {
  return String(s ?? "")
    .trim()
    .toLowerCase()
    .replace(/[’'"]/g, "")
    .replace(/[_\s]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/^-+|-+$/g, "");
}

/** Canonical art filename for a monster slug (after edition aliases). */
export function resolveMonsterArtSlug(slug: string): string {
  const s = normalizeSlug(slug);
  return MONSTER_ART_ALIASES[s] ?? s;
}

export function normalizeCreatureType(type: string | null | undefined): string {
  const t = normalizeSlug(type);
  // Catalog sometimes uses "swarm of Tiny beasts"
  if (t.startsWith("swarm")) return "beast";
  return t || "humanoid";
}

export function defaultPortraitPath(
  speciesOrRaceSlug?: string | null,
  classSlug?: string | null,
): string {
  const species = normalizeSlug(speciesOrRaceSlug) || "human";
  const cls = normalizeSlug(classSlug) || "fighter";
  return `/api/art/portraits/${species}-${cls}.webp`;
}

/** Prefer uploaded portrait; else species×class default (raceSlug is an alias of species). */
export function resolvePortraitUrl(opts: {
  portraitUrl?: string | null;
  speciesSlug?: string | null;
  raceSlug?: string | null;
  classSlug?: string | null;
}): string {
  if (opts.portraitUrl && opts.portraitUrl.length > 0) return opts.portraitUrl;
  return defaultPortraitPath(opts.speciesSlug ?? opts.raceSlug, opts.classSlug);
}

export function defaultMonsterArtPath(monsterSlug: string): string {
  return `/api/art/monsters/${resolveMonsterArtSlug(monsterSlug)}.webp`;
}

export function creatureTypeFallbackPath(creatureType: string): string {
  return `/api/art/monsters/_type-${normalizeCreatureType(creatureType)}.webp`;
}

/**
 * Resolve enemy art: custom upload wins, then specific monster art (with edition aliases),
 * then type fallback.
 */
export function resolveMonsterArtUrl(opts: {
  artUrl?: string | null;
  monsterSlug?: string | null;
  creatureType?: string | null;
  name?: string | null;
  artExists?: (relPath: string) => boolean;
}): string | null {
  if (opts.artUrl && opts.artUrl.length > 0) return opts.artUrl;

  const rawSlug = normalizeSlug(opts.monsterSlug) || normalizeSlug(opts.name) || "";
  const artSlug = rawSlug ? resolveMonsterArtSlug(rawSlug) : "";
  const type = normalizeCreatureType(opts.creatureType);

  const exists = opts.artExists;
  if (!exists) {
    if (artSlug) return defaultMonsterArtPath(artSlug);
    return creatureTypeFallbackPath(type);
  }

  if (artSlug) {
    // Distinct art for the exact slug wins (e.g. 5.2.1 goblin-boss), then the aliased base art.
    if (rawSlug !== artSlug) {
      const raw = `monsters/${rawSlug}.webp`;
      if (exists(raw)) return `/api/art/${raw}`;
    }
    const specific = `monsters/${artSlug}.webp`;
    if (exists(specific)) return `/api/art/${specific}`;
  }
  const fb = `monsters/_type-${type}.webp`;
  if (exists(fb)) return `/api/art/${fb}`;
  if (type !== "humanoid" && exists("monsters/_type-humanoid.webp")) {
    return "/api/art/monsters/_type-humanoid.webp";
  }
  return null;
}

export function themeBackgroundPath(themeId: string): string | null {
  const id = normalizeSlug(themeId);
  if (id === "parchment-candles") return "/api/art/textures/parchment.webp";
  if (id === "cosmic-horror") return "/api/art/themes/cosmic-horror-bg.webp";
  if (id === "futuristic-space") return "/api/art/themes/futuristic-space-bg.webp";
  return null;
}
