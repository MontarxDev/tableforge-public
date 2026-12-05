export type UvttSummary = {
  grid: { pixelsPerGrid: number };
  wallCount: number;
  portalCount: number;
  hasImage: boolean;
};

export function parseUvtt(json: unknown): UvttSummary {
  if (!json || typeof json !== "object") throw new Error("Invalid UVTT JSON");
  const o = json as any;
  const pixels =
    o.resolution?.pixels_per_grid ??
    o.resolution?.pixelsPerGrid ??
    o.grid?.size ??
    70;
  const walls = Array.isArray(o.line_of_sight) ? o.line_of_sight.length : 0;
  const portals = Array.isArray(o.portals) ? o.portals.length : 0;
  const image = typeof o.image === "string" ? o.image : "";
  return {
    grid: { pixelsPerGrid: Number(pixels) || 70 },
    wallCount: walls,
    portalCount: portals,
    hasImage: image.length > 0,
  };
}
