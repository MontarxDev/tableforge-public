import { describe, expect, it } from "vitest";
import {
  SIM_MAX_PCS,
  overPcCap,
  simultaneousForViewer,
  type CombatIntent,
  type SimultaneousState,
} from "./simultaneous.js";

function intent(partial: Partial<CombatIntent> & Pick<CombatIntent, "id" | "combatantId" | "name">): CombatIntent {
  return {
    isPc: true,
    kind: "attack",
    label: "Attack",
    path: [{ x: 1, y: 1 }, { x: 3, y: 3 }],
    stealth: false,
    locked: false,
    color: "#f00",
    updatedAt: "2026-01-01T00:00:00Z",
    ...partial,
  };
}

const base: SimultaneousState = {
  combatId: "c1",
  campaignId: "camp",
  sessionId: "s1",
  phase: "planning",
  timerSec: 20,
  timerMax: 25,
  intents: [],
  reactions: [],
  beats: [],
  playback: { speed: 1, beatIndex: 0, skippable: true },
  round: 1,
  extended: false,
  updatedAt: "2026-01-01T00:00:00Z",
};

describe("simultaneous planning privacy", () => {
  it("caps at 10 PCs", () => {
    expect(SIM_MAX_PCS).toBe(10);
    expect(overPcCap(Array.from({ length: 11 }, () => ({ isPc: true })))).toBe(true);
    expect(overPcCap(Array.from({ length: 10 }, () => ({ isPc: true })))).toBe(false);
  });

  it("hides stealthed intent from other players (vague blur)", () => {
    const state: SimultaneousState = {
      ...base,
      intents: [
        intent({ id: "i1", combatantId: "pc-a", name: "Ava", label: "Hide behind crate", stealth: true, kind: "hide", userId: "u-a" }),
        intent({ id: "i2", combatantId: "pc-b", name: "Bram", label: "Move north", path: [{ x: 0, y: 0 }, { x: 0, y: 4 }] }),
      ],
    };
    const forB = simultaneousForViewer(state, { userId: "u-b", isDm: false, combatantIds: ["pc-b"] });
    const stealthed = forB.intents.find((i) => i.id === "i1");
    expect(stealthed?.label).toMatch(/someone is acting/i);
    expect(stealthed?.path.length).toBeLessThanOrEqual(1);
    expect(stealthed?.name).toBe("?");
    const move = forB.intents.find((i) => i.id === "i2");
    expect(move?.label).toBe("Move north");

    const forA = simultaneousForViewer(state, { userId: "u-a", isDm: false, combatantIds: ["pc-a"] });
    expect(forA.intents.find((i) => i.id === "i1")?.label).toBe("Hide behind crate");

    const forDm = simultaneousForViewer(state, { userId: "dm", isDm: true, combatantIds: [] });
    expect(forDm.intents.find((i) => i.id === "i1")?.label).toBe("Hide behind crate");
  });
});
