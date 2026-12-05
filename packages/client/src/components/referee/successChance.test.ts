import { describe, expect, it } from "vitest";
import { successChance } from "./useRulings";

describe("successChance", () => {
  it("is (21 - (DC - bonus)) / 20, clamped", () => {
    expect(successChance(15, 5)).toBeCloseTo(0.55);
    expect(successChance(5, 10)).toBe(1);
    expect(successChance(30, 0)).toBe(0);
  });
  it("advantage and disadvantage", () => {
    expect(successChance(11, 0, "advantage")).toBeCloseTo(0.75);
    expect(successChance(11, 0, "disadvantage")).toBeCloseTo(0.25);
  });
});
