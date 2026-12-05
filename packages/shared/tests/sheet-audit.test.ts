import { describe, it, expect } from "vitest";
import { auditSheet, assignRolledScores, preparedCount2014, fixedHpPerLevel } from "../src/sheet-audit";

// Real table, 2026-10-24: Durek Ironwall (mountain dwarf paladin) and Maren Quill (tiefling Death cleric).
const durek = { str: 20, dex: 15, con: 18, int: 14, wis: 15, cha: 16 };
const maren = { str: 12, dex: 12, con: 14, int: 13, wis: 18, cha: 14 };

describe("sheet audit (2014 table lessons)", () => {
  it("fixed level-up HP is d/2+1 (paladin 6, not 5)", () => {
    expect(fixedHpPerLevel(10)).toBe(6);
    expect(fixedHpPerLevel(8)).toBe(5);
  });
  it("catches the 23-vs-24 paladin HP slip", () => {
    const r = auditSheet({ classSlug: "paladin", level: 2, abilities: durek, maxHp: 23 });
    const hp = r.lines.find((l) => l.field === "Hit Point Maximum")!;
    expect(hp.value).toBe(24);
    expect(hp.ok).toBe(false);
    expect(r.ok).toBe(false);
  });
  it("paladin 2: DC 13, +5, 4 prepared; cleric 2: DC 14, +6, 6 prepared, 17 HP", () => {
    expect(preparedCount2014("paladin", 2, durek)).toBe(4);
    expect(preparedCount2014("paladin", 1, durek)).toBe(0);
    expect(preparedCount2014("cleric", 2, maren)).toBe(6);
    const d = auditSheet({ classSlug: "paladin", level: 2, abilities: durek, maxHp: 24, spellSaveDc: 13, spellAttack: 5, preparedCount: 4 });
    expect(d.lines.every((l) => l.ok)).toBe(true);
    const m = auditSheet({ classSlug: "cleric", level: 2, abilities: maren, maxHp: 17, spellSaveDc: 14, spellAttack: 6, preparedCount: 6 });
    expect(m.lines.every((l) => l.ok)).toBe(true);
  });
  it("tells the cleric her spells beat her warhammer", () => {
    const m = auditSheet({ classSlug: "cleric", level: 2, abilities: maren, weapons: [{ name: "Warhammer", attackBonus: 3 }] });
    expect(m.lines.find((l) => l.field === "Warhammer attack")!.value).toBe(3);
    expect(m.notes.some((n) => n.kind === "advice" && /Spell attacks \(\+6\)/.test(n.text))).toBe(true);
  });
  it("flags non-SRD picks for the DM and off-list spells", () => {
    const m = auditSheet({ classSlug: "cleric", level: 1, abilities: maren, subclassSlug: "death-domain", spells: ["toll-the-dead"], options: ["soldier", "charlatan", "mountain-dwarf", "oath-of-the-ancients"] });
    expect(m.notes.filter((n) => n.kind === "dm-approval")).toHaveLength(0);
    const v = auditSheet({ classSlug: "paladin", level: 3, abilities: durek, subclassSlug: "oath-of-vengeance" });
    expect(v.notes.some((n) => n.kind === "dm-approval")).toBe(false);
    const r = auditSheet({ classSlug: "paladin", level: 3, abilities: durek, subclassSlug: "oath-of-redemption" });
    expect(r.notes.some((n) => n.kind === "dm-approval")).toBe(false);
    const d = auditSheet({ classSlug: "paladin", level: 2, abilities: durek, spells: ["shield"], subclassSlug: "oath-of-the-ancients" });
    expect(d.notes.some((n) => /not on the 2014 paladin/.test(n.text))).toBe(true);
    expect(d.notes.some((n) => /subclass at level 3/.test(n.text))).toBe(true);
    expect(d.notes.some((n) => n.kind === "dm-approval")).toBe(false);
  });
  it("places rolled scores by class and caps at 20", () => {
    const r = assignRolledScores([18, 16, 16, 15, 15, 14], "paladin", { str: 2, con: 2 });
    expect(r.scores.str).toBe(20);
    expect(r.scores.cha).toBe(16);
    expect(r.scores.con).toBe(18);
    const c = assignRolledScores([20, 10, 10, 10, 10, 10], "fighter", { str: 2 });
    expect(c.scores.str).toBe(20);
    expect(c.why[0]).toMatch(/capped at 20/);
  });
});
