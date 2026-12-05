import { describe, it, expect } from "vitest";
import { buildLinkEntries, createLinker, linkify, rollD20, skillBonus, saveBonus, glossaryEntry, profBonusFor, SKILL_ABILITY } from "../src/glossary";

const linker = createLinker(
  buildLinkEntries({
    conditions: [{ slug: "prone", name: "Prone" }, { slug: "grappled", name: "Grappled" }],
    spells: [{ slug: "light", name: "Light" }, { slug: "fire-bolt", name: "Fire Bolt" }, { slug: "shield", name: "Shield" }],
    items: [{ slug: "rope", name: "Rope" }, { slug: "longsword", name: "Longsword" }],
  }),
);
const links = (t: string) => linkify(t, linker).filter((s) => typeof s !== "string") as { text: string; kind: string; key: string }[];

describe("glossary auto-linking", () => {
  it("links rule terms, conditions and multi-word spells case-insensitively", () => {
    const l = links("You have advantage on the saving throw, but the goblin knocks you prone. Cast fire bolt!");
    expect(l.map((x) => [x.kind, x.key])).toEqual([
      ["rule", "Advantage"],
      ["rule", "Saving Throw"],
      ["condition", "prone"],
      ["spell", "fire-bolt"],
    ]);
  });

  it("prefers the longest phrase and links each term once", () => {
    const l = links("Make a Death Saving Throw. Another death saving throw follows.");
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ key: "Death Saving Throw", text: "Death Saving Throw" });
  });

  it("doesn't link common words: lowercase single-word spells/items or sentence-initial capitals", () => {
    expect(links("A light breeze. The rope is frayed. Light spills from the door.")).toEqual([]);
    expect(links("You raise your Shield and draw the Longsword.").map((x) => x.key)).toEqual(["shield", "longsword"]);
  });

  it("short aliases need exact case (AC, DC, HP)", () => {
    expect(links("Beat DC 15 against AC 12 with 7 HP left").map((x) => x.key)).toEqual(["Difficulty Class", "Armor Class", "Hit Points"]);
    expect(links("the dc and ac and hp")).toEqual([]);
  });

  it("keeps text intact around links", () => {
    const segs = linkify("Roll Initiative now.", linker);
    expect(segs.map((s) => (typeof s === "string" ? s : s.text)).join("")).toBe("Roll Initiative now.");
  });

  it("glossary lookups resolve aliases", () => {
    expect(glossaryEntry("death saves")?.term).toBe("Death Saving Throw");
    expect(glossaryEntry("Advantage")?.short).toMatch(/higher/);
  });
});

describe("sheet roll math", () => {
  const sheet = { level: 5, abilities: { str: 8, dex: 14, con: 12, int: 18, wis: 13, cha: 10 }, skills: ["Arcana", "Perception"], savingThrows: ["int", "wis"] };
  it("skills add proficiency only when proficient", () => {
    expect(profBonusFor(5)).toBe(3);
    expect(skillBonus(sheet, "Arcana")).toMatchObject({ bonus: 7, proficient: true, ability: "int" });
    expect(skillBonus(sheet, "Stealth")).toMatchObject({ bonus: 2, proficient: false });
    expect(skillBonus(sheet, "Athletics").bonus).toBe(-1);
  });
  it("uses each skill's own ability, and adds proficiency only when proficient", () => {
    expect(SKILL_ABILITY).toEqual({
      Acrobatics: "dex", "Animal Handling": "wis", Arcana: "int", Athletics: "str",
      Deception: "cha", History: "int", Insight: "wis", Intimidation: "cha",
      Investigation: "int", Medicine: "wis", Nature: "int", Perception: "wis",
      Performance: "cha", Persuasion: "cha", Religion: "int", "Sleight of Hand": "dex",
      Stealth: "dex", Survival: "wis",
    });
    // Bram, Fighter 1: STR 16, DEX 14, CON 15, INT 10, WIS 12, CHA 8. Proficient in Athletics only.
    const bram = { level: 1, abilities: { str: 16, dex: 14, con: 15, int: 10, wis: 12, cha: 8 }, skills: ["Athletics"] };
    expect(skillBonus(bram, "Athletics")).toEqual({ ability: "str", proficient: true, bonus: 5 });
    expect(skillBonus(bram, "Arcana")).toEqual({ ability: "int", proficient: false, bonus: 0 });
    expect(skillBonus(bram, "Acrobatics")).toMatchObject({ ability: "dex", bonus: 2 });
    expect(skillBonus(bram, "Perception")).toMatchObject({ ability: "wis", bonus: 1 });
    expect(skillBonus(bram, "Persuasion")).toMatchObject({ ability: "cha", bonus: -1 });
  });
  it("saves use sheet proficiencies, falling back to class saves", () => {
    expect(saveBonus(sheet, "int").bonus).toBe(7);
    expect(saveBonus(sheet, "str").bonus).toBe(-1);
    expect(saveBonus({ ...sheet, savingThrows: [] }, "con", ["str", "con"]).bonus).toBe(4);
  });
  it("advantage keeps the higher d20, disadvantage the lower", () => {
    const seq = [0.1, 0.9]; // → 3 and 19
    let i = 0;
    const rng = () => seq[i++ % 2];
    expect(rollD20(2, "advantage", rng)).toMatchObject({ dice: [3, 19], kept: 19, total: 21 });
    i = 0;
    expect(rollD20(2, "disadvantage", rng)).toMatchObject({ kept: 3, total: 5 });
    expect(rollD20(0, "normal", () => 0.99)).toMatchObject({ dice: [20], nat20: true });
  });
});

describe("glossary coverage for keywords", () => {
  it("links damage types and spell schools, but not a lone lowercase 'fire'", () => {
    const l = links("The Fireball deals 8d6 fire damage (Evocation). The fire crackled in the hearth.");
    expect(l.map((x) => x.key)).toEqual(["Fire damage", "Evocation"]);
  });

  it("links Spell Attack, Attunement and can omit a term already being explained", () => {
    expect(links("Make a Spell Attack, then attune to the ring.").map((x) => x.key)).toEqual(["Spell Attack", "Attunement"]);
    const segs = linkify("Advantage and Disadvantage cancel.", linker, 1, ["Advantage"]);
    const keys = segs.filter((s) => typeof s !== "string").map((s: any) => s.key);
    expect(keys).toEqual(["Disadvantage"]);
  });
});
