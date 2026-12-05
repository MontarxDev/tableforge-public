import { describe, expect, it } from "vitest";
import { applyStage, captureStage, removeStage, upsertStage, type MapStage } from "../src/map-stage";
import { viewForPlayer, type BattleMap, type MapToken } from "../src/battlemap";

function map(over: Partial<BattleMap> = {}): BattleMap {
  const gob: MapToken = { id: "g1", name: "Snag", kind: "monster", x: 2, y: 2, size: 1, hidden: true };
  const pc: MapToken = { id: "p1", name: "Wren", kind: "pc", x: 1, y: 1, size: 1 };
  return {
    id: "m1",
    campaignId: "c1",
    name: "Ridge Crypt",
    biome: "dungeon",
    cols: 8,
    rows: 6,
    tiles: Array.from({ length: 6 }, () => ".".repeat(8)),
    fog: { enabled: true, mode: "dm", revealed: Array.from({ length: 6 }, () => "0".repeat(8)) },
    lightFt: 0,
    tokens: [gob, pc],
    templates: [],
    version: 1,
    lighting: "underground",
    ...over,
  };
}

describe("map stages", () => {
  it("captures the current placement, then applies a later stage that moves and reveals a hidden token", () => {
    const arrival = captureStage(map(), "Arrival", "s-arrive");
    expect(arrival.snapshot.tokens.find((t) => t.id === "g1")?.hidden).toBe(true);
    const alarm = captureStage(
      map({
        tokens: [
          { id: "g1", name: "Snag", kind: "monster", x: 6, y: 4, size: 1, hidden: false },
          { id: "p1", name: "Wren", kind: "pc", x: 1, y: 1, size: 1 },
        ],
        lighting: "indoor",
        fog: { enabled: true, mode: "dm", revealed: Array.from({ length: 6 }, () => "1".repeat(8)) },
        stageMusic: "combat",
      }),
      "Alarm raised",
      "s-alarm",
    );
    const after = applyStage(map({ stages: [arrival, alarm] }), alarm);
    const snag = after.tokens.find((t) => t.id === "g1")!;
    expect(snag.x).toBe(6);
    expect(snag.y).toBe(4);
    expect(snag.hidden).toBe(false);
    expect(after.lighting).toBe("indoor");
    expect(after.fog.revealed[0]).toBe("11111111");
    expect(after.activeStageId).toBe("s-alarm");
    expect(after.stageMusic).toBe("combat");
  });

  it("spawns a token that exists only in the later stage, and keeps later PCs that were not in the snapshot", () => {
    const stage: MapStage = {
      id: "s-boss",
      name: "Boss fight",
      snapshot: {
        tokens: [
          { id: "g1", x: 2, y: 2, hidden: false },
          { id: "boss", x: 5, y: 3, hidden: false, spawn: { name: "Krel", kind: "monster", size: 1, monsterSlug: "goblin-boss" } },
        ],
        lighting: "night",
      },
    };
    const after = applyStage(map({ tokens: [...map().tokens, { id: "p2", name: "Brannoc", kind: "pc", x: 0, y: 0, size: 1 }] }), stage);
    expect(after.tokens.some((t) => t.id === "boss" && t.name === "Krel" && t.x === 5)).toBe(true);
    expect(after.tokens.some((t) => t.id === "p2" && t.name === "Brannoc")).toBe(true);
  });

  it("updates and removes stages, and strips them from the player view", () => {
    let m = map();
    const s = captureStage(m, "Arrival", "s1");
    m = upsertStage(m, s);
    expect(m.stages).toHaveLength(1);
    m = upsertStage(m, { ...s, name: "Arrival (quiet)" });
    expect(m.stages?.[0].name).toBe("Arrival (quiet)");
    const applied = applyStage(m, s);
    expect(viewForPlayer(applied).stages).toBeUndefined();
    expect(viewForPlayer(applied).activeStageId).toBeUndefined();
    m = removeStage({ ...m, activeStageId: "s1" }, "s1");
    expect(m.stages).toHaveLength(0);
    expect(m.activeStageId).toBeNull();
  });
});
