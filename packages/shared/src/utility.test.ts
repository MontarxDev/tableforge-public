import { describe, it, expect } from "vitest";
import { armorClassFromGear, setEquipped, parseCharacterImport, exportCharacter, clearCombatConditions, notesToSceneCards, parseMonsterMention, validateHomebrew, encounterPreview, suggestEncounter, buildOneShot, rarityCapForLevel } from "./utility";
import { rarityRank, normalizeRarity } from "./shop";

const ARMOR: Record<string, any> = {
  "chain-mail": { category: "armor", armorType: "heavy", baseAc: 16, dexBonus: false },
  "leather-armor": { category: "armor", armorType: "light", baseAc: 11, dexBonus: true },
  "scale-mail": { category: "armor", armorType: "medium", baseAc: 14, dexBonus: true, maxDexBonus: 2 },
  shield: { category: "armor", armorType: "shield", baseAc: 2 },
};
const look = (s: string) => ARMOR[s] ?? null;
const sheet = (inv: any[], cls = "fighter", ab: any = { str: 15, dex: 16, con: 14, int: 10, wis: 14, cha: 8 }) => ({ classSlug: cls, abilities: ab, inventory: inv }) as any;

describe("phase 5: equip → AC", () => {
  it("light, medium (max 2), heavy, shield, unarmored, barbarian/monk", () => {
    expect(armorClassFromGear(sheet([{ slug: "leather-armor", name: "Leather", qty: 1, equipped: true }]), look).ac).toBe(14);
    expect(armorClassFromGear(sheet([{ slug: "scale-mail", name: "Scale", qty: 1, equipped: true }]), look).ac).toBe(16);
    expect(armorClassFromGear(sheet([{ slug: "chain-mail", name: "Chain", qty: 1, equipped: true }, { slug: "shield", name: "Shield", qty: 1, equipped: true }]), look).ac).toBe(18);
    expect(armorClassFromGear(sheet([{ slug: "chain-mail", name: "Chain", qty: 1 }]), look).ac).toBe(13);
    expect(armorClassFromGear(sheet([], "barbarian"), look).ac).toBe(15);
    expect(armorClassFromGear(sheet([], "monk"), look).ac).toBe(15);
  });
  it("equipping a second body armor unequips the first", () => {
    const s = setEquipped(sheet([{ slug: "leather-armor", name: "L", qty: 1, equipped: true }, { slug: "chain-mail", name: "C", qty: 1 }]), "chain-mail", true, look);
    expect(s.inventory!.map((i: any) => Boolean(i.equipped))).toEqual([false, true]);
  });
});

describe("phase 5: character import", () => {
  it("round-trips the Tableforge export", () => {
    const ex = exportCharacter({ name: "Mira", sheet: { catalogId: "x", classSlug: "rogue", level: 2, maxHp: 15, currentHp: 9, ac: 14, abilities: { dex: 16 }, inventory: [{ slug: "dagger", name: "Dagger", qty: 2 }] } as any });
    const im = parseCharacterImport(JSON.stringify(ex));
    expect(im).toMatchObject({ name: "Mira", classSlug: "rogue", level: 2, maxHp: 15, currentHp: 9, source: "tableforge" });
  });
  it("reads a online character-sheet JSON", () => {
    const sheetJson = { data: { name: "Thokk", stats: [{ id: 1, value: 15 }, { id: 2, value: 12 }, { id: 3, value: 14 }, { id: 4, value: 8 }, { id: 5, value: 10 }, { id: 6, value: 10 }], bonusStats: [], overrideStats: [], baseHitPoints: 12, classes: [{ level: 1, definition: { name: "Barbarian" } }], race: { baseRaceName: "Half-Orc" }, modifiers: { race: [{ type: "bonus", subType: "strength-score", value: 2 }], class: [{ type: "proficiency", subType: "athletics" }] }, inventory: [{ quantity: 1, equipped: true, definition: { name: "Greataxe" } }], currencies: { gp: 10 } } };
    const im = parseCharacterImport(sheetJson);
    expect(im).toMatchObject({ name: "Thokk", classSlug: "barbarian", level: 1, source: "online-sheet", maxHp: 14, gold: 10 });
    expect(im.abilities.str).toBe(17);
    expect(im.skills).toContain("athletics");
    expect(im.inventory![0]).toMatchObject({ slug: "greataxe", equipped: true });
  });
  it("rejects junk", () => expect(() => parseCharacterImport({ foo: 1 })).toThrow());
});

