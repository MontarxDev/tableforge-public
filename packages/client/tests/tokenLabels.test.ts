import { describe, it, expect } from "vitest";
import { fitText, layoutLabels, type LabelItem } from "../src/components/battlemap/labels";

// 6 px per character: deterministic stand-in for canvas measureText.
const measure = (s: string) => s.length * 6;
const overlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const tok = (id: string, col: number, row: number, text: string, extra: Partial<LabelItem> = {}): LabelItem => ({
  id,
  text,
  cx: (col + 0.5) * 40,
  below: (row + 0.93) * 40 + 3,
  above: (row + 0.07) * 40 - 4,
  tokenW: 40,
  priority: 0,
  ...extra,
});

describe("token name plates", () => {
  it("truncates with an ellipsis to about the token's width", () => {
    expect(fitText("Aria", 40, measure)).toBe("Aria");
    const t = fitText("Reeve Dunstan Collins", 40, measure);
    expect(t.endsWith("…")).toBe(true);
    expect(measure(t)).toBeLessThanOrEqual(40);
    expect(fitText("Reeve Dunstan", 40, measure)).toBe("Reeve…");
  });

  it("never overlaps: a 2×2 cluster of neighbours gets plates below / above or none, never stacked", () => {
    const items = [tok("a", 4, 11, "Marta Hobb"), tok("b", 5, 11, "Reeve Dunstan Collins"), tok("c", 4, 12, "Bram"), tok("d", 5, 12, "Aria", { priority: 4 })];
    const out = layoutLabels(items, { measure, h: 14 });
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) expect(overlap(out[i], out[j])).toBe(false);
    // Your own token's plate always makes it.
    expect(out.find((p) => p.id === "d")?.text).toBe("Aria");
    for (const p of out) expect(p.w).toBeLessThanOrEqual(48 + 1);
  });

  it("the selected token (tap) shows its full name on top, even in a crowd", () => {
    const items = [tok("a", 4, 11, "Marta Hobb", { priority: 4 }), tok("b", 5, 11, "Reeve Dunstan Collins", { full: true })];
    const out = layoutLabels(items, { measure, h: 14 });
    const sel = out.find((p) => p.id === "b")!;
    expect(sel.text).toBe("Reeve Dunstan Collins");
    expect(out[out.length - 1].id).toBe("b"); // drawn last
    for (const p of out) if (p.id !== "b") expect(overlap(p, sel)).toBe(false);
  });

  it("a crowded plate only moves above its token when that doesn't cover another creature", () => {
    const disc = (id: string, col: number, row: number) => ({ id, x: (col + 0.07) * 40, y: (row + 0.07) * 40, w: 34.4, h: 34.4 });
    const items = [tok("sel", 4, 12, "Reeve Dunstan Collins", { full: true }), tok("me", 5, 12, "Aria", { priority: 4 })];
    // Someone stands right above Aria: her plate is skipped rather than drawn over them.
    const crowded = layoutLabels(items, { measure, h: 14, discs: [disc("sel", 4, 12), disc("me", 5, 12), disc("marta", 5, 11)] });
    expect(crowded.map((p) => p.id)).toEqual(["sel"]);
    // Nobody above: it moves up.
    const open = layoutLabels(items, { measure, h: 14, discs: [disc("sel", 4, 12), disc("me", 5, 12)] });
    expect(open.find((p) => p.id === "me")!.y).toBeLessThan(12 * 40);
  });
});

import { fitLabel, shortForms } from "../src/components/battlemap/labels";
describe("phase 4.1 token label short forms", () => {
  const m = (s: string) => s.length * 6;
  it("keeps the distinguishing number before truncating", () => {
    expect(shortForms("Goblin lookout 2")).toEqual(["Goblin 2", "Gobl 2"]);
    expect(fitLabel("Goblin lookout 2", 50, m)).toBe("Goblin 2");
    expect(fitLabel("Goblin lookout 2", 37, m)).toBe("Gobl 2");
    expect(fitLabel("Mira", 50, m)).toBe("Mira");
  });
});
