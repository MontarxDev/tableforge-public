import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { digitHotkeyIndex, isEditableHotkeyTarget } from "../src/components/ui/hotkeys";
import { DM_VIEWS, DM_VIEW_SHORTCUT, dmViewFromHotkey, isDmView } from "../src/components/hud/dmViews";
import { clampHp } from "../src/components/hud/DmEncounterView";

function key(partial: Partial<KeyboardEvent> & { key: string; code?: string }): KeyboardEvent {
  return {
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    target: { tagName: "DIV" } as EventTarget,
    code: partial.code ?? `Digit${partial.key}`,
    ...partial,
  } as KeyboardEvent;
}

describe("DM view hotkeys", () => {
  it("maps Alt+1–6 to the six views and documents the shortcut", () => {
    expect(DM_VIEWS.map((v) => v.id)).toEqual(["battle", "encounter", "prep", "story", "preview", "build"]);
    expect(dmViewFromHotkey(key({ key: "1", code: "Digit1", altKey: true }))).toBe("battle");
    expect(dmViewFromHotkey(key({ key: "2", code: "Digit2", altKey: true }))).toBe("encounter");
    expect(dmViewFromHotkey(key({ key: "3", code: "Digit3", altKey: true }))).toBe("prep");
    expect(dmViewFromHotkey(key({ key: "4", code: "Digit4", altKey: true }))).toBe("story");
    expect(dmViewFromHotkey(key({ key: "5", code: "Digit5", altKey: true }))).toBe("preview");
    expect(dmViewFromHotkey(key({ key: "6", code: "Digit6", altKey: true }))).toBe("build");
    expect(DM_VIEW_SHORTCUT).toMatch(/Alt\+1/);
    expect(isDmView("battle")).toBe(true);
    expect(isDmView("inventory")).toBe(false);
  });

  it("does not steal bare 1–5 from the hotbar, or keys typed in an input", () => {
    expect(dmViewFromHotkey(key({ key: "1", code: "Digit1" }))).toBeNull();
    expect(digitHotkeyIndex(key({ key: "1", code: "Digit1" }))).toBe(0);
    expect(digitHotkeyIndex(key({ key: "1", code: "Digit1", altKey: true }))).toBeNull();
    const input = { tagName: "INPUT" } as EventTarget;
    expect(isEditableHotkeyTarget(input)).toBe(true);
    expect(dmViewFromHotkey(key({ key: "1", code: "Digit1", altKey: true, target: input }))).toBeNull();
  });

  it("clamps encounter hit-point adjustments", () => {
    expect(clampHp(-3, 17)).toBe(0);
    expect(clampHp(13 + 5, 17)).toBe(17);
    expect(clampHp(13 - 5, 17)).toBe(8);
  });
});

