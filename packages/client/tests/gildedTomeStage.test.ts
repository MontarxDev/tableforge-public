import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stageMatches } from "../src/components/table/useStageLayout";

const stageCss = readFileSync(new URL("../src/theme/stage.css", import.meta.url), "utf8");
const tablePage = readFileSync(new URL("../src/pages/TablePage.tsx", import.meta.url), "utf8");
const player = readFileSync(new URL("../src/components/phone/PlayerScreen.tsx", import.meta.url), "utf8");
const phoneCss = readFileSync(new URL("../src/components/phone/phone.css", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8");
const battleMap = readFileSync(new URL("../src/components/battlemap/BattleMap.tsx", import.meta.url), "utf8");
const growthCss = readFileSync(new URL("../src/components/growth/growth.css", import.meta.url), "utf8");
const hook = readFileSync(new URL("../src/components/table/useStageLayout.ts", import.meta.url), "utf8");
const railCss = readFileSync(new URL("../src/components/hud/party-rail.css", import.meta.url), "utf8");
const aimLayer = readFileSync(new URL("../src/components/battlemap/AimLayer.tsx", import.meta.url), "utf8");

describe("Gilded Tome stage layout", () => {
  it("turns on at 900px and stays off below that", () => {
    expect(stageMatches(899)).toBe(false);
    expect(stageMatches(900)).toBe(true);
    expect(stageMatches(1280)).toBe(true);
    expect(stageMatches(1440)).toBe(true);
    expect(hook).toMatch(/min-width:\s*900px/);
  });

  it("is imported first-party and used on the desktop table and player screen", () => {
    expect(main).toMatch(/import "\.\/theme\/stage\.css"/);
    expect(tablePage).toContain("useStageLayout");
    expect(tablePage).toContain("useStageLayout(view !== \"table\")");
    expect(tablePage).toContain('data-layout={stage ? "stage" : "column"}');
    expect(tablePage).toContain("table-stage");
    expect(tablePage).toContain("stage={stage}");
    expect(player).toContain("ps-stage");
    expect(player).toContain("stageBattle");
  });

  it("drops the 1180px cap on the stage shell and lets the map fill the screen", () => {
    expect(stageCss).toMatch(/\.layout\.table-stage[\s\S]*max-width:\s*none/);
    expect(stageCss).toMatch(/\.stage-map[\s\S]*position:\s*fixed[\s\S]*inset:\s*0/);
    expect(stageCss).toMatch(/--tf-log-w,\s*360px/);
    expect(stageCss).toMatch(/--tf-rail-w,\s*96px/);
    expect(stageCss).toMatch(/\.ps-root\.ps-stage[\s\S]*max-width:\s*none/);
    expect(phoneCss).toMatch(/max-width:\s*640px/);
  });

  it("turns the offline banner into a compact status seal, including the phone view", () => {
    expect(tablePage).toMatch(/tf-status-seal llm-offline-banner/);
    expect(tablePage).toMatch(/tf-status-seal llm-offline-banner ps-error/);
    expect(stageCss).toMatch(/\.tf-status-seal\s*\{/);
  });

  it("keeps the map open on the stage instead of the collapsed default", () => {
    expect(tablePage).toContain("const mapShown = stage || mapOpen");
    expect(tablePage).toContain("{mapShown && (");
    expect(tablePage).toContain("{!stage &&");
  });

  it("renders the battle map at device pixel ratio up to 3", () => {
    expect(battleMap).toMatch(/Math\.min\(window\.devicePixelRatio \|\| 1, 3\)/);
  });

  it("hoists the stage map out of the filtered drawer so position:fixed fills the viewport", () => {
    const mapIdx = tablePage.indexOf('data-testid="stage-map"');
    const mainIdx = tablePage.indexOf('id="stage-drawer"');
    expect(mapIdx).toBeGreaterThan(0);
    expect(mainIdx).toBeGreaterThan(mapIdx);
    // The hoisted shell is a direct child of the table shell, not the chat column.
    const afterMap = tablePage.slice(mapIdx, mainIdx);
    expect(afterMap).not.toMatch(/table-chat-col/);
    expect(stageCss).toMatch(/containing block/);
    expect(stageCss).toMatch(/stage-drawer/);
    expect(tablePage).toContain("stage-drawer-toggle");
  });

  it("keeps the desktop hotbar to a single unwrapped row with End Turn as a seal", () => {
    expect(aimLayer).toContain("bm-dock-slots");
    expect(stageCss).toMatch(/\.ps-root\.ps-stage \.bm-dock-slots[\s\S]*flex-wrap:\s*nowrap/);
    expect(stageCss).toMatch(/\.table-stage \.bm-endturn[\s\S]*border-radius:\s*50%/);
    expect(stageCss).toMatch(/bm-dock-port/);
  });

  it("keeps the player log at the drawer width so it cannot cover the map", () => {
    const blocks = stageCss.match(/\.ps-root\.ps-stage \.ps-stage-log\s*\{[^}]+\}/g) ?? [];
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      expect(block).not.toMatch(/width:\s*100%/);
      expect(block).not.toMatch(/width:\s*100vw/);
    }
    expect(stageCss).toMatch(/overrides the 360px rule/);
  });

  it("shows the party rail on both DM and player stage at 900px", () => {
    expect(railCss).toMatch(/min-width:\s*900px/);
    expect(railCss).toMatch(/\.ps-root\.ps-stage \.party-rail/);
    expect(railCss).toMatch(/\.table-stage \.party-rail/);
  });

  it("hides the phone tab bar and duplicate combat strip on the player stage", () => {
    expect(stageCss).toMatch(/\.ps-root\.ps-stage \.story-combat-strip/);
    expect(stageCss).toMatch(/\.ps-root\.ps-stage \.ps-nav[\s\S]*display:\s*none/);
  });

  it("restyles the turn banner and Level Up pill as dark gilt panels, not yellow pills", () => {
    expect(stageCss).toMatch(/\.ps-root\.ps-stage \.bm-turn\.mine[\s\S]*#1a1610/);
    expect(stageCss).not.toMatch(/\.ps-root\.ps-stage \.bm-turn\.mine[^{]*\{[^}]*#ffd56b/);
    expect(growthCss).toMatch(/\.lu-banner[\s\S]*#1a1610/);
    expect(growthCss).not.toMatch(/#f3d48d/);
    expect(growthCss).not.toMatch(/#ffd56b/);
  });
});
