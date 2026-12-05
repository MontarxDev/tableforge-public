import { describe, it, expect } from "vitest";
import { helpDowned, normalizeHouseRules, HOUSE_RULE_LABELS, DEFAULT_HOUSE_RULES, advanceTurn, assignLetterLabels, reactionsFor, normalizeTableSettings } from "../src";

describe("help a downed ally", () => {
  it("RAW stabilises only; tactical house rule gets them up at 1 HP", () => {
    expect(helpDowned({ helpRevives: false }, { targetHp: 0 }).ok).toBe(false);
    expect(helpDowned({ helpRevives: false }, { targetHp: 0, medicineTotal: 12 })).toMatchObject({ ok: true, hp: 0, stable: true });
    expect(helpDowned({ helpRevives: false }, { targetHp: 0, medicineTotal: 7 }).ok).toBe(false);
    expect(helpDowned({ helpRevives: true }, { targetHp: 0 })).toMatchObject({ ok: true, hp: 1 });
    expect(helpDowned({ helpRevives: true }, { targetHp: 5 }).ok).toBe(false);
  });
  it("house rule off by default and labelled", () => {
    expect(DEFAULT_HOUSE_RULES.helpRevives).toBe(false);
    expect(normalizeHouseRules({ helpRevives: true }).helpRevives).toBe(true);
    expect(HOUSE_RULE_LABELS.helpRevives).toMatch(/1 HP/);
    expect(normalizeTableSettings({}).showDc).toBe(true);
    expect(normalizeTableSettings({ showDc: false }).showDc).toBe(false);
  });
});

describe("surprise and labels", () => {
  it("surprised clears at the end of that creature's first turn", () => {
    const st: any = { id: "c", status: "active", round: 1, turnIndex: 0, combatants: [
      { id: "a", name: "Ogre", initiative: 15, hp: 5, maxHp: 5, isPc: false, conditions: ["surprised"] },
      { id: "b", name: "Ava", initiative: 10, hp: 5, maxHp: 5, isPc: true, conditions: ["surprised"] },
    ] };
    const n = advanceTurn(st);
    expect(n.combatants[0].conditions).toEqual([]);
    expect(n.combatants[1].conditions).toEqual(["surprised"]);
  });
  it("same-name foes get A/B/C, unique names none", () => {
    const out = assignLetterLabels([{ id: "1", name: "Goblin" }, { id: "2", name: "Goblin" }, { id: "3", name: "Ogre" }] as any);
    expect(out.map((c: any) => c.label ?? null)).toEqual(["Goblin A", "Goblin B", null]);
  });
  it("reaction triggers by sheet", () => {
    expect(reactionsFor({ classSlug: "rogue", level: 5 }, "hit")).toContain("uncanny-dodge");
    expect(reactionsFor({ spells: ["shield"] }, "hit")).toContain("shield");
    expect(reactionsFor({}, "leaves-reach")).toEqual(["opportunity-attack"]);
  });
});
