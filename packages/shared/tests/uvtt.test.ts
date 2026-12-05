import { describe, it, expect } from "vitest";
import { parseUvtt } from "../src/uvtt";

describe("parseUvtt", () => {
  it("reads walls and grid from minimal uvtt", () => {
    const parsed = parseUvtt({
      format: 0.3,
      resolution: { pixels_per_grid: 70, map_size: { x: 10, y: 10 } },
      line_of_sight: [[[0, 0], [10, 0]]],
      portals: [],
      lights: [],
      image: "",
    });
    expect(parsed.grid.pixelsPerGrid).toBe(70);
    expect(parsed.wallCount).toBe(1);
    expect(parsed.hasImage).toBe(false);
  });
});
