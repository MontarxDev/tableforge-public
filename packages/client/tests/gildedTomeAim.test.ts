import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const overlay = readFileSync(new URL("../src/components/battlemap/AimLayer.tsx", import.meta.url), "utf8");
const mapCss = readFileSync(new URL("../src/components/battlemap/battlemap.css", import.meta.url), "utf8");
const help = readFileSync(new URL("../src/components/rules/RuleHelp.tsx", import.meta.url), "utf8");
const tipCss = readFileSync(new URL("../src/components/rules/rules.css", import.meta.url), "utf8");

describe("Gilded Tome aim preview and tooltips", () => {
  it("labels range rings in feet and paints them gilt", () => {
    expect(overlay).toContain("{ft} ft");
    expect(overlay).toContain('className="bm-aim-ft"');
    expect(mapCss).toMatch(/\.bm-aim-ring[\s\S]*--tf-c-gold/);
    expect(mapCss).toMatch(/\.bm-aim-cell[\s\S]*12%/);
  });

  it("gives the chance badge a gilt plaque treatment", () => {
    expect(mapCss).toMatch(/\.bm-aim-chip[\s\S]*--tf-c-gold/);
    expect(overlay).toMatch(/foreignObject[^>]*width=\{360\}/);
  });

  it("opens keyword tips after a 150ms hover, instantly on focus, at 360px", () => {
    expect(help).toMatch(/setTimeout\(openTip, 150\)/);
    expect(help).toContain("onFocus={() => {");
    expect(help).toContain("const width = 360;");
    expect(tipCss).toMatch(/\.rule-tip[\s\S]*width:\s*min\(360px/);
    expect(tipCss).toMatch(/--tf-font-display/);
  });
});
