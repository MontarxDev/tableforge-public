import { describe, expect, it } from "vitest";
import { rollEncounter, spawnEncounter, type EncounterTable } from "../src/map-encounters";
import { viewForPlayer, type BattleMap } from "../src/battlemap";

const table: EncounterTable = {
  id: "t1",
  name: "Cellar wanderers",
  zone: { x: 2, y: 2, w: 4, h: 3 },
  rows: [
    { id: "r1", name: "Giant rat", weight: 3, count: 2, monsterSlug: "giant-rat" },
    { id: "r2", name: "Goblin scout", weight: 1, monsterSlug: "goblin" },
  ],
};

function map(): BattleMap {
  return {
    id: "m1", campaignId: "c1", name: "Ridge Crypt", biome: "dungeon", cols: 10, rows: 8,
    tiles: Array.from({ length: 8 }, () => ".".repeat(10)),
    fog: { enabled: true, mode: "dm", revealed: Array.from({ length: 8 }, () => "0".repeat(10)) },
    lightFt: 0, tokens: [], templates: [], version: 1, encounterTables: [table],
  };
}

describe("encounter tables", () => {
  it("picks a weighted row and spawns that many tokens in the zone", () => {
    const rats = rollEncounter(table, () => 0); // first row
    expect(rats?.name).toBe("Giant rat");
    const gob = rollEncounter(table, () => 0.99);
    expect(gob?.name).toBe("Goblin scout");
    const next = spawnEncounter(map(), table, rats!, (i) => `r${i}`);
    expect(next.tokens).toHaveLength(2);
    expect(next.tokens.every((t) => t.x >= 2 && t.x < 6 && t.y >= 2 && t.y < 5)).toBe(true);
    expect(viewForPlayer({ ...next, encounterTables: [table] }).encounterTables).toBeUndefined();
  });
});

describe("encounter spawn without a zone", () => {
  it("clusters rolled tokens near the middle of the map, not the corner", async () => {
    const { spawnEncounter } = await import("../src/map-encounters");
    const m: any = { id: "m", campaignId: "c", name: "M", biome: "dungeon", cols: 20, rows: 10, tiles: Array.from({ length: 10 }, () => ".".repeat(20)), fog: { enabled: false, mode: "dm", revealed: [] }, lightFt: 0, tokens: [], templates: [], version: 1 };
    const next = spawnEncounter(m, { id: "t", name: "T", rows: [] }, { id: "r", name: "Rat", weight: 1, count: 3 });
    expect(next.tokens).toHaveLength(3);
    for (const t of next.tokens) {
      expect(Math.abs(t.x - 10)).toBeLessThanOrEqual(2);
      expect(Math.abs(t.y - 5)).toBeLessThanOrEqual(2);
    }
  });
});
