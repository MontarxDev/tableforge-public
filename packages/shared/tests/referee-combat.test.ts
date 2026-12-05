import { describe, it, expect } from "vitest";
import { refereeWorthy } from "../src/referee.js";

describe("refereeWorthy combat routing (B4)", () => {
  it("does not send plain weapon attacks to the referee", () => {
    for (const t of [
      "I attack the goblin",
      "Tomas swings his longsword at the nearest goblin.",
      "I swing my axe at the wolf!",
      "Rhea shoots the bandit",
      "I stab at the ogre",
    ]) {
      expect(refereeWorthy(t), t).toBe(false);
    }
  });
  it("still referees stunts that happen to say swing", () => {
    expect(refereeWorthy("I swing from the chandelier onto the ogre's back")).toBe(true);
    expect(refereeWorthy("I try to climb the rain barrel onto the roof")).toBe(true);
  });
});