describe("DM views are wired into the stage", () => {
  const tablePage = readFileSync(new URL("../src/pages/TablePage.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/components/hud/dm-views.css", import.meta.url), "utf8");
  const bar = readFileSync(new URL("../src/components/hud/DmViewBar.tsx", import.meta.url), "utf8");

  it("renders the Alt+1–5 tab bar on the DM stage and sets data-dm-view", () => {
    expect(tablePage).toContain("DmViewBar");
    expect(tablePage).toContain("data-dm-view");
    expect(tablePage).toContain("dmViewFromHotkey");
    expect(bar).toContain("Alt+");
    expect(bar).toContain("data-testid=\"dm-view-bar\"");
  });

  it("gives Battle a left tool tray and a right pane for chat", () => {
    expect(css).toMatch(/\[data-dm-view="battle"\] \.stage-rail[\s\S]*display:\s*none/);
    expect(css).toMatch(/\[data-dm-view="battle"\] \.stage-drawer \{[\s\S]*display:\s*flex/);
    expect(css).toMatch(/\[data-dm-view="battle"\][\s\S]*\.bm-toolbar[\s\S]*flex-direction:\s*column/);
  });

  it("ellipsis-truncates hotbar labels at 1280px instead of clipping them", () => {
    expect(css).toMatch(/max-width:\s*1439px/);
    expect(css).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("has Encounter, Prep, Story, Preview and Build pages", () => {
    expect(tablePage).toContain("DmEncounterView");
    expect(tablePage).toContain("DmPrepView");
    expect(tablePage).toContain("DmStoryView");
    expect(tablePage).toContain("DmPreviewStrip");
    expect(tablePage).toContain("DmBuildView");
    expect(tablePage).toMatch(/dmView === "build"[\s\S]*<DmBuildView/);
    expect(css).toMatch(/\[data-dm-view="preview"\]/);
    expect(css).toMatch(/\[data-dm-view="build"\]/);
  });

  it("keeps encounter portraits as compact tokens, and the dice tray at the bottom", () => {
    expect(css).toMatch(/\.dm-enc-row img[\s\S]*object-fit:\s*cover/);
    expect(css).toMatch(/top:\s*auto/);
  });

  it("restyles the Prep kit as a dark gilt panel and fills Prep with people and loot cards", () => {
    expect(tablePage).toContain("DmPrepPeople");
    expect(tablePage).toContain("DmPrepLoot");
    expect(css).toMatch(/\.dm-view-page \.dm-prep[\s\S]*--tf-surface-panel/);
    expect(css).toMatch(/\.dm-empty/);
    expect(css).toMatch(/\.dm-person-card/);
    expect(css).toMatch(/\.dm-loot-card/);
  });

  it("hides the floating Tools toggle and tightens the ViewSwitcher at 1280px", () => {
    expect(css).toMatch(/\[data-dm-view\] \.stage-drawer-toggle[\s\S]*display:\s*none/);
    expect(tablePage).toContain("dm-viewbar-tools");
    expect(css).toMatch(/\.view-switch-short/);
    expect(css).toMatch(/\.dm-viewbar \.view-switch-long[\s\S]*display:\s*none/);
    expect(css).toMatch(/@media \(max-width:\s*899px\)[\s\S]*\.dm-prep-grid[\s\S]*height:\s*auto/);
  });

  it("gives Build a map rail, place palette, library search, and Send to table", () => {
    const build = readFileSync(new URL("../src/components/hud/DmBuildView.tsx", import.meta.url), "utf8");
    expect(build).toContain("dm-build-view");
    expect(build).toContain("dm-build-palette");
    expect(build).toContain("dm-build-library");
    expect(build).toContain("dm-build-search");
    expect(build).toContain("/duplicate");
    expect(build).toContain("/activate");
    expect(build).toMatch(/buildTool/);
    expect(css).toMatch(/\.dm-build-rail/);
    expect(css).toMatch(/\.dm-build-palette/);
    const openMapFn = build.slice(build.indexOf("const openMap"), build.indexOf("const biomeFor"));
    expect(openMapFn).not.toContain('setMode("map")');
    expect(build).toContain("Open in Map");
    expect(build).toContain("dm-build-stages");
    expect(tablePage).toContain("DmStageBar");
    expect(build).toContain("MapThumb");
    expect(build).toContain("BUILD_LIGHTING");
    expect(build).toContain("background");
    expect(css).toMatch(/\.dm-build-thumb/);
    expect(css).toMatch(/@media \(max-width:\s*1439px\)[\s\S]*with-palette[\s\S]*15\.5rem/);
    expect(css).toMatch(/@media \(max-width:\s*1439px\)[\s\S]*\.dm-build-library[\s\S]*15\.5rem/);
    expect(build).toContain("DmTriggerEditor");
    const triggers = readFileSync(new URL("../src/components/hud/DmTriggerEditor.tsx", import.meta.url), "utf8");
    expect(triggers).toContain("dm-build-triggers");
    expect(triggers).toContain("/triggers/test");
    expect(tablePage).toContain("DmTriggerBar");
    expect(build).toContain("DmBuildHandouts");
    expect(build).toContain("DmEncounterTables");
    expect(build).toContain("dm-build-rooms");
    expect(build).toContain("ROOM_TEMPLATE_INFO");
    const battleMap = readFileSync(new URL("../src/components/battlemap/BattleMap.tsx", import.meta.url), "utf8");
    expect(battleMap).toContain("/stamps");
    expect(battleMap).toContain("stampKind");
    expect(build).toContain("DmBuildTimers");
    expect(tablePage).toContain("MapTimerClock");
  });
});
