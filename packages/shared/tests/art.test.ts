import { describe, it, expect } from "vitest";
import {
  defaultPortraitPath,
  resolvePortraitUrl,
  resolveMonsterArtUrl,
  resolveMonsterArtSlug,
  SRD_SPECIES,
  SRD_CLASSES,
  themeBackgroundPath,
} from "../src/art";

describe("art paths", () => {
  it("covers 9×12 species/class grid", () => {
    expect(SRD_SPECIES).toHaveLength(9);
    expect(SRD_CLASSES).toHaveLength(12);
  });

  it("builds default portrait paths from species", () => {
    expect(defaultPortraitPath("Elf", "Wizard")).toBe("/api/art/portraits/elf-wizard.webp");
    expect(defaultPortraitPath(null, null)).toBe("/api/art/portraits/human-fighter.webp");
  });

  it("uploaded portrait wins; speciesSlug preferred over raceSlug", () => {
    expect(
      resolvePortraitUrl({
        portraitUrl: "/api/uploads/x.webp",
        speciesSlug: "elf",
        classSlug: "wizard",
      }),
    ).toBe("/api/uploads/x.webp");
    expect(
      resolvePortraitUrl({
        portraitUrl: null,
        speciesSlug: "tiefling",
        raceSlug: "human",
        classSlug: "warlock",
      }),
    ).toBe("/api/art/portraits/tiefling-warlock.webp");
  });

  it("maps 5.2.1 variant slugs onto shared art", () => {
    expect(resolveMonsterArtSlug("goblin-warrior")).toBe("goblin");
    expect(resolveMonsterArtSlug("adult-red-dragon")).toBe("adult-red-dragon");
    expect(resolveMonsterArtSlug("dragon-red-adult")).toBe("adult-red-dragon");
  });

  it("resolves monster art with type fallback", () => {
    const exists = (rel: string) => rel === "monsters/_type-undead.webp";
    expect(
      resolveMonsterArtUrl({
        monsterSlug: "ghost",
        creatureType: "undead",
        artExists: exists,
      }),
    ).toBe("/api/art/monsters/_type-undead.webp");
    expect(
      resolveMonsterArtUrl({
        artUrl: "/api/uploads/custom.webp",
        monsterSlug: "goblin",
      }),
    ).toBe("/api/uploads/custom.webp");
  });

  it("maps theme backgrounds", () => {
    expect(themeBackgroundPath("parchment-candles")).toContain("parchment.webp");
    expect(themeBackgroundPath("cosmic-horror")).toContain("cosmic-horror-bg.webp");
  });
});
