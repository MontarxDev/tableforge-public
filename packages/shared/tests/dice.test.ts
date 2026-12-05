import { describe, it, expect } from "vitest";
import { parseDiceExpr, rollDice, diceAverage, extractDiceExpr, formatAverage } from "../src/dice";

describe("parseDiceExpr", () => {
  it("parses NdM+K", () => {
    expect(parseDiceExpr("2d6+3")).toEqual({ count: 2, sides: 6, modifier: 3 });
  });
  it("rejects empty", () => {
    expect(() => parseDiceExpr("")).toThrow(/invalid dice/i);
  });
});

describe("rollDice", () => {
  it("sums with deterministic rng", () => {
    const rng = (() => {
      const seq = [0.0, 0.99];
      let i = 0;
      return () => seq[i++];
    })();
    const r = rollDice("2d6+1", rng);
    expect(r.rolls).toEqual([1, 6]);
    expect(r.total).toBe(8);
  });
});

describe("diceAverage", () => {
  it("returns the mean of NdS±M, or null when the text isn't dice", () => {
    expect(diceAverage("8d6")).toBe(28);
    expect(diceAverage("3d6")).toBe(10.5);
    expect(diceAverage("1d8+3")).toBe(7.5);
    expect(diceAverage("2d10-1")).toBe(10);
    expect(diceAverage("8d6 Fire")).toBeNull();
    expect(diceAverage("")).toBeNull();
    expect(formatAverage(28)).toBe("28");
    expect(formatAverage(10.5)).toBe("10.5");
    expect(extractDiceExpr("8d6 Fire")).toEqual({ expr: "8d6", rest: "Fire" });
    expect(extractDiceExpr("1d8 + 3 slashing")).toEqual({ expr: "1d8+3", rest: "slashing" });
  });
});
