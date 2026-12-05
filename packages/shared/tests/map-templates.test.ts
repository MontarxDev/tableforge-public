import { describe, expect, it } from "vitest";
import { MAP_ROOM_TEMPLATES, stampRoomTemplateSeeded, type MapRoomTemplate } from "../src/map-templates";
import { viewForPlayer, type BattleMap } from "../src/battlemap";

function blank(): BattleMap {
  return {
    id: "m1",
    campaignId: "c1",
    name: "Scratch",
    biome: "plain",
    cols: 36,
    rows: 24,
    tiles: Array.from({ length: 24 }, () => " ".repeat(36)),
    fog: { enabled: true, mode: "dm", revealed: Array.from({ length: 24 }, () => "0".repeat(36)) },
    lightFt: 0,
    tokens: [],
    templates: [],
    version: 1,
  };
}

describe("room templates", () => {
  it("stamps every ready-made room with walls or trees, furniture, and rooms the players never see", () => {
    const ids = { n: 0 };
    const newId = () => `id${ids.n++}`;
    const expectStamp = (kind: MapRoomTemplate, pred: (m: BattleMap) => void) => {
      const m = stampRoomTemplateSeeded(blank(), kind, { x: 2, y: 2 }, 42, newId);
      expect(m.rooms?.length).toBeGreaterThan(0);
      expect(m.decor?.length).toBeGreaterThan(0);
      expect(viewForPlayer(m).rooms).toBeUndefined();
      pred(m);
    };
    expectStamp("tavern", (m) => {
      expect(m.tiles[2]![2]).toBe("#");
      expect(m.tiles[12]![8]).toBe("+"); // south door (local 6,10)
      expect(m.tiles[13]![6]).toBe("=");
      expect(m.decor!.some((d) => d.k === "bar-counter" || d.k === "table-round" || d.k === "hearth")).toBe(true);
      expect(m.rooms!.some((r) => r.kind === "hall")).toBe(true);
    });
    expectStamp("crypt", (m) => {
      expect(m.tiles[12]![8]).toBe("^");
      expect(m.rooms!.some((r) => r.kind === "crypt")).toBe(true);
    });
    expectStamp("camp", (m) => {
      expect(m.tiles[2]![2]).toBe("T");
      expect(m.decor!.some((d) => d.k === "campfire")).toBe(true);
    });
    expectStamp("cave", (m) => {
      const pool = m.tiles.join("").includes("~");
      expect(pool).toBe(true);
      expect(m.tiles[8]![10]).toBe("."); // floor inside the cavern
    });
    expectStamp("shop", (m) => {
      expect(m.tiles[10]![6]).toBe("+");
      expect(m.rooms!.some((r) => r.kind === "storage")).toBe(true);
    });
    expect(MAP_ROOM_TEMPLATES).toHaveLength(5);
  });

  it("clips at the map edge and replaces overlapping rooms", () => {
    const first = stampRoomTemplateSeeded(blank(), "tavern", { x: 1, y: 1 }, 1, () => "a");
    const second = stampRoomTemplateSeeded(first, "crypt", { x: 1, y: 1 }, 2, () => "b");
    expect(second.rooms!.every((r) => r.id.startsWith("crypt-") || !r.id.includes("tavern"))).toBe(true);
    const clipped = stampRoomTemplateSeeded(blank(), "cave", { x: 30, y: 20 }, 3, () => "c");
    expect(clipped.tiles[23]!.trimEnd().length).toBeGreaterThan(30);
  });
});
