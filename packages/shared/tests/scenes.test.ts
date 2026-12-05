import { describe, it, expect } from "vitest";
import { pickScenePreset, sceneKey, SCENE_PRESETS, detectCombatMoments, rollMoment, isRareRarity, resolveMonsterArtUrl } from "../src";

describe("scene presets", () => {
  it("has 20 curated backdrops with unique slugs", () => {
    expect(SCENE_PRESETS).toHaveLength(20);
    expect(new Set(SCENE_PRESETS.map((p) => p.slug)).size).toBe(20);
  });
  it("picks by keyword, then mood, defaulting to the road", () => {
    expect(pickScenePreset("You push open the door of a noisy tavern").slug).toBe("tavern");
    expect(pickScenePreset("Bones line the walls of the old catacombs").slug).toBe("crypt");
    expect(pickScenePreset("The ship rocks in the harbor").slug).toBe("coast-ship");
    expect(pickScenePreset("Somewhere strange", "whimsical").slug).toBe("feywild-glade");
    expect(pickScenePreset("").slug).toBe("road");
  });
  it("sceneKey is stable for the same place", () => {
    expect(sceneKey("The Rusty Flagon")).toBe(sceneKey("the rusty flagon!"));
    expect(sceneKey(null, "a dark cave")).toBe("dark-cave");
  });
});

describe("cinematic moment detection", () => {
  const fight = (cs: any[], id = "f1") => ({ id, status: "active", combatants: cs });
  it("flags boss entry, killing blows and fallen PCs", () => {
    const a = fight([{ id: "p", name: "Mira", hp: 5, maxHp: 10, isPc: true }, { id: "g", name: "Goblin", hp: 3, maxHp: 7, isPc: false, displayArtUrl: "/api/art/monsters/goblin.webp" }]);
    expect(detectCombatMoments(null, a)).toHaveLength(0);
    const b = fight([{ id: "p", name: "Mira", hp: 0, maxHp: 10, isPc: true }, { id: "g", name: "Goblin", hp: 0, maxHp: 7, isPc: false, displayArtUrl: "/api/art/monsters/goblin.webp" }, { id: "d", name: "Adult Red Dragon", hp: 256, maxHp: 256, isPc: false }]);
    const kinds = detectCombatMoments(a, b).map((m) => m.kind).sort();
    expect(kinds).toEqual(["boss-reveal", "killing-blow", "pc-down"]);
    expect(detectCombatMoments(a, b).find((m) => m.kind === "killing-blow")!.artUrl).toBe("/api/art/monsters/goblin.webp");
    expect(detectCombatMoments(b, { ...b, status: "ended" })).toHaveLength(0);
  });
  it("roll moments only on natural 20 / 1", () => {
    expect(rollMoment({ nat20: true, who: "Mira", label: "Longsword attack" })!.title).toBe("Critical Hit!");
    expect(rollMoment({ nat20: true, who: "Mira", label: "Perception" })!.title).toBe("Natural 20!");
    expect(rollMoment({ nat1: true, who: "Mira" })!.kind).toBe("fumble");
    expect(rollMoment({ who: "Mira" })).toBeNull();
  });
  it("rare rarities", () => {
    expect(isRareRarity("Very Rare")).toBe(true);
    expect(isRareRarity("uncommon")).toBe(false);
  });
});

describe("5.2.1 variant art", () => {
  it("prefers distinct variant art when the file exists, else the base art", () => {
    const has = (files: string[]) => (p: string) => files.includes(p);
    expect(resolveMonsterArtUrl({ monsterSlug: "goblin-boss", artExists: has(["monsters/goblin-boss.webp", "monsters/goblin.webp"]) })).toBe("/api/art/monsters/goblin-boss.webp");
    expect(resolveMonsterArtUrl({ monsterSlug: "goblin-boss", artExists: has(["monsters/goblin.webp"]) })).toBe("/api/art/monsters/goblin.webp");
  });
});


describe("offline backdrop for an outdoor ruin", () => {
  it("a ruined watchtower among pines picks the forest, not the crypt", async () => {
    const { pickScenePreset } = await import("../src/scenes");
    const d = "Ruined Watchtower A crumbling stone watchtower stands half-collapsed amid overgrown thorns and dripping pines. Torchlight glows across the muddy clearing.";
    expect(pickScenePreset(d, "eerie").slug).toBe("forest");
  });
});
