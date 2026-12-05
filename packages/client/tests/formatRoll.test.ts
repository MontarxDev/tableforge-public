import { describe, it, expect } from "vitest";
import { formatRoll } from "../src/components/DiceOverlay";

describe("formatRoll", () => {
  it("formats tool trace", () => {
    expect(formatRoll({ expr: "1d20+5", rolls: [15], total: 20 })).toBe("1d20+5 → [15] = 20");
  });
});
