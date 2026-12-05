import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { isMapUnrevealedForViewer, MAP_UNREVEALED_MESSAGE } from "../src/components/battlemap/mapEmpty";
import { GetStartedCard, shouldShowGetStarted } from "../src/components/table/GetStartedCard";
import type { BattleMap } from "@tableforge/shared";

const emptyFog = (cols: number, rows: number, fill = "0") => Array.from({ length: rows }, () => fill.repeat(cols));

function map(partial: Partial<BattleMap> & { tokens?: BattleMap["tokens"] }): BattleMap {
  return {
    id: "m1",
    campaignId: "c1",
    name: "The Bent Nail",
    cols: 8,
    rows: 6,
    tiles: Array.from({ length: 6 }, () => ".".repeat(8)),
    tokens: partial.tokens ?? [],
    templates: [],
    fog: partial.fog ?? { enabled: true, mode: "los", revealed: emptyFog(8, 6) },
    version: 1,
    updatedAt: "",
    ...partial,
  } as BattleMap;
}

describe("map unrevealed (TF-004)", () => {
  it("is unrevealed when the viewer has no token and no visible cells", () => {
    expect(isMapUnrevealedForViewer(map({}), "u1")).toBe(true);
    expect(MAP_UNREVEALED_MESSAGE).toMatch(/Nothing revealed yet/);
  });
  it("is not unrevealed when the hero's token is on the map", () => {
    const m = map({
      tokens: [{ id: "t", name: "Mira", kind: "pc", x: 2, y: 2, size: 1, ownerUserId: "u1", characterId: "ch1" } as any],
    });
    expect(isMapUnrevealedForViewer(m, "u1")).toBe(false);
  });
  it("is not unrevealed when cells are already visible", () => {
    const revealed = emptyFog(8, 6);
    revealed[2] = "00010000";
    const m = map({ fog: { enabled: true, mode: "los", revealed, visible: revealed } });
    expect(isMapUnrevealedForViewer(m, "u1")).toBe(false);
  });
});

describe("Get started card (TF-002)", () => {
  it("shows while the DM has no hero or no guests, and hides when dismissed", () => {
    expect(shouldShowGetStarted({ needsCharacter: true, hasGuests: false, dismissed: false })).toBe(true);
    expect(shouldShowGetStarted({ needsCharacter: false, hasGuests: true, dismissed: false })).toBe(false);
    expect(shouldShowGetStarted({ needsCharacter: true, hasGuests: false, dismissed: true })).toBe(false);
  });
  it("lists share-code and create-hero steps", () => {
    const html = renderToStaticMarkup(
      <GetStartedCard joinCode="M5NWWQ" needsCharacter hasGuests={false} onDismiss={() => {}} onCreateHero={() => {}} />,
    );
    expect(html).toContain("Get started");
    expect(html).toContain("M5NWWQ");
    expect(html).toContain("Create your character");
  });
});

describe("join code typography (TF-007)", () => {
  it("uses a shrinking monospace face and does not ellipsize the code", () => {
    const css = readFileSync(new URL("../src/components/table/table.css", import.meta.url), "utf8");
    const fit = readFileSync(new URL("../src/components/table/table-fit.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.join-code\s*\{[^}]*ui-monospace/);
    expect(css).toMatch(/letter-spacing:\s*0\.1em/);
    expect(fit).toMatch(/\.join-card \.join-code[^}]*text-overflow:\s*clip/);
    expect(fit).not.toMatch(/\.join-card \.join-code[^}]*text-overflow:\s*ellipsis/);
  });
});

describe("story log min-height (TF-005)", () => {
  it("gives the full-view story log at least 40vh, including when a map is up", () => {
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
    const fit = readFileSync(new URL("../src/components/table/table-fit.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.table-chat-col \.chat-log\s*\{[^}]*min-height:\s*40vh/);
    expect(fit).toMatch(/has-map > \.chat-panel[^}]*min-height:\s*40vh/);
  });
});
