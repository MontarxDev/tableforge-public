import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { CombatLog } from "./CombatLog";

const events = [
  {
    id: "e1",
    kind: "roll",
    payload: {
      characterName: "Aelar",
      kind: "weapon_attack",
      label: "Longsword",
      text: "Aelar hits the Ogre with Longsword: 18",
      dice: [16],
      total: 18,
      outcome: "success",
      attack: { hit: true, crit: false },
      math: { parts: [{ label: "STR", value: 2 }], modeReasons: [] },
      dm: { dc: 13 },
    },
  },
  {
    id: "e2",
    kind: "roll",
    payload: { characterName: "Aelar", kind: "save", label: "DEX save", text: "Aelar DEX save: 9 vs DC 14", dice: [7], total: 9, dc: 14, outcome: "failure" },
  },
];

describe("CombatLog", () => {
  it("renders a persistent log with filters and hides DM notes from players", () => {
    const html = renderToStaticMarkup(createElement(CombatLog, { events, isDm: false }));
    expect(html).toContain("data-testid=\"combat-log\"");
    expect(html).toContain("Longsword");
    expect(html).toContain("DEX save");
    expect(html).toContain("clog-filter-attack");
    expect(html).not.toContain("combat-log-dm");
    expect(html).not.toContain("DC 13");
    expect(html).not.toContain("clog-dm-note");
  });

  it("marks the DM view, expands a breakdown, and shows the hidden AC to the DM", () => {
    const html = renderToStaticMarkup(createElement(CombatLog, { events, isDm: true, initiallyOpen: ["e1"] }));
    expect(html).toContain("combat-log-dm");
    expect(html).toContain("clog-detail");
    expect(html).toContain("clog-dm-note");
    expect(html).toContain("DC 13");
    expect(html).toContain("STR +2");
  });

  it("shows an empty state when there are no rolls", () => {
    const html = renderToStaticMarkup(createElement(CombatLog, { events: [{ id: "c", kind: "chat", payload: { text: "hi" } }] }));
    expect(html).toContain("combat-log-empty");
  });
});
