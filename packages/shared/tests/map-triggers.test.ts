import { describe, expect, it } from "vitest";
import { applyStage, captureStage } from "../src/map-stage";
import { applyUndo, fireTrigger, shouldFire, undoTriggerLog, whenMatches, type MapTrigger } from "../src/map-triggers";
import { viewForPlayer, type BattleMap, type MapToken } from "../src/battlemap";

function map(over: Partial<BattleMap> = {}): BattleMap {
  const gob: MapToken = { id: "g1", name: "Snag", kind: "monster", x: 2, y: 2, size: 1, hidden: true };
  return {
    id: "m1",
    campaignId: "c1",
    name: "Ridge Crypt",
    biome: "dungeon",
    cols: 10,
    rows: 8,
    tiles: Array.from({ length: 8 }, () => ".".repeat(10)),
    fog: { enabled: true, mode: "dm", revealed: Array.from({ length: 8 }, () => "0".repeat(10)) },
    lightFt: 0,
    tokens: [gob],
    templates: [],
    version: 1,
    lighting: "underground",
    ...over,
  };
}

const trap: MapTrigger = {
  id: "t1",
  name: "Pit trap",
  when: { type: "trap", tokenId: "pit-1" },
  then: [
    { type: "spawn", tokens: [
      { name: "Goblin 1", kind: "monster", x: 6, y: 3 },
      { name: "Goblin 2", kind: "monster", x: 7, y: 3 },
      { name: "Goblin 3", kind: "monster", x: 8, y: 3 },
    ]},
    { type: "reveal-fog", rect: { x: 5, y: 2, w: 4, h: 3 } },
  ],
  else: [{ type: "move", tokenId: "g1", x: 4, y: 1 }, { type: "reveal", tokenId: "g1" }],
  once: true,
};

const ids = { logId: "log-1", at: "2026-11-15T03:00:00.000Z", newTokenId: (i: number) => `s${i}` };

describe("map triggers", () => {
  it("fires THEN when the trap goes off: spawns three goblins and reveals fog", () => {
    const ev = { type: "trap" as const, tokenId: "pit-1" };
    expect(whenMatches(trap.when, ev)).toBe(true);
    const r = fireTrigger(map(), trap, ev, ids)!;
    expect(r.usedElse).toBe(false);
    expect(r.map.tokens.filter((t) => t.name.startsWith("Goblin"))).toHaveLength(3);
    expect(r.map.fog.revealed[2].slice(5, 9)).toBe("1111");
    expect(r.map.triggers?.[0].firedCount).toBe(1);
  });

  it("fires ELSE when the same trap is resolved but did not go off, and ignores unrelated events", () => {
    const r = fireTrigger(map(), trap, { type: "trap", tokenId: "pit-1", happened: false }, ids)!;
    expect(r.usedElse).toBe(true);
    const snag = r.map.tokens.find((t) => t.id === "g1")!;
    expect(snag.x).toBe(4);
    expect(snag.y).toBe(1);
    expect(snag.hidden).toBe(false);
    expect(r.map.tokens.some((t) => t.name.startsWith("Goblin"))).toBe(false);
    expect(shouldFire(trap, { type: "trap", tokenId: "other-pit", happened: false }).fire).toBe(false);
    expect(shouldFire(trap, { type: "round", n: 3 }).fire).toBe(false);
  });

  it("applies a stage transition, and undo restores the previous tokens and lighting", () => {
    let m = map({ lighting: "underground" });
    const alarm = captureStage(
      map({
        lighting: "indoor",
        tokens: [{ id: "g1", name: "Snag", kind: "monster", x: 8, y: 6, size: 1, hidden: false }],
      }),
      "Alarm raised",
      "s-alarm",
    );
    m = { ...m, stages: [alarm] };
    const trig: MapTrigger = { id: "t2", name: "Raise the alarm", when: { type: "dm-button", label: "Raise alarm" }, then: [{ type: "go-to-stage", stageId: "s-alarm" }] };
    const r = fireTrigger(m, trig, { type: "dm-button", buttonLabel: "Raise alarm" }, ids)!;
    expect(r.map.activeStageId).toBe("s-alarm");
    expect(r.map.lighting).toBe("indoor");
    expect(r.map.tokens.find((t) => t.id === "g1")?.x).toBe(8);
    const undone = undoTriggerLog(r.map, r.log.id)!;
    expect(undone.lighting).toBe("underground");
    expect(undone.tokens.find((t) => t.id === "g1")?.x).toBe(2);
    expect(undone.triggerLog ?? []).toHaveLength(0);
    expect(applyUndo(r.map, r.log.undo).lighting).toBe("underground");
  });

  it("does not fire a once-trigger twice, and strips triggers from the player view", () => {
    const first = fireTrigger(map({ triggers: [trap] }), trap, { type: "trap", tokenId: "pit-1" }, ids)!;
    const again = fireTrigger(first.map, first.map.triggers![0], { type: "trap", tokenId: "pit-1" }, { ...ids, logId: "log-2" });
    expect(again).toBeNull();
    expect(viewForPlayer(first.map).triggers).toBeUndefined();
    expect(viewForPlayer(first.map).triggerLog).toBeUndefined();
  });

  it("matches hp-below only when hit points drop under the threshold", () => {
    const t: MapTrigger = { id: "t3", name: "Boss bloodied", when: { type: "hp-below", tokenId: "g1", hp: 10 }, then: [{ type: "change-music", trackId: "boss" }] };
    expect(shouldFire(t, { type: "hp-below", tokenId: "g1", hp: 9 }).fire).toBe(true);
    expect(shouldFire(t, { type: "hp-below", tokenId: "g1", hp: 10 }).usedElse).toBe(false);
    expect(shouldFire({ ...t, else: [{ type: "change-music", trackId: "combat" }] }, { type: "hp-below", tokenId: "g1", hp: 10 }).usedElse).toBe(true);
  });
});

