import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { assignStandardByClass, CLASS_BLURBS } from "../src/components/builderScores";

describe("assignStandardByClass (UX #10)", () => {
  it("puts 15 on a Wizard's Intelligence, not Strength", () => {
    const w = assignStandardByClass(["int"]);
    expect(w.int).toBe(15);
    expect(w.con).toBe(14);
    expect(w.dex).toBe(13);
    expect(w.str).toBe(8);
    expect(new Set(Object.values(w))).toEqual(new Set([15, 14, 13, 12, 10, 8]));
  });
  it("puts 15 on a Fighter's Strength", () => {
    const f = assignStandardByClass(["str"]);
    expect(f.str).toBe(15);
    expect(f.con).toBe(14);
  });
  it("honors a two-ability primary, first ability first", () => {
    const r = assignStandardByClass(["dex", "wis"]);
    expect(r.dex).toBe(15);
    expect(r.wis).toBe(14);
    expect(r.con).toBe(13);
  });
});

describe("character builder copy (UX #10-11)", () => {
  const src = readFileSync(new URL("../src/components/CharacterBuilder.tsx", import.meta.url), "utf8");
  it("spells out proficiency bonus, hit dice, and 4d6, and shows class blurbs", () => {
    expect(src).toMatch(/Proficiency bonus \+\{preview\.proficiencyBonus\}/);
    expect(src).toMatch(/Hit Die d\{cls\.data\.hitDie\}/);
    expect(src).toMatch(/Roll four dice, drop the lowest/);
    expect(src).toMatch(/CLASS_BLURBS/);
    expect(CLASS_BLURBS.wizard).toMatch(/Intelligence/);
  });
  it("shows the blocked reason at the top and disables Create character", () => {
    expect(src).toMatch(/data-testid="cb-blocked"/);
    expect(src).toMatch(/Give your hero a name/);
    expect(src).toMatch(/disabled=\{busy \|\| Boolean\(blockedReason\)/);
    expect(src).toMatch(/setSkills\(opts\.filter/);
    expect(src).toMatch(/suggestOriginPicks/);
  });
  it("reassigns the standard array when the class changes", () => {
    expect(src).toMatch(/assignStandardByClass\(current\.data\?\.primaryAbility\)/);
  });
});

describe("DM sidebar tabs (UX #4)", () => {
  const src = readFileSync(new URL("../src/pages/TablePage.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  it("splits the DM column into Play, Prep, Art & sound, and Settings", () => {
    expect(src).toMatch(/data-testid="dm-sidebar-tabs"/);
    expect(src).toMatch(/label: "Play"/);
    expect(src).toMatch(/label: "Prep"/);
    expect(src).toMatch(/label: "Art & sound"/);
    expect(src).toMatch(/label: "Settings"/);
    expect(src).toMatch(/data-testid="dm-panel-play"/);
    expect(src).toMatch(/data-testid="dm-panel-prep"/);
    expect(src).toMatch(/data-testid="dm-panel-art"/);
    expect(src).toMatch(/data-testid="dm-panel-settings"/);
    expect(src).toMatch(/setSidebarTab\("prep"\)/);
    expect(css).toMatch(/\.dm-sidebar-tabs/);
  });
  it("keeps the builder on Prep and defaults there when a hero is still needed", () => {
    expect(src).toMatch(/dm-panel-prep[\s\S]*builder/);
    expect(src).toMatch(/needsCharacter\) setSidebarTabState\("prep"\)/);
  });
});

describe("character builder starter spells (playtest 2026-11-14)", () => {
  const src = readFileSync(new URL("../src/components/CharacterBuilder.tsx", import.meta.url), "utf8");
  it("fills a new caster's empty spellbook with the suggested picks until the player edits it", () => {
    expect(src).toMatch(/suggestedState\(profile, \{ \.\.\.book, cantrips: \[\], known: \[\], prepared: \[\], picks: \{\} \}, fullSpells\)/);
    expect(src).toMatch(/if \(!empty && !bookAutoFilled\) return;/);
    expect(src).toMatch(/if \(!profile\?\.hasSpells \|\| !fullSpells\?\.length \|\| bookTouched\) return;/);
    expect(src).toMatch(/setBookTouched\(true\)/);
    expect(src).toMatch(/data-testid="cb-spells-autofilled"/);
  });
});
