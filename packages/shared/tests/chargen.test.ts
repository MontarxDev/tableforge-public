import { describe, it, expect } from "vitest";
import { quickSheet } from "../src/chargen";

describe("quickSheet", () => {
  it("builds fighter-ish HP", () => {
    const s = quickSheet({ catalogId: "dnd.srd51.ccby.v1", classSlug: "fighter", hitDie: 10 });
    expect(s.maxHp).toBeGreaterThanOrEqual(10);
    expect(s.currentHp).toBe(s.maxHp);
  });
});
