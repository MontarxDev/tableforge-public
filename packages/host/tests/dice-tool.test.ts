import { describe, it, expect } from "vitest";
import { executeTool } from "../src/ai/tools";

describe("executeTool roll_dice", () => {
  it("rolls in code not by model", async () => {
    const result = await executeTool(
      "roll_dice",
      { expr: "1d20+5" },
      { rng: () => 0.99, characterId: null, userId: "u1", campaignId: "c1", sessionId: "s1" },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.total).toBe(25);
      expect(result.data.rolls).toEqual([20]);
    }
  });
  it("rejects unknown tool", async () => {
    const result = await executeTool("invent_gold" as any, {}, {
      rng: Math.random, characterId: null, userId: "u1", campaignId: "c1", sessionId: "s1",
    });
    expect(result.ok).toBe(false);
  });
});
