import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assessSpellAim, featureAimProfile, spellAimProfile, spellArea } from "../src/index";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
const load = (cat: string, type: string) => JSON.parse(fs.readFileSync(path.join(root, cat, "entities", `${type}.json`), "utf8")) as any[];
const CATS = ["dnd.srd521.ccby.v1", "dnd.srd51.ccby.v1"] as const;

describe("aim preview coverage: every SRD spell", () => {
  const rows = CATS.flatMap((cat) => load(cat, "spell").map((s) => ({ ...s, catalogId: cat })));

  it("builds a usable range, area and damage preview for every spell, and reports how the data was found", () => {
    const gaps: string[] = [];
    let needsArea = 0, hasArea = 0, areaProvisional = 0;
    let needsHarm = 0, hasHarm = 0, harmProvisional = 0;
    let provisional = 0;
    for (const s of rows) {
      const a = assessSpellAim(s, { saveDc: 15, casterLevel: 5, abilityMod: 3 });
      if (!a.ok) gaps.push(`${s.catalogId}:${s.slug} missing ${a.missing.join(", ")}`);
      if (a.needsArea) {
        needsArea++;
        if (a.profile.shape && a.profile.sizeFt) hasArea++;
        if (a.profile.provisional) areaProvisional++;
      }
      if (a.needsHarm) {
        needsHarm++;
        if (a.profile.damage || a.profile.heal) hasHarm++;
        if (a.profile.provisional) harmProvisional++;
      }
      if (a.profile.provisional) provisional++;
    }
    // Always print counts so the report can quote them.
    // eslint-disable-next-line no-console
    console.log(
      `aim coverage: ${rows.length} spells across SRD 2014+2024; area ${hasArea}/${needsArea} (${areaProvisional} estimated); harm ${hasHarm}/${needsHarm} (${harmProvisional} estimated); ${provisional} profiles flagged for the DM; gaps ${gaps.length}`,
    );
    expect(gaps, gaps.slice(0, 20).join("\n")).toEqual([]);
    expect(hasArea).toBe(needsArea);
    expect(hasHarm).toBe(needsHarm);
    expect(rows.length).toBeGreaterThan(600);
  });

  it("reads loose wording (squares, walls, 10foot emanations, chosen-type damage) and flags fallbacks for the DM", () => {
    expect(spellArea({ textMarkdown: "Squirming tentacles fill a 20-foot square on ground." })).toMatchObject({ shape: "cube", sizeFt: 20 });
    expect(spellArea({ textMarkdown: "An immobile barrier appears in a 10foot Emanation around you." })).toMatchObject({ shape: "emanation", sizeFt: 10 });
    expect(spellArea({ textMarkdown: "A Line of strong wind 60 feet long and 10 feet wide blasts from you." })).toMatchObject({ shape: "line", sizeFt: 60, widthFt: 10 });
    expect(spellArea({ textMarkdown: "You can make the wall up to 50 feet long, 15 feet high, and 1 foot thick." })).toMatchObject({ shape: "line", sizeFt: 50, widthFt: 1, inferred: true });
    expect(spellArea({ textMarkdown: "A silvery beam shines in a 5-foot-radius, 40-foot-high Cylinder." })).toMatchObject({ shape: "cylinder", sizeFt: 5 });
    const imported = spellAimProfile({
      slug: "partial-burst",
      name: "Partial Burst",
      data: { range: "60 feet", level: 2 },
      textMarkdown: "Each creature in a 15-foot Cube originating from you takes 2d6 damage of the chosen type on a failed Dexterity saving throw, or half as much damage on a successful one.",
    }, { saveDc: 14 });
    expect(imported).toMatchObject({ kind: "area", shape: "cube", sizeFt: 15, damage: "2d6", halfOnSave: true, save: { ability: "dex", dc: 14 } });
    const fallback = spellAimProfile({ slug: "odd-blast", name: "Odd Blast", data: { range: "Self" }, textMarkdown: "Each creature in the area takes harm in a burst around you." });
    expect(fallback.provisional).toBe(true);
    expect(fallback.shape).toBe("emanation");
    expect(fallback.provisionalNotes).toMatch(/DM can correct/i);
  });
});

describe("class feature aim profiles", () => {
  it("reads Second Wind, Lay on Hands and a damaging feature from their text", () => {
    const sw = featureAimProfile({ name: "Second Wind", slug: "fighter-second-wind", text: "As a Bonus Action, you can use it to regain Hit Points equal to 1d10 plus your Fighter level.", level: 1 }, { classLevel: 5 });
    expect(sw).toMatchObject({ label: "Second Wind", kind: "self", cost: "bonus", heal: "1d10+5" });
    const hands = featureAimProfile({ name: "Lay On Hands", text: "Your blessed touch can heal wounds. With that pool, you can restore a total number of Hit Points equal to five times your Paladin level. You can touch a creature and draw from the pool." }, { classLevel: 3 });
    expect(hands).toMatchObject({ kind: "melee", rangeFt: 5, heal: "15" });
    const sneak = featureAimProfile({ name: "Sneak Attack", text: "Once per turn, you can deal an extra 1d6 damage to one creature you hit with an attack roll if you have Advantage." });
    expect(sneak).toMatchObject({ damage: "1d6" });
    expect(featureAimProfile({ name: "Extra Attack", text: "You can attack twice instead of once whenever you take the Attack action on your turn." })).toBeNull();
  });
});
