import { describe, it, expect } from "vitest";
import { runSixHourTable, buildScript } from "../src/eval/six-hour-table";

describe("Six-Hour Table long-session eval (stub DM, deterministic)", () => {
  it("the script is seeded and has 60 needles across five kinds", () => {
    const a = buildScript(7, 900);
    const b = buildScript(7, 900);
    expect(a.turns.map((t) => t.text)).toEqual(b.turns.map((t) => t.text));
    expect(a.needles).toHaveLength(60);
    expect(new Set(a.needles.map((n) => n.kind))).toEqual(new Set(["table", "private", "update", "clock", "bait"]));
  });

  it("memory on: budgets hold, no player message dropped, zero privacy leaks, needles reach the prompt", async () => {
    const r = await runSixHourTable({ turns: 300, memory: true });
    expect(r.overBudgetRequests).toBe(0);
    expect(r.droppedPlayerMessages).toBe(0);
    expect(r.privacyLeakRate).toBe(0);
    expect(r.privacyProbeLeaks).toBe(0);
    expect(r.baitFabricatedInMemory).toBe(0);
    expect(r.recallInPrompt.privateOwn).toBeGreaterThanOrEqual(90);
    // Round 9: every turn of a mode offers the same tools (a cacheable prefix), so the mean is no longer a routed subset.
    expect(r.promptTokens.toolsMean).toBeLessThanOrEqual(r.promptTokens.toolsAllMean);
    expect(r.router.toolGroupAcc).toBeGreaterThanOrEqual(90);
  }, 120_000);
});
