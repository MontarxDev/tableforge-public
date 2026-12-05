import { describe, expect, it } from "vitest";
import { isMapBackground, normalizeBackground, thumbColorAt, thumbColors } from "../src/map-background";

const tiles = ["##########", "#........#", "#..^^^...#", "#........#", "##########"];
const map = { tiles, cols: 10, rows: 5, biome: "dungeon" as const };

describe("map backgrounds and thumbnails", () => {
  it("accepts a solid colour and rejects a bad hex", () => {
    expect(isMapBackground({ kind: "solid", color: "#1a140e" })).toBe(true);
    expect(isMapBackground({ kind: "solid", color: "red" })).toBe(false);
    expect(normalizeBackground({ kind: "texture", texture: "wood" })).toEqual({ kind: "texture", texture: "wood" });
    expect(normalizeBackground({ kind: "nope" })).toBeNull();
  });

  it("paints walls darker than floor in the thumbnail, and stairs as treads", () => {
    expect(thumbColorAt(map, 0, 0)).toBe("#2a241c");
    expect(thumbColorAt(map, 1, 1)).toBe("#5a5044");
    expect(thumbColorAt(map, 3, 2)).toBe("#4a4034");
    const colors = thumbColors(map);
    expect(colors).toHaveLength(5);
    expect(colors[0]).toHaveLength(10);
    expect(colors[0][0]).not.toBe(colors[1][1]);
  });

  it("uses a solid background colour on floor cells only", () => {
    const bg = { kind: "solid" as const, color: "#224466" };
    expect(thumbColorAt({ ...map, background: bg }, 1, 1)).toBe("#224466");
    expect(thumbColorAt({ ...map, background: bg }, 0, 0)).toBe("#2a241c");
  });
});
