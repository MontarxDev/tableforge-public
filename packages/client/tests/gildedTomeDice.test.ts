import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RollMomentCard, rollKindFromLabel } from "../src/components/combat/TacticalCards";

const cardsCss = readFileSync(new URL("../src/components/combat/tactical-cards.css", import.meta.url), "utf8");
const diceCss = readFileSync(new URL("../src/dice3d/dice3d.css", import.meta.url), "utf8");
const layer = readFileSync(new URL("../src/dice3d/Dice3DLayer.tsx", import.meta.url), "utf8");

describe("Gilded Tome dice moment", () => {
  it("lands the d20 with the one overshoot ease and staggers chips by 80ms", () => {
    expect(cardsCss).toMatch(/--tf-ease-dice/);
    expect(cardsCss).toMatch(/80ms/);
    expect(cardsCss).toMatch(/prefers-reduced-motion: reduce/);
    expect(diceCss).toMatch(/--tf-ease-dice/);
    expect(diceCss).toMatch(/d3-scrim/);
  });

  it("shows a DC plaque, modifier chips and a SUCCESS seal", () => {
    const html = renderToStaticMarkup(createElement(RollMomentCard, {
      label: "Athletics",
      d20s: [7, 15],
      mode: "advantage",
      parts: [{ label: "STR", value: 5 }],
      dc: 12,
      showDc: true,
    }));
    expect(html).toContain("Difficulty Class 12");
    expect(html).toContain("d20 15");
    expect(html).toContain("+5 STR");
    expect(html).toContain("Advantage dropped 7");
    expect(html).toContain("SUCCESS");
    expect(html).toContain("Ability Check");
    expect(rollKindFromLabel("Wisdom saving throw")).toBe("Saving Throw");
    expect(rollKindFromLabel("Longsword attack")).toBe("Attack Roll");
  });

  it("lets a tap or Escape skip the 3D dice moment", () => {
    expect(layer).toMatch(/data-testid="dice-scrim"/);
    expect(layer).toMatch(/e\.key === "Escape"/);
    expect(layer).toMatch(/onClick=\{dismiss\}/);
  });
});