describe("phase 5: prep helpers", () => {
  it("combat-only conditions clear at the end of a fight", () => expect(clearCombatConditions(["prone", "poisoned", "grappled"])).toEqual({ kept: ["poisoned"], cleared: ["prone", "grappled"] }));
  it("notes become scene cards", () => {
    const cards = notesToSceneCards("# The Mill\n> Wind howls through the broken sails.\nThe miller hides a goblin cellar.\nMonsters: 3 goblins, bugbear\nTags: dungeon\n\n## The Cellar\nA wolf sleeps here.", ["wolf"]);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({ title: "The Mill", readAloud: "Wind howls through the broken sails.", monsters: ["3 goblins", "bugbear"], tags: ["dungeon"] });
    expect(cards[1].monsters).toContain("wolf");
    expect(parseMonsterMention("3 goblins")).toEqual({ name: "goblin", count: 3 });
  });
  it("homebrew validation", () => {
    expect(validateHomebrew("monster", { name: "Bog Hag", ac: 14, hp: 40, xp: 450, damage: "2d6+3" }).ok).toBe(true);
    const bad = validateHomebrew("monster", { name: "", ac: 99 });
    expect(bad.ok).toBe(false);
  });
  it("encounter builder rates and suggests within budget", () => {
    const p = encounterPreview([{ slug: "goblin-warrior", name: "Goblin", xp: 50, count: 3 }], [1, 1, 1]);
    expect(p.totalXp).toBe(150);
    const s = suggestEncounter([{ slug: "goblin-warrior", name: "Goblin", xp: 50 }, { slug: "bugbear", name: "Bugbear", xp: 200 }], [1, 1, 1, 1], "medium");
    const total = s.reduce((n, f) => n + f.xp * f.count, 0);
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(encounterPreview([], [1, 1, 1, 1]).bands.medium);
  });
});

describe("notesToSceneCards prose mentions", () => {
  it("ignores everyday words but catches counted or capitalised monsters", () => {
    const cards = notesToSceneCards("# Shrine\nA riddle door guards the reliquary.\n\n# Den\n3 wolves prowl here, led by the Ogre.", ["guard", "wolf", "ogre"]);
    expect(cards[0].monsters).toEqual([]);
    expect(cards[1].monsters).toContain("ogre");
  });
});

describe("buildOneShot", () => {
  const pool = [
    { slug: "goblin-warrior", name: "Goblin Warrior", xp: 50 },
    { slug: "wolf", name: "Wolf", xp: 50 },
    { slug: "bugbear", name: "Bugbear", xp: 200 },
    { slug: "ogre", name: "Ogre", xp: 450 },
  ];
  const items = [
    { slug: "potion-of-healing", name: "Potion of Healing", data: { rarity: "common", category: "potion", magic: true } },
    { slug: "bag-of-holding", name: "Bag of Holding", data: { rarity: "uncommon", category: "wondrous", magic: true } },
    { slug: "ring-of-protection", name: "Ring of Protection", data: { rarity: "rare", category: "ring", magic: true } },
    { slug: "longsword", name: "Longsword", data: { category: "weapon", cost: "15 gp" } },
    { slug: "rope-hempen", name: "Rope, Hempen (50 feet)", data: { category: "gear", cost: "1 gp" } },
    { slug: "backpack", name: "Backpack", data: { category: "gear", cost: "2 gp" } },
  ];
  const rng = () => 0.1;

  it("caps rarity by party level", () => {
    expect(rarityCapForLevel(1)).toBe("uncommon");
    expect(rarityCapForLevel(5)).toBe("rare");
    expect(rarityCapForLevel(11)).toBe("very rare");
    expect(rarityCapForLevel(17)).toBe("legendary");
  });

  it("builds a level-tuned one-shot whose fight stays in budget and whose magic loot is from the catalog", () => {
    const plan = buildOneShot({ levels: [1, 1, 1, 1], pool, items, difficulty: "medium", rng });
    expect(plan.title).toBeTruthy();
    expect(plan.hook).toBeTruthy();
    expect(plan.scenes).toHaveLength(3);
    expect(plan.shop.stock.length).toBeGreaterThan(0);
    expect(plan.shop.rarityMax).toBe("uncommon");
    const fight = plan.scenes.find((s) => s.encounter?.foes.length);
    expect(fight?.encounter?.xp).toBeGreaterThan(0);
    expect(fight!.encounter!.xp).toBeLessThanOrEqual(encounterPreview([], [1, 1, 1, 1]).bands.medium);
    for (const it of plan.treasure.items) {
      if (it.magic || it.rarity) {
        expect(items.some((e) => e.slug === it.slug)).toBe(true);
        expect(rarityRank(normalizeRarity(it.rarity)) <= rarityRank("uncommon")).toBe(true);
      }
    }
  });
});