describe("else by round", () => {
  const timed: MapTrigger = { ...trap, id: "t2", elseRound: 3 };
  it("runs ELSE when combat reaches the else round and the trap never went off", () => {
    expect(shouldFire(timed, { type: "round", round: 2 }).fire).toBe(false);
    const r = fireTrigger(map(), timed, { type: "round", round: 3 }, ids)!;
    expect(r.usedElse).toBe(true);
    expect(r.map.tokens.find((t) => t.id === "g1")).toMatchObject({ x: 4, y: 1, hidden: false });
  });
  it("skips the deadline once the trap already fired", () => {
    expect(shouldFire({ ...timed, firedCount: 1 }, { type: "round", round: 3 }).fire).toBe(false);
    expect(shouldFire({ ...timed, once: false, firedCount: 1 }, { type: "round", round: 3 }).fire).toBe(false);
  });
});

describe("scoped undo", () => {
  const idsN = (n: number) => ({ logId: `log-${n}`, at: "2026-11-15T05:00:00Z", newTokenId: (i: number) => `spawn-${n}-${i}` });
  it("rolls back only that firing: later weather, later firings and later moves stay", async () => {
    const { planUndo } = await import("../src/map-triggers");
    const weatherRule: MapTrigger = { id: "w", name: "Storm", when: { type: "dm-button", label: "Storm" }, then: [{ type: "set-weather", weather: "rain" }] };
    const bell: MapTrigger = { id: "b", name: "Bell", when: { type: "dm-button", label: "Bell" }, then: [{ type: "spawn", tokens: [{ name: "Guard", kind: "npc", x: 1, y: 1 }] }] };
    let m = map({ triggers: [trap, weatherRule, bell] });
    const a = fireTrigger(m, trap, { type: "trap", tokenId: "pit-1" }, idsN(1))!;
    m = a.map;
    m = fireTrigger(m, weatherRule, { type: "dm-button", buttonLabel: "Storm" }, idsN(2))!.map;
    m = fireTrigger(m, bell, { type: "dm-button", buttonLabel: "Bell" }, idsN(3))!.map;
    // The DM drags one goblin after it spawned (it still goes: it came from this firing).
    m = { ...m, tokens: m.tokens.map((t) => (t.id === "spawn-1-0" ? { ...t, x: 0, y: 0 } : t)) };
    const out = planUndo(m, "log-1")!;
    expect(out.map.tokens.some((t) => t.name.startsWith("Goblin"))).toBe(false);
    expect(out.map.tokens.some((t) => t.name === "Guard")).toBe(true);
    expect(out.map.weather).toBe("rain");
    expect(out.map.fog.revealed.join("")).not.toContain("1");
    expect(out.map.triggers!.find((t) => t.id === "t1")!.firedCount).toBe(0);
    expect(out.map.triggerLog!.map((l) => l.id)).toEqual(["log-2", "log-3"]);
    expect(out.plan.reverts).toEqual(["Removes Goblin 1, Goblin 2, Goblin 3", "Covers 12 fog squares again"]);
  });

  it("keeps a token's later move and says so, but puts back a move nobody touched", async () => {
    const { planUndo, describeUndo } = await import("../src/map-triggers");
    const shove: MapTrigger = { id: "s", name: "Shove", when: { type: "dm-button", label: "Go" }, then: [{ type: "move", tokenId: "g1", x: 5, y: 5 }, { type: "set-weather", weather: "fog" }] };
    const fired = fireTrigger(map({ triggers: [shove] }), shove, { type: "dm-button", buttonLabel: "Go" }, idsN(1))!;
    expect(planUndo(fired.map, "log-1")!.map.tokens[0]).toMatchObject({ x: 2, y: 2 });
    expect(describeUndo(fired.map, "log-1")).toBe("Snag back to how it was · Weather back to clear");
    const later = { ...fired.map, weather: "snow" as const, tokens: fired.map.tokens.map((t) => ({ ...t, x: 7 })) };
    const out = planUndo(later, "log-1")!;
    expect(out.map.tokens[0].x).toBe(7);
    expect(out.map.weather).toBe("snow");
    expect(out.plan.keeps).toEqual(["Snag (changed again later)", "weather (changed again later)"]);
  });

  it("caps the firing log at 30 entries", () => {
    const bell: MapTrigger = { id: "b", name: "Bell", when: { type: "dm-button", label: "Bell" }, then: [{ type: "play-sound", soundId: "door" }] };
    let m = map({ triggers: [bell] });
    for (let i = 0; i < 35; i++) m = fireTrigger(m, m.triggers![0], { type: "dm-button", buttonLabel: "Bell" }, idsN(i))!.map;
    expect(m.triggerLog).toHaveLength(30);
    expect(m.triggerLog![0].id).toBe("log-5");
  });
});

