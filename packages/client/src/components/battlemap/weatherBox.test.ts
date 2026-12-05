import { describe, expect, it } from "vitest";
import { weatherBox } from "./weatherBox";

describe("weather overlay box", () => {
  it("covers exactly the map grid, not the stage margins", () => {
    // 32×22 map at 24px per square, centred with 100px / 40px margins.
    expect(weatherBox({ s: 24, ox: 100, oy: 40 }, 32, 22)).toEqual({ left: 100, top: 40, width: 768, height: 528 });
  });
  it("follows a zoomed / panned view (the stage clips what is off-screen)", () => {
    expect(weatherBox({ s: 48, ox: -200.4, oy: -10.6 }, 10, 5)).toEqual({ left: -200, top: -11, width: 480, height: 240 });
  });
});
