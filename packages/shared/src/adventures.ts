/**
 * Starter adventures: original, ready-to-play scenarios (SRD monsters and items only).
 * Content lives in the host (packages/host/src/adventures); these are the shared shapes and the
 * encounter-budget maths used by tests and the DM view.
 */
import type { MapBiome } from "./battlemap";
import { editionForCatalog } from "./catalog";
import type { MapLighting } from "./vision";
import type { SceneMood } from "./voice";

/** A monster entry with the slug for each SRD edition (5.2.1 renamed several stock foes). */
export type AdventureFoe = { srd521: string; srd51: string; count: number; name?: string; note?: string };

export type AdventureEncounter = {
  id: string;
  title: string;
  foes: AdventureFoe[];
  /** How the fight plays: tactics, morale, how to avoid it. */
  tactics: string;
  /** Can the party talk / sneak their way past it? */
  optional?: boolean;
  /** Character level the party is expected to have by this fight (default: the adventure's lowest). */
  level?: number;
};

export type AdventureMap = {
  id: string;
  name: string;
  biome: MapBiome;
  seed: number;
  cols?: number;
  rows?: number;
  /** Scene line for the generator's set dressing (rooms, props, ground, light). */
  scene: string;
  lighting?: MapLighting;
};

export type AdventureNpc = {
  id: string;
  name: string;
  species: string;
  role: string;
  /** Public look (safe for players). */
  look: string;
  attitude: "friendly" | "neutral" | "hostile" | "afraid";
  wants: string;
  /** DM-only. */
  secret?: string;
  /** SRD stat block to use if it comes to blows (per edition). */
  stats?: { srd521: string; srd51: string };
};

export type AdventureHandout = { id: string; title: string; body: string; signature?: string };

export type AdventureScene = {
  id: string;
  title: string;
  /** Boxed text the DM reads (or paraphrases) when the scene opens. */
  readAloud: string;
  /** DM notes: what is going on, what the players can learn and do here. */
  dm: string;
  /** Curated offline backdrop slug (data/art/scenes) + a description that picks it. */
  backdrop: string;
  backdropText: string;
  /** Background-music mood for the scene. */
  mood?: SceneMood;
  mapId?: string;
  /** NPCs present (placed as tokens when the scene has a map). */
  npcIds?: string[];
  encounterIds?: string[];
  /** Given to the players when the scene starts. */
  handoutIds?: string[];
  clues?: string[];
  treasure?: { coins?: { gp?: number; sp?: number; cp?: number }; items: string[]; where: string };
  /** Where the story can go next: scene id + what gets the party there. */
  next?: { scene: string; when: string }[];
};

export type Adventure = {
  id: string;
  title: string;
  tagline: string;
  pitch: string;
  levels: [number, number];
  sessions: string;
  setting: string;
  themeId?: string;
  /** Curated backdrop slug for the picker card (default: the first scene's). */
  cover?: string;
  /** Who the villain is, what they want, what happens if nobody stops them. */
  truth: string;
  /** How the DM should adapt when players go off-script. */
  adapting: string;
  npcs: AdventureNpc[];
  maps: AdventureMap[];
  encounters: AdventureEncounter[];
  handouts: AdventureHandout[];
  scenes: AdventureScene[];
  /** Short wrap-up options. */
  endings: string[];
  /** Run by a scripted director (the first-time tutorial): hidden from the picker, no AI scene tools. */
  scripted?: boolean;
};

export type AdventureSummary = Pick<Adventure, "id" | "title" | "tagline" | "pitch" | "levels" | "sessions" | "setting" | "themeId"> & {
  scenes: number;
  encounters: number;
  maps: number;
  /** Picker card art (offline curated backdrop). */
  coverUrl: string;
};

export const summarizeAdventure = (a: Adventure): AdventureSummary => ({
  id: a.id,
  title: a.title,
  tagline: a.tagline,
  pitch: a.pitch,
  levels: a.levels,
  sessions: a.sessions,
  setting: a.setting,
  themeId: a.themeId,
  scenes: a.scenes.length,
  encounters: a.encounters.length,
  maps: a.maps.length,
  coverUrl: `/api/art/scenes/${a.cover ?? a.scenes[0]?.backdrop ?? "road"}.webp`,
});

/** 2024 DMG XP budget per character by level (Low / Moderate / High). */
export const XP_BUDGET: Record<number, [number, number, number]> = {
  1: [50, 75, 100],
  2: [100, 150, 200],
  3: [150, 225, 400],
  4: [250, 375, 500],
  5: [500, 750, 1100],
  6: [600, 1000, 1400],
};

export type EncounterRating = { xp: number; party: number; level: number; low: number; moderate: number; high: number; rating: "trivial" | "low" | "moderate" | "high" | "deadly" };

/** Rate an encounter's total XP against the budget for `party` characters of `level`. */
export function rateEncounter(xp: number, level: number, party = 4): EncounterRating {
  const [l, m, h] = (XP_BUDGET[level] ?? XP_BUDGET[1]).map((v) => v * party);
  const rating = xp < l * 0.5 ? "trivial" : xp <= l ? "low" : xp <= m ? "moderate" : xp <= h ? "high" : "deadly";
  return { xp, party, level, low: l, moderate: m, high: h, rating };
}

/** Foe slug for the campaign's edition. */
export const foeSlug = (f: AdventureFoe, catalogId: string) => (editionForCatalog(catalogId) === "2014" ? f.srd51 : f.srd521);
