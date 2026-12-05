import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stageCellSize } from "../src/components/battlemap/BattleMap";
import { layoutTier, paneCount, paneWidth, stageMatches } from "../src/components/table/useStageLayout";
import { applyTextSize, readTextSize, TEXT_SIZES } from "../src/textSize";

describe("desktop layout tiers", () => {
  it("keeps a phone column under 900 and side-by-side from 900", () => {
    expect(layoutTier(390)).toBe("phone");
    expect(layoutTier(599)).toBe("phone");
    expect(layoutTier(600)).toBe("large-phone");
    expect(layoutTier(899)).toBe("large-phone");
    expect(stageMatches(899)).toBe(false);
    expect(layoutTier(900)).toBe("side");
    expect(layoutTier(1279)).toBe("side");
    expect(layoutTier(1280)).toBe("desk");
    expect(layoutTier(1679)).toBe("desk");
    expect(layoutTier(1680)).toBe("wide");
    expect(layoutTier(2559)).toBe("wide");
    expect(layoutTier(2560)).toBe("ultra");
    expect(layoutTier(3440)).toBe("ultra");
  });

  it("widens the side pane and adds panes instead of empty margins", () => {
    expect(paneWidth(899)).toBe(0);
    expect(paneWidth(900)).toBe(320);
    expect(paneWidth(1280)).toBe(380);
    expect(paneWidth(1680)).toBe(420);
    expect(paneWidth(2560)).toBe(640);
    expect(paneWidth(3440)).toBe(640);
    expect(paneCount(800)).toBe(0);
    expect(paneCount(900)).toBe(1);
    expect(paneCount(1680)).toBe(2);
    expect(paneCount(3440)).toBe(3);
  });

  it("declares the pane widths in CSS", () => {
    const css = readFileSync(new URL("../src/theme/stage.css", import.meta.url), "utf8");
    expect(css).toMatch(/min-width:\s*900px/);
    expect(css).toMatch(/min-width:\s*1280px[\s\S]*--tf-log-w:\s*380px/);
    expect(css).toMatch(/min-width:\s*1680px[\s\S]*--tf-log-w:\s*420px/);
    expect(css).toMatch(/min-width:\s*2560px[\s\S]*--tf-log-w:\s*640px/);
    expect(css).toContain("--tf-dock-h");
    expect(css).toMatch(/ps-stage \.ps-head[\s\S]*height:\s*56px/);
    expect(css).toMatch(/bottom:\s*var\(--tf-dock-h/);
    expect(css).toMatch(/font-size:\s*calc\(18px \* var\(--tf-text/);
  });

  it("fills the stage map instead of a 56px cell cap", () => {
    const black = (W: number, H: number, bw: number, bh: number, s: number) =>
      Math.max(0, (W - bw * s) / 2, (H - bh * s) / 2);
    // 1920-class stage: contain would letterbox the sides; cover keeps each black edge within 24px.
    const desk = stageCellSize(1289, 728, 24, 16, "full");
    expect(black(1289, 728, 24, 16, desk)).toBeLessThanOrEqual(24.01);
    expect(desk * 24 * Math.min(desk * 16, 728)).toBeGreaterThan(1289 * 728 * 0.85);
    // 3440-class stage: the grid grows past the old 56px cap and covers the width.
    const ultra = stageCellSize(2517, 1029, 24, 16, "full");
    expect(ultra).toBeGreaterThan(56);
    expect(black(2517, 1029, 24, 16, ultra)).toBeLessThanOrEqual(24.01);
    expect(24 * ultra).toBeGreaterThan(2517 * 0.85);
    // A canvas the grid already fills is not cropped.
    const snug = stageCellSize(720, 480, 24, 16, "full");
    expect(snug).toBeCloseTo(Math.min(720 / 24, 480 / 16), 5);
    expect(stageCellSize(2000, 2000, 10, 10, "phone")).toBe(56);
    expect(stageCellSize(2000, 2000, 10, 10, "tv")).toBe(64);
  });
});

describe("text size setting", () => {
  it("offers 100, 115 and 130 percent and applies the scale", () => {
    expect(TEXT_SIZES).toEqual([100, 115, 130]);
    const store = new Map<string, string>();
    const html = { style: { setProperty: (k: string, v: string) => store.set(k, v) } };
    const prevDoc = globalThis.document;
    const prevStore = globalThis.localStorage;
    Object.assign(globalThis, {
      document: { documentElement: html },
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
    });
    try {
      applyTextSize(115);
      expect(store.get("--tf-text")).toBe("1.15");
      expect(store.get("tf-text-size")).toBe("115");
      expect(readTextSize()).toBe(115);
      applyTextSize(130);
      expect(readTextSize()).toBe(130);
      store.set("tf-text-size", "nope");
      expect(readTextSize()).toBe(100);
    } finally {
      Object.assign(globalThis, { document: prevDoc, localStorage: prevStore });
    }
  });

  it("is on the settings panel and applied at startup", () => {
    const panel = readFileSync(new URL("../src/components/table-rules/SessionZeroPanel.tsx", import.meta.url), "utf8");
    const main = readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8");
    expect(panel).toContain('data-testid="text-size"');
    expect(panel).toContain("115");
    expect(panel).toContain("130");
    expect(main).toContain("applyTextSize(readTextSize())");
  });
});
