import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSrdSheet, spellAllowance, computeArmorClass, applyAbilityIncreases } from "../src/srd-chargen";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
const load = (cat: string, type: string) =>
  JSON.parse(fs.readFileSync(path.join(root, cat, "entities", `${type}.json`), "utf8")) as any[];
const pick = (cat: string, type: string, slug: string) => load(cat, type).find((e) => e.slug === slug)!;
const items = (cat: string) => {
  const m = new Map(load(cat, "item").map((e) => [e.slug, e.data]));
  return (slug: string) => m.get(slug);
};
const base = { str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 };

describe("SRD 5.2.1 character building", () => {
  const C = "dnd.srd521.ccby.v1";
  it("builds a level 1 Fighter (Human Soldier) by the 2024 rules", () => {
    const s = buildSrdSheet({
      catalogId: C,
      edition: "2024",
      cls: pick(C, "class", "fighter"),
      species: pick(C, "species", "human"),
      background: pick(C, "background", "soldier"),
      baseAbilities: base,
      backgroundBonus: { plus2: "str", plus1: "con" },
      skills: ["Perception", "Survival"],
      itemInfo: items(C),
    });
    expect(s.abilities.str).toBe(17);
    expect(s.abilities.con).toBe(14);
    expect(s.maxHp).toBe(12); // d10 + Con 2
    expect(s.proficiencyBonus).toBe(2);
    expect(s.skills).toEqual(expect.arrayContaining(["Athletics", "Intimidation", "Perception"]));
    expect(s.feats).toContain("savage-attacker");
    expect(s.inventory.some((i) => i.slug === "chain-mail")).toBe(true);
    expect(s.ac).toBe(16); // Chain Mail, no Dex
  });
  it("Dwarven Toughness adds 1 HP per level (2024 dwarf)", () => {
    const s = buildSrdSheet({
      catalogId: C,
      edition: "2024",
      cls: pick(C, "class", "fighter"),
      species: pick(C, "species", "dwarf"),
      background: pick(C, "background", "soldier"),
      baseAbilities: base,
      backgroundBonus: { plus2: "str", plus1: "con" },
      skills: ["Perception", "Survival"],
      itemInfo: items(C),
    });
    expect(s.maxHp).toBe(13); // d10 + Con 2 + Toughness 1
  });
  it("rejects background increases outside the background's abilities", () => {
    expect(() =>
      applyAbilityIncreases({
        catalogId: C,
        edition: "2024",
        cls: pick(C, "class", "fighter"),
        species: pick(C, "species", "human"),
        background: pick(C, "background", "sage"),
        baseAbilities: base,
        backgroundBonus: { plus2: "str", plus1: "con" },
      }),
    ).toThrow();
  });
  it("spell allowance for a level 1 Wizard", () => {
    const a = spellAllowance(pick(C, "class", "wizard"), 1);
    expect(a.cantrips).toBe(3);
    expect(a.spells).toBe(4);
    expect(a.maxSpellLevel).toBe(1);
    expect(spellAllowance(pick(C, "class", "fighter"), 1).spells).toBe(0);
  });
  it("Unarmored Defense for Barbarian", () => {
    expect(computeArmorClass("barbarian", { ...base, dex: 14, con: 16 }, [])).toBe(15);
  });
});

describe("SRD 5.1 character building", () => {
  const C = "dnd.srd51.ccby.v1";
  it("applies race and subrace bonuses (2014 rules)", () => {
    const s = buildSrdSheet({
      catalogId: C,
      edition: "2014",
      cls: pick(C, "class", "wizard"),
      species: pick(C, "species", "elf"),
      lineageSlug: "high-elf",
      background: pick(C, "background", "acolyte"),
      baseAbilities: { str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 10 },
      itemInfo: items(C),
    });
    expect(s.abilities.dex).toBe(16);
    expect(s.abilities.int).toBe(16);
    expect(s.maxHp).toBe(7);
  });
  it("2014 fighter starting kit includes a martial weapon and worn chain mail", () => {
    const s = buildSrdSheet({
      catalogId: C,
      edition: "2014",
      cls: pick(C, "class", "fighter"),
      species: pick(C, "species", "human"),
      background: pick(C, "background", "acolyte"),
      baseAbilities: { str: 15, dex: 14, con: 13, int: 8, wis: 12, cha: 10 },
      skills: ["Athletics", "Perception"],
      itemInfo: items(C),
    });
    expect(s.inventory.some((i) => i.slug === "longsword")).toBe(true);
    expect(s.inventory.some((i) => i.slug === "shield" && i.equipped)).toBe(true);
    expect(s.inventory.some((i) => i.slug === "chain-mail" && i.equipped)).toBe(true);
    expect(s.ac).toBe(18); // chain mail 16 + shield 2
  });
  it("2014 cleric starting kit includes a holy symbol", () => {
    const s = buildSrdSheet({
      catalogId: C,
      edition: "2014",
      cls: pick(C, "class", "cleric"),
      species: pick(C, "species", "human"),
      background: pick(C, "background", "acolyte"),
      baseAbilities: { str: 14, dex: 10, con: 13, int: 8, wis: 15, cha: 12 },
      skills: ["History", "Persuasion"],
      itemInfo: items(C),
    });
    expect(s.inventory.some((i) => i.slug === "amulet")).toBe(true);
  });
});
