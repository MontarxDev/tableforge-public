/**
 * Living scene art + cinematic moments (shared contract between host and client).
 *
 * Scene art: the AI DM (or the human DM) sets a scene with a short visual description.
 * In the cloud the host generates a wide painterly illustration; offline it picks one of
 * the curated backdrops below by mood/keyword. Custom uploads always win.
 */

/** Painterly house style shared with the portrait/monster set (prepended to every scene prompt). */
export const SCENE_STYLE_PROMPT =
  "Premium oil-painted fantasy environment illustration for a high-end tabletop RPG, wide cinematic 16:9 establishing shot, " +
  "rich painterly brushwork, dramatic atmospheric lighting, strong depth and composition, cohesive with a painted character-portrait set. " +
  "No text, no captions, no UI, no watermark, no logos, no real people, no recognizable copyrighted characters; any figures are small, distant and anonymous.";

export type ScenePreset = {
  slug: string;
  label: string;
  /** Mood tags the DM/AI may pass (e.g. "cozy", "eerie", "epic"). */
  moods: string[];
  /** Words that, when present in a scene description, select this backdrop offline. */
  keywords: string[];
  /** Visual description used to pre-generate the backdrop. */
  prompt: string;
};

export const SCENE_PRESETS: ScenePreset[] = [
  { slug: "tavern", label: "Tavern", moods: ["cozy", "warm", "social", "rest"], keywords: ["tavern", "inn", "pub", "alehouse", "taproom", "bar"], prompt: "Interior of a bustling medieval fantasy tavern at night, roaring hearth, candlelit wooden beams, tankards on long tables, warm amber glow, cozy smoke haze." },
  { slug: "forest", label: "Forest", moods: ["calm", "wild", "mysterious", "travel"], keywords: ["forest", "woods", "wood", "woodland", "grove", "trees", "thicket", "jungle", "pine", "pines", "oaks", "clearing", "undergrowth", "underbrush", "thorns", "blackthorn", "brambles", "treeline"], prompt: "Ancient misty forest with towering moss-covered trees, god rays piercing the canopy, ferns and a faint winding deer path, green and gold palette." },
  { slug: "road", label: "Open road", moods: ["travel", "calm", "adventure"], keywords: ["road", "path", "trail", "highway", "journey", "travel", "crossroads", "wagon"], prompt: "A winding dirt road through rolling green hills toward distant mountains at golden hour, an old wooden signpost and a lone wagon far away, epic sky." },
  { slug: "dungeon-corridor", label: "Dungeon corridor", moods: ["tense", "dark", "danger"], keywords: ["dungeon", "corridor", "hallway", "passage", "prison", "cell", "sewer"], prompt: "A long torchlit stone dungeon corridor with arched ceilings, chains, puddles reflecting firelight, iron-banded doors, oppressive shadows." },
  { slug: "cave", label: "Cave", moods: ["dark", "mysterious", "danger"], keywords: ["cave", "cavern", "grotto", "tunnel", "mine", "lair"], prompt: "A vast natural cavern with glittering stalactites, an underground pool reflecting faint bioluminescent light, deep blue and teal shadows." },
  { slug: "crypt", label: "Crypt", moods: ["eerie", "dread", "undead", "horror"], keywords: ["crypt", "tomb", "catacomb", "grave", "graveyard", "cemetery", "mausoleum", "ossuary", "barrow"], prompt: "An ancient crypt of stone sarcophagi and skull-lined niches, cold green ghostlight, cobwebs, drifting dust, eerie and silent." },
  { slug: "castle-hall", label: "Castle hall", moods: ["regal", "formal", "intrigue"], keywords: ["castle", "throne", "hall", "keep", "palace", "court", "manor", "fortress"], prompt: "A grand castle throne hall with soaring gothic columns, tall stained-glass windows casting colored light, banners and a long red carpet to an empty throne." },
  { slug: "city-street", label: "City street", moods: ["busy", "intrigue", "urban"], keywords: ["city", "street", "town", "alley", "alleyway", "district", "village", "docks quarter"], prompt: "A cobblestone fantasy city street at dusk, half-timbered houses leaning overhead, glowing lanterns, light rain sheen, distant cathedral spire." },
  { slug: "market", label: "Market", moods: ["busy", "cheerful", "social"], keywords: ["market", "bazaar", "fair", "shop", "merchant", "square", "stall"], prompt: "A colorful open-air fantasy market square with canopied stalls, spices, fabrics and fruit, bunting overhead, bright midday sun." },
  { slug: "mountain-pass", label: "Mountain pass", moods: ["epic", "harsh", "travel"], keywords: ["mountain", "pass", "peak", "cliff", "ridge", "summit", "highlands"], prompt: "A narrow mountain pass between snowy jagged peaks, a precarious stone trail and old rope bridge, swirling clouds, dramatic cold light." },
  { slug: "swamp", label: "Swamp", moods: ["eerie", "oppressive", "danger"], keywords: ["swamp", "marsh", "bog", "fen", "bayou", "mire"], prompt: "A fog-choked swamp with twisted mangrove roots, murky green water, hanging moss, will-o'-wisp lights glowing in the distance." },
  { slug: "desert", label: "Desert", moods: ["harsh", "epic", "ancient"], keywords: ["desert", "dune", "sand", "oasis", "wastes", "badlands"], prompt: "Endless golden desert dunes under a blazing sky, half-buried ruins of an ancient statue, heat shimmer, long shadows." },
  { slug: "snowfield", label: "Snowfield", moods: ["cold", "lonely", "harsh"], keywords: ["snow", "ice", "tundra", "frozen", "glacier", "winter", "blizzard"], prompt: "A vast windswept snowfield under pale blue twilight, frozen pine trees, distant ice-capped ruins, aurora faintly in the sky." },
  { slug: "coast-ship", label: "Coast & ship", moods: ["adventure", "travel", "open"], keywords: ["ship", "sea", "ocean", "coast", "harbor", "harbour", "dock", "docks", "port", "beach", "sail", "boat", "pier"], prompt: "A tall-masted sailing ship anchored off a rocky coast at sunset, crashing waves, gulls, lighthouse on the cliff, warm orange and teal sky." },
  { slug: "temple", label: "Temple", moods: ["sacred", "calm", "awe"], keywords: ["temple", "shrine", "church", "chapel", "sanctuary", "monastery", "altar", "cathedral"], prompt: "Interior of a serene ancient temple with marble columns, a radiant beam of light on a stone altar, incense smoke, golden statues in alcoves." },
  { slug: "wizard-tower", label: "Wizard tower", moods: ["arcane", "mysterious", "study"], keywords: ["wizard", "tower", "library", "study", "laboratory", "arcane", "sanctum", "observatory"], prompt: "A circular wizard's tower study crowded with books, glowing arcane orbs, brass astrolabes, potions and scrolls, starry night through tall windows." },
  { slug: "campfire-night", label: "Campfire", moods: ["rest", "cozy", "calm", "night"], keywords: ["camp", "campfire", "fire", "rest", "night", "bedroll", "long rest", "short rest"], prompt: "A small campfire in a forest clearing under a starry night sky, bedrolls and packs around the fire, warm firelight against deep blue darkness." },
  { slug: "battlefield", label: "Battlefield", moods: ["epic", "war", "grim", "combat"], keywords: ["battle", "battlefield", "war", "siege", "army", "skirmish", "ruins of war"], prompt: "A smoky battlefield at dawn with broken banners, scattered shields and spears, burning siege engines on the horizon, grim red sky." },
  { slug: "underdark", label: "Underdark", moods: ["alien", "dark", "danger", "wonder"], keywords: ["underdark", "underground", "abyss", "chasm", "deep", "fungal", "mushroom"], prompt: "A colossal underground cavern of giant glowing purple and blue mushrooms, an underground river and a distant spired dark city carved into rock." },
  { slug: "feywild-glade", label: "Feywild glade", moods: ["whimsical", "magical", "wonder"], keywords: ["fey", "feywild", "glade", "fairy", "faerie", "enchanted", "meadow", "garden"], prompt: "An enchanted feywild glade with luminous flowers, floating motes of light, a ring of mushrooms, pastel twilight and impossibly large blossoms." },
];

