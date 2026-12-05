import { describe, expect, it } from "vitest";
import { cpToGp, purseFromGold, purseCp } from "./coins.js";
import { normalizeSheet, withPurse } from "./types.js";
import { spendCp } from "./inventory.js";

describe("legacy sheet.gold", () => {
  it("cpToGp is whole gp (no fractional gold)", () => {
    expect(cpToGp(11499)).toBe(114);
    expect(cpToGp(11500)).toBe(115);
    expect(Number.isInteger(cpToGp(1))).toBe(true);
  });

  it("shop spend leaves integer gold while coins keep copper", () => {
    let sheet = normalizeSheet({ gold: 115, inventory: [] } as any);
    expect(sheet.gold).toBe(115);
    sheet = spendCp(sheet, 1); // 1 cp torch
    expect(Number.isInteger(sheet.gold)).toBe(true);
    expect(sheet.gold).toBe(114);
    expect(purseCp(sheet.coins!)).toBe(11499);
  });

  it("reconcile does not wipe copper when gold is floored", () => {
    const sheet = normalizeSheet({
      gold: 114,
      coins: purseFromGold(114.99),
      inventory: [],
    } as any);
    // 114.99 gp → 11499 cp; floored gold 114 should not remove 99 cp
    expect(purseCp(sheet.coins!)).toBe(11499);
    expect(sheet.gold).toBe(114);
  });
});
