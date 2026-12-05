import { describe, expect, it } from "vitest";
import { applyActions, snapshotUndo, applyUndo } from "../src/map-triggers";
import { captureStage, applyStage } from "../src/map-stage";
import { isMapWeather, WEATHER_AMBIENCE } from "../src/map-weather";
import type { BattleMap } from "../src/battlemap";

function map(over: Partial<BattleMap> = {}): BattleMap {
  return {
    id: "m1", campaignId: "c1", name: "Ridge Crypt", biome: "dungeon", cols: 8, rows: 6,
    tiles: Array.from({ length: 6 }, () => ".".repeat(8)),
    fog: { enabled: true, mode: "dm", revealed: Array.from({ length: 6 }, () => "0".repeat(8)) },
    lightFt: 0, tokens: [], templates: [], version: 1, lighting: "underground", ...over,
  };
}

describe("map weather", () => {
  it("applies rain and nightfall, and a stage can restore clear weather", () => {
    expect(isMapWeather("rain")).toBe(true);
    expect(WEATHER_AMBIENCE.rain).toBe("rain");
    const r = applyActions(map(), [{ type: "set-weather", weather: "rain" }], () => "x");
    expect(r.map.weather).toBe("rain");
    expect(r.effects).toEqual([{ type: "weather", weather: "rain" }]);
    const night = applyActions(r.map, [{ type: "set-weather", weather: "nightfall" }], () => "x");
    expect(night.map.weather).toBe("nightfall");
    expect(night.map.lighting).toBe("night");
    const undo = applyUndo(night.map, snapshotUndo(map({ weather: "rain", lighting: "underground" })));
    expect(undo.weather).toBe("rain");
    expect(undo.lighting).toBe("underground");
    const stage = captureStage(map({ weather: "clear" as any }), "Arrival", "s1");
    const back = applyStage(night.map, { ...stage, snapshot: { ...stage.snapshot, weather: null } });
    expect(back.weather).toBeNull();
  });
});
