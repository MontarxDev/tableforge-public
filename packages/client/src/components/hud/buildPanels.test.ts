import { describe, expect, it } from "vitest";
import { buildTokenClick, panelCount, paletteNpcs, panelsFor, placeStartTool, resolvePanel } from "./buildPanels";

describe("Build setup panels", () => {
  it("shows one panel at a time and only the ones that fit the mode", () => {
    expect(panelsFor("map", true)).toEqual(["look", "rooms", "stages", "rules", "encounters", "timers", "handouts"]);
    expect(panelsFor("place", true)).toEqual(["stages", "rules", "encounters", "timers", "handouts"]);
    expect(panelsFor("map", false)).toEqual(["look", "handouts"]);
    expect(panelsFor("library", true)).toEqual([]);
  });
  it("falls back when the chosen panel is not in this mode, and stays collapsed when asked", () => {
    expect(resolvePanel("look", "place", true)).toBe("stages");
    expect(resolvePanel("rules", "map", true)).toBe("rules");
    expect(resolvePanel(null, "map", true)).toBeNull();
    expect(resolvePanel("rules", "library", true)).toBeNull();
  });
  it("counts rules, stages, tables and clocks for the tab badges", () => {
    const m: any = { stages: [{}, {}], triggers: [{}], encounterTables: [], timers: undefined };
    expect(panelCount("stages", m)).toBe(2);
    expect(panelCount("rules", m)).toBe(1);
    expect(panelCount("encounters", m)).toBeNull();
    expect(panelCount("timers", m)).toBeNull();
    expect(panelCount("look", m)).toBeNull();
  });
});

describe("Place palette NPCs", () => {
  it("includes hidden journal NPCs, flags them, and lists visible ones first", () => {
    const out = paletteNpcs([
      { id: "a", kind: "npc", title: "Secret cultist", hidden: true },
      { id: "b", kind: "item", title: "Key" },
      { id: "c", kind: "npc", title: "Innkeeper" },
    ]);
    expect(out.map((n) => n.title)).toEqual(["Innkeeper", "Secret cultist"]);
    expect(out.map((n) => n.hiddenNpc)).toEqual([false, true]);
  });
});


describe("Place mode selection", () => {
  it("starts on select unless a piece tool is already chosen", () => {
    expect(placeStartTool("room")).toBe("move");
    expect(placeStartTool("paint")).toBe("move");
    expect(placeStartTool("token")).toBe("token");
    expect(placeStartTool("pin")).toBe("pin");
  });
  it("clicking an existing piece edits it instead of stacking a new one", () => {
    expect(buildTokenClick(true, true)).toBe("select");
    expect(buildTokenClick(true, false)).toBe("place");
    expect(buildTokenClick(false, true)).toBe("place");
  });
});
