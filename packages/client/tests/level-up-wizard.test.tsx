import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LevelUpWizard } from "../src/components/growth/LevelUpWizard";
import { RuleHelpProvider } from "../src/components/rules/RuleHelp";
import { buildLinkEntries, createLinker } from "@tableforge/shared";

const linker = createLinker(buildLinkEntries({ conditions: [], spells: [], items: [] }));

const view = {
  name: "Durek",
  plan: {
    classSlug: "fighter",
    className: "Fighter",
    isNewClass: false,
    prereqs: { ok: true, missing: [] },
    fromLevel: 2,
    toLevel: 3,
    classLevel: 3,
    hitDie: 10,
    conMod: 2,
    hpAverage: 6,
    hpMax: 10,
    bonusHpPerLevel: 0,
    proficiencyBonus: 2,
    proficiencyBonusUp: false,
    features: [{ name: "Improved Critical", text: "Your weapon attacks score a Critical Hit on a roll of 19 or 20.", source: "Champion", level: 3 }],
    subclass: {
      required: true,
      current: null,
      options: [
        { slug: "champion", name: "Champion", summary: "A warrior who scores a Critical Hit more often." },
        { slug: "eldritch-knight", name: "Eldritch Knight", summary: "A fighter who weaves Evocation spells into their attacks." },
      ],
    },
    asi: null,
    fightingStyle: null,
    expertise: null,
    multiclassGains: [],
    multiclassSkill: null,
    slotsBefore: {},
    notes: [],
  },
  recommend: {
    choices: { classSlug: "fighter", hp: { method: "average" }, subclassSlug: "champion" },
    reasons: { hp: "Take the average (6) — a steady gain, recommended while you're learning.", subclass: "Champion is a solid first subclass — you can still pick a different one." },
  },
  classOptions: [{ slug: "fighter", name: "Fighter", hitDie: 10, current: 2, ok: true, missing: [], primaryAbility: ["str", "dex"], primaryAbilityText: "Strength or Dexterity" }],
  classes: [{ slug: "fighter", level: 2 }],
  pendingLevels: 1,
  abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 8 },
  skills: [],
  feats: [],
  fightingStyleFeats: [],
  pendingRoll: null,
  spells: null,
};

describe("level-up wizard: recommended picks and keyword previews", () => {
  it("shows recommended average HP, a use-recommended button, and Back before confirm", () => {
    const html = renderToStaticMarkup(
      <RuleHelpProvider catalogId="test" linker={linker}>
        <LevelUpWizard open characterId="c1" catalogId="test" initialView={view} onClose={() => {}} />
      </RuleHelpProvider>,
    );
    expect(html).toContain("Take 6");
    expect(html).toContain("Recommended");
    expect(html).toContain("lu-use-recommended");
    expect(html).toContain("Use recommended picks");
    expect(html).toContain("Back");
  });
});

describe("Gilded Tome level-up ceremony", () => {
  it("is a full-screen ceremony with a step ladder, you-gain list, hero plate, and named Next", () => {
    const html = renderToStaticMarkup(
      <RuleHelpProvider catalogId="test" linker={linker}>
        <LevelUpWizard open characterId="c1" catalogId="test" initialView={view} onClose={() => {}} />
      </RuleHelpProvider>,
    );
    expect(html).toContain("lu-ceremony");
    expect(html).toContain("Level Up");
    expect(html).toContain("You gain");
    expect(html).toContain("lu-hero-stage");
    expect(html).toContain("lu-step-blurb");
    expect(html).toMatch(/Next: /);
  });
});