describe("test run of every rule", () => {
  it("reports then/else for each rule and the problems that would stop it", async () => {
    const { checkAllTriggers } = await import("../src/map-triggers");
    const pit: MapToken = { id: "pit-1", name: "Pit", kind: "object", x: 3, y: 3, size: 1, hidden: true };
    const off: MapTrigger = { id: "o", name: "Off map", when: { type: "dm-button", label: "Go" }, then: [{ type: "spawn", tokens: [{ name: "Goblin", x: 40, y: 2 }] }], enabled: false };
    const gone: MapTrigger = { id: "s", name: "Old stage", when: { type: "round", n: 2 }, then: [{ type: "go-to-stage", stageId: "nope" }] };
    const deadline: MapTrigger = { ...trap, elseRound: 3, once: true };
    const rules = checkAllTriggers(map({ tokens: [...map().tokens, pit], triggers: [deadline, off, gone] }));
    expect(rules.map((r) => [r.name, r.thenFires, r.elseFires])).toEqual([
      ["Pit trap", true, true],
      ["Off map", false, false],
      ["Old stage", true, false],
    ]);
    expect(rules[0].problems).toEqual([]);
    expect(rules[1].problems).toEqual(["Then: a spawn square is off the map", "It is switched off"]);
    expect(rules[2].problems).toEqual(["Then: that stage was deleted"]);
  });
});
