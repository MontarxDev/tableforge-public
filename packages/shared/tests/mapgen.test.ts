import { describe, it, expect } from "vitest";
import { generateDungeon, revealRoom, toUvttExport } from "../src/mapgen";

describe("mapgen", () => {
  it("is seeded and deterministic", () => {
    const a = generateDungeon(42);
    const b = generateDungeon(42);
    expect(a.rooms).toEqual(b.rooms);
    expect(a.walls.length).toBeGreaterThan(0);
  });
  it("reveals room fog and exports UVTT", () => {
    let m = generateDungeon(7, 20, 20, 3);
    const id = m.rooms[1]?.id;
    expect(id).toBeTruthy();
    m = revealRoom(m, id!);
    const hidden = m.fog.flat().filter(Boolean).length;
    expect(hidden).toBeLessThan(20 * 20);
    const uvtt = toUvttExport(m);
    expect(uvtt.tableforge.rooms).toHaveLength(3);
  });
});
