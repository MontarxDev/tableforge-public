import { describe, expect, it } from "vitest";
import { formatTimer, pauseTimer, publicTimers, startTimer, tickTimers, upsertTimer, type MapTimer } from "../src/map-timers";
import { viewForPlayer, type BattleMap } from "../src/battlemap";
import { applyActions } from "../src/map-triggers";

function blank(timers: MapTimer[] = []): BattleMap {
  return {
    id: "m1",
    campaignId: "c1",
    name: "Hall",
    biome: "dungeon",
    cols: 8,
    rows: 8,
    tiles: Array.from({ length: 8 }, () => ".".repeat(8)),
    fog: { enabled: true, mode: "dm", revealed: Array.from({ length: 8 }, () => "0".repeat(8)) },
    lightFt: 0,
    tokens: [],
    templates: [],
    version: 1,
    timers,
  };
}

const ceiling = (): MapTimer => ({ id: "t1", name: "Ceiling collapse", kind: "rounds", remaining: 3, duration: 3, visible: true });
const fuse = (): MapTimer => ({ id: "t2", name: "Fuse", kind: "realtime", remaining: 10, duration: 10, visible: true });

describe("map timers", () => {
  it("counts down rounds, fires once at zero, and hides secret clocks from players", () => {
    let m = blank([ceiling(), { id: "secret", name: "Reinforcements", kind: "rounds", remaining: 2, duration: 2, visible: false, running: true }]);
    m = startTimer(m, "t1", 0, 1);
    const r2 = tickTimers(m, { type: "round", combatRound: 2 });
    expect(r2.map.timers!.find((t) => t.id === "t1")!.remaining).toBe(2);
    const again = tickTimers(r2.map, { type: "round", combatRound: 2 });
    expect(again.map.timers!.find((t) => t.id === "t1")!.remaining).toBe(2);
    expect(again.expired).toEqual([]);
    let cur = r2.map;
    expect(tickTimers(cur, { type: "round", combatRound: 3 }).map.timers!.find((t) => t.id === "t1")!.remaining).toBe(1);
    cur = tickTimers(cur, { type: "round", combatRound: 3 }).map;
    const zero = tickTimers(cur, { type: "round", combatRound: 4 });
    expect(zero.expired).toEqual(["t1"]);
    expect(zero.map.timers!.find((t) => t.id === "t1")).toMatchObject({ remaining: 0, running: false, expired: true });
    const pub = viewForPlayer(zero.map);
    expect(pub.timers?.some((t) => t.name === "Ceiling collapse")).toBe(true);
    expect(pub.timers?.some((t) => t.id === "secret")).toBeFalsy();
    expect(viewForPlayer(blank([{ ...ceiling(), visible: false, running: true }])).timers).toBeUndefined();
  });

  it("runs a realtime clock from a deadline, pauses, and starts from a trigger action", () => {
    const t0 = 1_000_000;
    let m = startTimer(blank([fuse()]), "t2", t0);
    expect(m.timers![0]!.deadline).toBe(t0 + 10_000);
    expect(tickTimers(m, { type: "realtime", now: t0 + 4000 }, t0 + 4000).expired).toEqual([]);
    m = pauseTimer(m, "t2", t0 + 4000);
    expect(m.timers![0]).toMatchObject({ running: false, remaining: 6, deadline: undefined });
    m = startTimer(m, "t2", t0 + 5000);
    const boom = tickTimers(m, { type: "realtime", now: t0 + 16000 }, t0 + 16000);
    expect(boom.expired).toEqual(["t2"]);
    const started = applyActions(blank([fuse()]), [{ type: "start-timer", timerId: "t2" }], () => "x");
    expect(started.map.timers![0]!.running).toBe(true);
    expect(started.effects).toContainEqual({ type: "timer", timerId: "t2" });
    expect(formatTimer({ kind: "rounds", remaining: 3 })).toBe("3 rounds");
    expect(publicTimers([{ ...fuse(), running: true, deadline: t0 + 10_000 }], t0 + 1000)![0]!.remaining).toBe(9);
  });
});
