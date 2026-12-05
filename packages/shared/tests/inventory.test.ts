import { describe, it, expect } from "vitest";
import { adjustGold, grantItem, takeItem, applySheetCondition, removeSheetCondition } from "../src/inventory";
import type { SheetJson } from "../src/types";

const base: SheetJson = {
  catalogId: "dnd.srd51.ccby.v1",
  classSlug: "fighter",
  level: 1,
  maxHp: 12,
  currentHp: 12,
  ac: 16,
  abilities: { str: 16 },
};

describe("inventory helpers", () => {
  it("grants stacks and takes items", () => {
    let s = grantItem(base, { slug: "torch", name: "Torch", qty: 2, category: "gear" });
    expect(s.inventory?.[0].qty).toBe(2);
    s = grantItem(s, { slug: "torch", name: "Torch", qty: 1 });
    expect(s.inventory?.[0].qty).toBe(3);
    s = takeItem(s, "torch", 3);
    expect(s.inventory?.length).toBe(0);
  });

  it("adjusts gold and conditions", () => {
    let s = adjustGold(base, 15);
    expect(s.gold).toBe(15);
    s = adjustGold(s, -20);
    expect(s.gold).toBe(0);
    s = applySheetCondition(s, "poisoned");
    expect(s.conditions).toContain("poisoned");
    s = removeSheetCondition(s, "poisoned");
    expect(s.conditions).not.toContain("poisoned");
  });
});
