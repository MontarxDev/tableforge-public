/**
 * Map backgrounds and lighting presets for the DM Build view, plus a
 * deterministic thumbnail swatch rendered from terrain (no generated art).
 */
import { MAP_BIOMES, type BattleMap, type MapBiome, type TerrainChar } from "./battlemap";
import { MAP_LIGHTINGS, type MapLighting } from "./vision";

export type MapBackgroundKind = "biome" | "image" | "solid" | "texture";
export const MAP_BACKGROUND_KINDS: MapBackgroundKind[] = ["biome", "image", "solid", "texture"];

/** Floor textures the painter already ships; used when background.kind is "texture". */
export const MAP_TEXTURES = ["flagstone", "wood", "cobbles", "dirt", "grass", "forest", "cave", "sand", "snow"] as const;
export type MapTextureId = (typeof MAP_TEXTURES)[number];

export type MapBackground = {
  kind: MapBackgroundKind;
  /** CSS hex for kind "solid". */
  color?: string;
  /** One of MAP_TEXTURES for kind "texture". */
  texture?: MapTextureId;
};

/** DM-facing lighting chips. Values are the existing MapLighting ids. */
export const BUILD_LIGHTING: { id: MapLighting; label: string; hint: string }[] = [
  { id: "daylight", label: "Day", hint: "Bright daylight" },
  { id: "dusk", label: "Dusk", hint: "Dim dusk or dawn" },
  { id: "night", label: "Night", hint: "Outdoor night" },
  { id: "indoor", label: "Torchlit", hint: "Lamp-lit interior" },
  { id: "underground", label: "Underground", hint: "Unlit underground" },
];

const HEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function isMapBackground(v: unknown): v is MapBackground {
  if (!v || typeof v !== "object") return false;
  const k = (v as MapBackground).kind;
  if (!MAP_BACKGROUND_KINDS.includes(k)) return false;
  const color = (v as MapBackground).color;
  if (color != null && (typeof color !== "string" || !HEX.test(color))) return false;
  const texture = (v as MapBackground).texture;
  if (texture != null && !(MAP_TEXTURES as readonly string[]).includes(texture)) return false;
  return true;
}

export function normalizeBackground(v: unknown): MapBackground | null {
  if (v == null) return null;
  if (!isMapBackground(v)) return null;
  if (v.kind === "solid") return { kind: "solid", color: v.color && HEX.test(v.color) ? v.color : "#1a140e" };
  if (v.kind === "texture") return { kind: "texture", texture: v.texture && (MAP_TEXTURES as readonly string[]).includes(v.texture) ? v.texture : "flagstone" };
  return { kind: v.kind };
}

/** Flat swatch colours for library thumbnails, matching the painter's quick-feature tints. */
export const THUMB_TERRAIN: Record<TerrainChar, string> = {
  " ": "#100c09",
  ".": "#5a5044",
  "#": "#2a241c",
  "+": "#6a4a28",
  "/": "#8a6a38",
  ",": "#4a5a32",
  "~": "#2f5566",
  T: "#2f4a22",
  o: "#5d4123",
  "=": "#7a6446",
  "^": "#4a4034",
};

export const THUMB_BIOME_FLOOR: Partial<Record<MapBiome, string>> = {
  forest: "#3d4a28",
  cave: "#3a3228",
  tavern: "#6a4e32",
  city: "#5a5648",
  road: "#6a5a40",
  plain: "#5a6a38",
  dungeon: "#5a5044",
};

export function thumbColorAt(
  m: Pick<BattleMap, "tiles" | "cols" | "rows"> & { biome?: MapBiome; background?: MapBackground | null },
  x: number,
  y: number,
): string {
  const t = (m.tiles[y]?.[x] ?? " ") as TerrainChar;
  if (t === " " || t === "#") return THUMB_TERRAIN[t];
  if (m.background?.kind === "solid" && m.background.color && (t === "." || t === "=" || t === "^")) return m.background.color;
  if (t === "." && m.biome && THUMB_BIOME_FLOOR[m.biome]) return THUMB_BIOME_FLOOR[m.biome]!;
  return THUMB_TERRAIN[t] ?? THUMB_TERRAIN["."];
}

/** Row-major hex colours for a map thumbnail. */
export function thumbColors(
  m: Pick<BattleMap, "tiles" | "cols" | "rows"> & { biome?: MapBiome; background?: MapBackground | null },
): string[][] {
  const cols = Math.max(0, m.cols | 0);
  const rows = Math.max(0, m.rows | 0);
  const out: string[][] = [];
  for (let y = 0; y < rows; y++) {
    const row: string[] = [];
    for (let x = 0; x < cols; x++) row.push(thumbColorAt(m, x, y));
    out.push(row);
  }
  return out;
}

export function isMapBiome(v: unknown): v is MapBiome {
  return typeof v === "string" && (MAP_BIOMES as readonly string[]).includes(v);
}

export function isMapLighting(v: unknown): v is MapLighting {
  return typeof v === "string" && (MAP_LIGHTINGS as readonly string[]).includes(v);
}
