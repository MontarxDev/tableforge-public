import { describe, it, expect } from "vitest";
import { fitHeight, FIT_MIN } from "../src/components/table/useFitHeight";

describe("desktop table fits the window", () => {
  it("main row ends at the bottom of the viewport", () => {
    expect(fitHeight(800, 175)).toBe(613);
    expect(fitHeight(1080, 188)).toBe(880);
  });
  it("never collapses below the minimum on short windows", () => {
    expect(fitHeight(600, 200)).toBe(FIT_MIN);
  });
});
