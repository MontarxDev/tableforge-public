import { describe, it, expect } from "vitest";
import { resolveOrigin, speciesSkillRule, featSubSpec, suggestOriginPicks } from "../src/origin";

const feats = [
  { slug: "magic-initiate", name: "Magic Initiate", data: { category: "origin" } },
  { slug: "skilled", name: "Skilled", data: { category: "origin" } },
  { slug: "alert", name: "Alert", data: { category: "origin" } },
  { slug: "grappler", name: "Grappler", data: { category: "general" } },
];
const sage = { slug: "sage", name: "Sage", data: { feat: "magic-initiate", featNote: "Wizard", skillProficiencies: ["Arcana", "History"] } };
const human = { slug: "human", name: "Human", data: {} };
const dwarf = { slug: "dwarf", name: "Dwarf", data: {} };

describe("origin sub-choices", () => {
  it("species skill rules per edition", () => {
    expect(speciesSkillRule("2024", "elf")).toMatchObject({ choose: 1, options: ["Insight", "Perception", "Survival"] });
    expect(speciesSkillRule("2014", "half-elf").choose).toBe(2);
    expect(speciesSkillRule("2014", "elf").fixed).toEqual(["Perception"]);
    expect(featSubSpec("skilled")).toEqual({ skills: 3 });
  });

  it("Magic Initiate list is fixed by the background; ability is required", () => {
    const base = { edition: "2024" as const, background: sage, species: dwarf, feats, baseSkills: ["Arcana", "History"] };
    expect(resolveOrigin(base).errors.join()).toMatch(/spellcasting ability/);
    const ok = resolveOrigin({ ...base, featChoices: { "magic-initiate": { ability: "int" } } });
    expect(ok.errors).toEqual([]);
    expect(ok.magicInitiateList).toBe("wizard");
    expect(ok.featChoices["magic-initiate"]).toEqual({ list: "wizard", ability: "int" });
    expect(resolveOrigin({ ...base, featChoices: { "magic-initiate": { ability: "int", list: "cleric" } } }).errors.join()).toMatch(/background sets/);
  });

  it("human Versatile: an Origin feat (not general), Skillful skill, Skilled picks", () => {
    const base = { edition: "2024" as const, background: sage, species: human, feats, baseSkills: ["Arcana", "History"], featChoices: { "magic-initiate": { ability: "int" as const } } };
    expect(resolveOrigin({ ...base, speciesSkills: ["Stealth"] }).errors.join()).toMatch(/Versatile: choose/);
    expect(resolveOrigin({ ...base, speciesSkills: ["Stealth"], originFeat: "grappler" }).errors.join()).toMatch(/isn't an Origin feat/);
    expect(resolveOrigin({ ...base, speciesSkills: ["Stealth"], originFeat: "magic-initiate" }).errors.join()).toMatch(/already gives/);
    expect(resolveOrigin({ ...base, speciesSkills: ["Arcana"], originFeat: "alert" }).errors.join()).toMatch(/Skillful/);
    const ok = resolveOrigin({ ...base, speciesSkills: ["Stealth"], originFeat: "skilled", featChoices: { ...base.featChoices, skilled: { skills: ["Insight", "Medicine", "Nature"] } } });
    expect(ok.errors).toEqual([]);
    expect(ok.feats).toEqual(["magic-initiate", "skilled"]);
    expect(ok.extraSkills).toEqual(["Stealth", "Insight", "Medicine", "Nature"]);
  });
});

  it("suggestOriginPicks fills Skillful and Skilled so a named default human soldier is complete", () => {
    const soldier = { slug: "soldier", name: "Soldier", data: { feat: "savage-attacker", skillProficiencies: ["Athletics", "Intimidation"] } };
    const classSkills = ["Acrobatics", "Insight"];
    const suggested = suggestOriginPicks({
      edition: "2024",
      speciesSlug: "human",
      background: soldier,
      originFeat: "skilled",
      baseSkills: [...soldier.data.skillProficiencies, ...classSkills],
    });
    expect(suggested.speciesSkills).toHaveLength(1);
    expect(suggested.featChoices.skilled?.skills).toHaveLength(3);
    const ok = resolveOrigin({
      edition: "2024",
      background: soldier,
      species: human,
      feats,
      originFeat: "skilled",
      speciesSkills: suggested.speciesSkills,
      featChoices: suggested.featChoices,
      baseSkills: [...soldier.data.skillProficiencies, ...classSkills],
    });
    expect(ok.errors).toEqual([]);
  });

  it("suggestOriginPicks fills Magic Initiate ability when the background fixes the list", () => {
    const suggested = suggestOriginPicks({
      edition: "2024",
      speciesSlug: "dwarf",
      background: sage,
      baseSkills: ["Arcana", "History"],
    });
    expect(suggested.featChoices["magic-initiate"]).toMatchObject({ list: "wizard", ability: "int" });
    expect(resolveOrigin({ edition: "2024", background: sage, species: dwarf, feats, featChoices: suggested.featChoices, baseSkills: ["Arcana", "History"] }).errors).toEqual([]);
  });
