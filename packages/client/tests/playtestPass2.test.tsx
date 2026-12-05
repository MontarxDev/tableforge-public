import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { LoginPage } from "../src/pages/LoginPage";

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

describe("theme contrast (axe pass 2026-11-14)", () => {
  const root = new URL("../../../data/themes/", import.meta.url);
  for (const id of readdirSync(root)) {
    const t = JSON.parse(readFileSync(new URL(`${id}/theme.json`, root), "utf8")).css_tokens as Record<string, string>;
    it(`${id}: text on accent, accent text and muted text reach WCAG AA`, () => {
      expect(contrast(t["--tf-on-accent"], t["--tf-accent"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t["--tf-accent-text"], t["--tf-panel"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t["--tf-muted"], t["--tf-panel"])).toBeGreaterThanOrEqual(4.5);
    });
  }
  it("parchment muted text stays readable on a selected adventure card", () => {
    const t = JSON.parse(readFileSync(new URL("parchment-candles/theme.json", root), "utf8")).css_tokens;
    expect(contrast(t["--tf-muted"], "#42382c")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("sign-in copy", () => {
  it("pairs Sign in with the header's Sign out and marks the active tab", () => {
    const html = renderToStaticMarkup(<LoginPage onAuthed={() => {}} />);
    expect(html).toContain(">Sign in<");
    expect(html).not.toContain(">Login<");
    expect(html).toMatch(/aria-pressed="true"/);
  });
});

describe("create page when the local model is down", () => {
  const src = readFileSync(new URL("../src/pages/CampaignCreatePage.tsx", import.meta.url), "utf8");
  it("says so next to Who runs the game, before the table is made", () => {
    expect(src).toMatch(/setLlmDown\(h\.llm\?\.ok === false\)/);
    expect(src).toMatch(/data-testid="create-llm-offline"/);
  });
});

import { coachFor } from "../src/components/tutorial/TutorialCard";
describe("tutorial fight tip", () => {
  const view = (caster: boolean) =>
    coachFor({ state: { step: "fight", fight: { awaiting: "attack", attacks: 0 } }, steps: [{ id: "fight", title: "Fight!", goal: "", coach: [] }] } as any, { caster });
  it("points casters at their damage spells so a wizard's fight doesn't drag", () => {
    expect(view(true)?.text).toMatch(/Fire Bolt or Magic Missile/);
    expect(view(false)?.text).toBe("Your turn: tap Attack beside your weapon.");
  });
});

describe("level-up hit points", () => {
  const src = readFileSync(new URL("../src/components/growth/LevelUpWizard.tsx", import.meta.url), "utf8");
  it("starts on Take the average so Next is never disabled on the HP step; rolling stays available", () => {
    expect(src).toMatch(/useState<"average" \| "roll" \| null>\("average"\)/);
    expect(src).not.toMatch(/setHpMethod\(null\)/);
    expect(src).toMatch(/if \(v\.pendingRoll\) setHpMethod\("roll"\)/);
    expect(src).toMatch(/Roll 1d\$\{plan\.hitDie\}/);
  });
});
