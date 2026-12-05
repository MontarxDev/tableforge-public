import { describe, it, expect } from "vitest";
import { executeTool, TOOL_DEFINITIONS } from "../src/ai/tools";

const ctx: any = { campaignId: "c1", sessionId: null, userId: "u", catalogId: "dnd.srd51.ccby.v1" };

describe("table_rule tool (AI DM structured outputs)", () => {
  it("is offered to the DM", () => {
    expect(TOOL_DEFINITIONS.some((t: any) => t.function.name === "table_rule")).toBe(true);
  });
  it("surprise per creature, shove, jump, carry, high ground off by default", async () => {
    const s: any = await executeTool("table_rule", { op: "surprise", observers: [{ id: "a", name: "Durek", passivePerception: 12 }, { id: "b", name: "Maren", passivePerception: 14 }], stealthTotals: [13] }, ctx);
    expect(s.data.surprise.map((x: any) => x.surprised)).toEqual([true, false]);
    const sh: any = await executeTool("table_rule", { op: "shove", attackerTotal: 15, targetTotal: 10, choice: "prone" }, ctx);
    expect(sh.data.effect).toBe("prone");
    const j: any = await executeTool("table_rule", { op: "jump", str: 20 }, ctx);
    expect(j.data.longFt).toBe(20);
    const c: any = await executeTool("table_rule", { op: "carry", str: 10, weightLb: 160 }, ctx);
    expect(c.data.over).toBe(true);
    const hg: any = await executeTool("table_rule", { op: "high_ground", attackerElevFt: 20, targetElevFt: 0 }, ctx);
    expect(hg.data.attackMod).toBe(0);
    const lr: any = await executeTool("table_rule", { op: "long_rest_check", lastLongRestHoursAgo: 10 }, ctx);
    expect(lr.data).toEqual({ ok: false, waitHours: 14 });
  });
});
