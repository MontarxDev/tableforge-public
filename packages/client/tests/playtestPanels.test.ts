import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

/** WCAG contrast of #fff8e7 on a scrim composited over pure white (the worst scene). */
function contrastOnWhite(rgb: [number, number, number], alpha: number) {
  const bg = rgb.map((c) => alpha * c + (1 - alpha) * 255);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const L = (c: number[]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const a = L([255, 248, 231]);
  const b = L(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe("player panels before the first story action", () => {
  it("keeps the map outside the tab body and gives every tab a scrollport", () => {
    const screen = read("../src/components/phone/PlayerScreen.tsx");
    const mainAt = screen.indexOf("<main");
    const mapAt = screen.indexOf("{stageBattle && props.map");
    expect(mapAt).toBeGreaterThan(0);
    expect(mapAt).toBeLessThan(mainAt);
    expect(screen).toMatch(/tab === "story" && !stageBattle && props\.scene/);
    expect(screen).not.toMatch(/\(tab === "map" \|\| stageBattle\) && props\.map/);
    expect(screen).toMatch(/Icon name="sheet"/);
    expect(screen).toMatch(/ps-stage-tabs/);
    const css = read("../src/components/phone/phone.css");
    expect(css).toMatch(/\.ps-root \{ height: 100dvh; max-height: 100dvh; overflow: hidden; box-sizing: border-box; \}/);
    expect(css).toMatch(/\.ps-body \{ flex: 1; min-height: 0; overflow: auto/);
    expect(css).toMatch(/grid-template-columns: minmax\(0, 1fr\) minmax\(14rem, 0\.7fr\) minmax\(18rem, 0\.9fr\)/);
    const stage = read("../src/theme/stage.css");
    expect(stage).toMatch(/\.ps-root\.ps-stage\.ps-pane-open \.ps-stage-log \{ visibility: hidden/);
    expect(stage).toMatch(/\.ps-root\.ps-stage \.ps-body\.tab-sheet \{[^}]*left: var\(--tf-rail-w/);
    expect(stage).toMatch(/\.ps-root\.ps-stage \.ps-skills \{ grid-column: 3; grid-row: 1 \/ span 2/);
    expect(css).toMatch(/\.ps-skills li button \{ font-size: 18px/);
    expect(css).toMatch(/\.ps-skill-ab \{ font-size: 16px;[^}]*color: #f4e6c8/);
    expect(css).toMatch(/\.ps-rest button\.secondary,\n\.ps-atk button:not\(\.secondary\) \{[^}]*background: #ffe14a;[^}]*color: #1a1206/);
    expect(stage).toMatch(/\.ps-root\.ps-stage \.ps-nav[\s\S]*display:\s*none/);
  });

  it("puts story text on a scrim that clears 4.5:1 against a white scene", () => {
    const css = read("../src/components/phone/phone.css") + read("../src/theme/stage.css") + read("../src/components/cinematic/cinematic.css");
    expect(css).toMatch(/rgba\(18, 12, 8, 0\.78\)/);
    expect(contrastOnWhite([18, 12, 8], 0.78)).toBeGreaterThan(4.5);
  });
});