export const SCENE_PRESET_SLUGS = SCENE_PRESETS.map((s) => s.slug);

export function scenePresetPath(slug: string): string {
  return `/api/art/scenes/${slug}.webp`;
}

/**
 * Pick the best curated backdrop for a description/mood (offline fallback).
 * Keyword hits in the description dominate; mood tags break ties; defaults to "road".
 */
export function pickScenePreset(description: string | null | undefined, mood?: string | null): ScenePreset {
  const text = ` ${String(description ?? "").toLowerCase().replace(/[^a-z0-9' ]+/g, " ")} `;
  const m = String(mood ?? "").toLowerCase().trim();
  let best: ScenePreset | null = null;
  let bestScore = 0;
  for (const p of SCENE_PRESETS) {
    let score = 0;
    if (text.includes(` ${p.slug.replace(/-/g, " ")} `)) score += 6;
    for (const k of p.keywords) if (text.includes(` ${k} `) || text.includes(` ${k}s `)) score += 4;
    if (m && p.moods.includes(m)) score += 2;
    if (m && p.slug === m) score += 8;
    if (score > bestScore) {
      best = p;
      bestScore = score;
    }
  }
  return best ?? SCENE_PRESETS.find((p) => p.slug === "road")!;
}

/** Stable key for "same place again" reuse (lowercased location name or description words). */
export function sceneKey(location: string | null | undefined, description?: string | null): string {
  const base = String(location || description || "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !["the", "and", "with", "into", "from", "that", "this"].includes(w))
    .slice(0, location ? 8 : 6)
    .join("-");
  return base.slice(0, 80) || "scene";
}

export type SceneArt = {
  id: string;
  campaignId: string;
  sessionId: string | null;
  key: string;
  title: string;
  description: string;
  mood: string | null;
  /** generated | preset | upload */
  source: "generated" | "preset" | "upload";
  url: string;
  createdAt: string;
  /** Optional hash of the visual brief — used to dedupe look-ahead / set_scene gens. */
  briefHash?: string | null;
};

/* ------------------------------------------------------------------ */
/* Cinematic moments                                                   */
/* ------------------------------------------------------------------ */

export type MomentKind = "crit" | "fumble" | "killing-blow" | "pc-down" | "level-up" | "rare-loot" | "boss-reveal" | "npc-intro";

export type CinematicMoment = {
  id: string;
  kind: MomentKind;
  title: string;
  line: string;
  /** Art shown on the card (monster/portrait/item art or the moment's default art). */
  artUrl: string;
  /** Optional small inset (e.g. the PC's portrait on a crit). */
  insetUrl?: string | null;
  /** Character whose phone should also show the card (null = table only / everyone). */
  characterId: string | null;
  /** Journal entry behind the card (npc-intro): clients crossfade to its current portrait. */
  entryId?: string | null;
  at: string;
};

export const MOMENT_DEFAULTS: Record<MomentKind, { title: string; art: string }> = {
  crit: { title: "Critical Hit!", art: "/api/art/moments/critical-hit.webp" },
  fumble: { title: "Natural 1", art: "/api/art/moments/fumble.webp" },
  "killing-blow": { title: "Killing Blow", art: "/api/art/moments/killing-blow.webp" },
  "pc-down": { title: "Hero Falls", art: "/api/art/moments/fallen-hero.webp" },
  "level-up": { title: "Level Up!", art: "/api/art/moments/level-up.webp" },
  "rare-loot": { title: "Rare Treasure", art: "/api/art/moments/rare-loot.webp" },
  "boss-reveal": { title: "A Foe Emerges", art: "/api/art/moments/boss-reveal.webp" },
  "npc-intro": { title: "A New Face", art: "/api/art/npcs/commoner-man.webp" },
};

/** Item rarities that trigger a "rare loot" moment. */
export const RARE_LOOT_RARITIES = ["rare", "very rare", "very-rare", "legendary", "artifact"];

export function isRareRarity(r: string | null | undefined): boolean {
  return RARE_LOOT_RARITIES.includes(String(r ?? "").toLowerCase().trim());
}

/** Minimal combatant shape for moment detection (host enriches with displayArtUrl). */
type MomentCombatant = { id: string; name: string; hp: number; maxHp: number; isPc: boolean; isBoss?: boolean; displayArtUrl?: string | null };
type MomentCombat = { id: string; status: string; combatants: MomentCombatant[] } | null | undefined;

/** HP at/above this marks a foe as a boss for the reveal card even without an explicit flag. */
export const BOSS_HP_THRESHOLD = 100;

export function isBossCombatant(c: Pick<MomentCombatant, "isPc" | "isBoss" | "maxHp">): boolean {
  return !c.isPc && (Boolean(c.isBoss) || Number(c.maxHp) >= BOSS_HP_THRESHOLD);
}

/**
 * Compare two combat snapshots and return cinematic moments:
 * a foe dropping to 0 (killing blow), a PC dropping to 0 (hero falls), a boss appearing.
 */
export function detectCombatMoments(prev: MomentCombat, next: MomentCombat): Array<Omit<CinematicMoment, "id" | "at">> {
  const out: Array<Omit<CinematicMoment, "id" | "at">> = [];
  if (!next || next.status !== "active") return out;
  const sameFight = prev && prev.id === next.id && prev.status === "active";
  const before = new Map((sameFight ? prev!.combatants : []).map((c) => [c.id, c]));
  for (const c of next.combatants) {
    const p = before.get(c.id);
    if (!p) {
      if (isBossCombatant(c)) {
        out.push({ kind: "boss-reveal", title: MOMENT_DEFAULTS["boss-reveal"].title, line: `${c.name} enters the fray!`, artUrl: c.displayArtUrl || MOMENT_DEFAULTS["boss-reveal"].art, characterId: null });
      }
      continue;
    }
    if (p.hp > 0 && c.hp <= 0) {
      if (c.isPc) {
        out.push({ kind: "pc-down", title: MOMENT_DEFAULTS["pc-down"].title, line: `${c.name} falls — death saves begin.`, artUrl: MOMENT_DEFAULTS["pc-down"].art, characterId: null });
      } else {
        out.push({
          kind: "killing-blow",
          title: isBossCombatant(c) ? "The Boss Falls!" : MOMENT_DEFAULTS["killing-blow"].title,
          line: `${c.name} is slain.`,
          artUrl: c.displayArtUrl || MOMENT_DEFAULTS["killing-blow"].art,
          characterId: null,
        });
      }
    }
  }
  return out;
}

/** Moment for a natural 20 / natural 1 on a d20 roll (null when neither). */
export function rollMoment(input: {
  nat20?: boolean;
  nat1?: boolean;
  who: string;
  label?: string | null;
  kind?: string | null;
  characterId?: string | null;
  portraitUrl?: string | null;
}): Omit<CinematicMoment, "id" | "at"> | null {
  const label = String(input.label ?? "").trim();
  const isAttack = /attack|hit|strike|smite|shot|stab|slash/i.test(`${input.kind ?? ""} ${label}`);
  if (input.nat20) {
    return {
      kind: "crit",
      title: isAttack ? "Critical Hit!" : "Natural 20!",
      line: `${input.who}${label ? ` — ${label}` : ""}`,
      artUrl: MOMENT_DEFAULTS.crit.art,
      insetUrl: input.portraitUrl ?? null,
      characterId: input.characterId ?? null,
    };
  }
  if (input.nat1) {
    return {
      kind: "fumble",
      title: MOMENT_DEFAULTS.fumble.title,
      line: `${input.who}${label ? ` — ${label}` : ""} goes badly wrong.`,
      artUrl: MOMENT_DEFAULTS.fumble.art,
      insetUrl: input.portraitUrl ?? null,
      characterId: input.characterId ?? null,
    };
  }
  return null;
}
