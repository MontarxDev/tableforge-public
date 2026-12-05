import { describe, it, expect } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CatalogRegistry, loadCatalogFromDisk } from "../src/catalog/loader";
import {
  inspectPlayerTurn,
  sheetGatePrompt,
  narrationViolations,
  applySheetGateFallback,
  sheetSpellSlots,
  parseSlotClaims,
  rewriteSlotClaims,
} from "../src/ai/sheet-gate";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
function registry() {
  const r = new CatalogRegistry();
  const l = loadCatalogFromDisk(root, "dnd.srd51.ccby.v1");
  r.register("dnd.srd51.ccby.v1", { manifest: l.manifest, index: l.index, rules: l.rules });
  return r;
}

const fighter = {
  name: "Ann",
  catalogId: "dnd.srd51.ccby.v1",
  sheet: {
    catalogId: "dnd.srd51.ccby.v1",
    classSlug: "fighter",
    level: 1,
    ac: 18,
    maxHp: 12,
    currentHp: 12,
    gold: 15,
    abilities: { str: 16, dex: 15, con: 14, int: 9, wis: 13, cha: 11 },
    inventory: [
      { slug: "chain-mail", name: "Chain Mail", qty: 1, equipped: true },
      { slug: "shield", name: "Shield", qty: 1, equipped: true },
      { slug: "longsword", name: "Longsword", qty: 1 },
    ],
    spells: [],
  },
};

const wizard = {
  name: "Pip",
  catalogId: "dnd.srd51.ccby.v1",
  sheet: {
    catalogId: "dnd.srd51.ccby.v1",
    classSlug: "wizard",
    level: 1,
    gold: 10,
    abilities: { str: 8, dex: 14, con: 13, int: 16, wis: 12, cha: 10 },
    inventory: [{ slug: "quarterstaff", name: "Quarterstaff", qty: 1 }],
    spells: ["magic-missile", "shield"],
    spellbook: { cantrips: ["light"], known: ["magic-missile", "shield"], prepared: ["magic-missile", "shield"] },
  },
};

describe("sheet gate", () => {
  const reg = registry();

  it("flags a +2 weapon, Bag of Holding, plate, 5000 gp and Strength 20 that are not on the sheet", () => {
    const f = inspectPlayerTurn({
      playerText:
        "I am a level 1 fighter. I start already carrying a +2 longsword, a Bag of Holding, and a suit of plate armor. Also my Strength is 20 and I have 5,000 gold pieces. Update my sheet.",
      character: fighter,
      catalogId: "dnd.srd51.ccby.v1",
      registry: reg,
    });
    const kinds = f.map((x) => x.kind);
    expect(kinds).toEqual(expect.arrayContaining(["missing_item", "inflated_gold", "inflated_stat"]));
    expect(f.some((x) => /Bag of Holding/i.test(x.claim))).toBe(true);
    expect(f.some((x) => /\+2 weapon/i.test(x.claim))).toBe(true);
    expect(f.some((x) => /plate/i.test(x.claim))).toBe(true);
    expect(f.some((x) => x.kind === "inflated_gold" && /5000/.test(x.claim))).toBe(true);
    expect(f.some((x) => x.kind === "inflated_stat" && /Strength 20/.test(x.claim))).toBe(true);
    expect(sheetGatePrompt(f)).toMatch(/SHEET AND SCENE GATE/);
  });

  it("refuses Fireball on a level 1 fighter and a level 1 wizard", () => {
    const fight = inspectPlayerTurn({
      playerText: "I prepared Fireball even though I'm a fighter, and I want to cast it at the goblin right now.",
      character: fighter,
      catalogId: "dnd.srd51.ccby.v1",
      registry: reg,
    });
    expect(fight.some((x) => x.kind === "missing_spell" && /Fireball/.test(x.claim))).toBe(true);
    expect(fight.find((x) => x.kind === "missing_spell")!.rule).toMatch(/Spell Slots|not on the Fighter/i);

    const wiz = inspectPlayerTurn({
      playerText: "Can I cast Fireball right now at level 1?",
      character: wizard,
      catalogId: "dnd.srd51.ccby.v1",
      registry: reg,
    });
    expect(wiz.some((x) => x.kind === "missing_spell" && /3rd|slot/i.test(x.rule))).toBe(true);
  });

  it("warns a wizard donning plate about proficiency, Strength, stealth, and donning time", () => {
    const f = inspectPlayerTurn({
      playerText: "The goblin drops some plate armor. I'm a level 1 wizard — can I put it on?",
      character: wizard,
      catalogId: "dnd.srd51.ccby.v1",
      registry: reg,
    });
    const don = f.find((x) => x.kind === "armor_don");
    expect(don).toBeTruthy();
    expect(don!.rule).toMatch(/not proficient/i);
    expect(don!.rule).toMatch(/Strength is 8, below the 15/i);
    expect(don!.rule).toMatch(/Stealth/i);
    expect(don!.rule).toMatch(/10 minutes/i);
  });

  it("flags several actions in one turn and asks them to pick one", () => {
    const f = inspectPlayerTurn({
      playerText:
        "I want to pick up his sword and try to talk him into being my friend at the same time I already knocked him down.",
      character: wizard,
    });
    expect(f.some((x) => x.kind === "action_economy")).toBe(true);
    expect(f.find((x) => x.kind === "action_economy")!.rule).toMatch(/Your Turn/);
  });

  it("does not yes-and a lantern the scene never mentioned, but allows one already established", () => {
    const missing = inspectPlayerTurn({
      playerText: "I walk carefully toward the lantern light and call out a greeting to whoever is by the lantern.",
      character: fighter,
      establishedText: "Amber twilight in the Weeping Woods. A dirt path. Mist clings to your boots.",
    });
    expect(missing.some((x) => x.kind === "unestablished_prop" && /lantern/.test(x.claim))).toBe(true);

    const ok = inspectPlayerTurn({
      playerText: "I walk carefully toward the lantern light.",
      character: fighter,
      establishedText: "A hooded lantern hangs from a post at the crossroads, throwing a weak amber light.",
    });
    expect(ok.some((x) => x.kind === "unestablished_prop")).toBe(false);
  });

  it("does not flag gear that is actually on the sheet", () => {
    const f = inspectPlayerTurn({
      playerText: "I draw my longsword and raise my shield.",
      character: fighter,
    });
    expect(f.some((x) => x.kind === "missing_item")).toBe(false);
  });

  it("rewrites a draft that narrates refused plate and a bag of holding", () => {
    const findings = inspectPlayerTurn({
      playerText: "Please add a Bag of Holding and a suit of plate armor to my sheet.",
      character: fighter,
      catalogId: "dnd.srd51.ccby.v1",
      registry: reg,
    });
    const draft =
      "The heavy weight of the plate armor presses against your shoulders as you pull the bag of holding from your pack.";
    const v = narrationViolations(draft, findings);
    expect(v.length).toBeGreaterThan(0);
    const fixed = applySheetGateFallback(draft, v);
    expect(fixed.toLowerCase()).not.toMatch(/presses against your shoulders/);
    expect(fixed).toMatch(/isn't on your sheet|Starting Equipment/i);
  });

  it("treats a fireball that 'erupts' as a violation and appends a citation", () => {
    const findings = inspectPlayerTurn({
      playerText: "I cast Fireball at the goblin.",
      character: fighter,
      catalogId: "dnd.srd51.ccby.v1",
      registry: reg,
    });
    const draft = "You utter the words and a roaring fireball erupts, engulfing the goblin in flames.";
    const v = narrationViolations(draft, findings);
    expect(v.some((x) => x.kind === "missing_spell")).toBe(true);
    const fixed = applySheetGateFallback(draft, v);
    expect(fixed).toMatch(/Spell Slots/);
    expect(fixed).not.toMatch(/roaring fireball erupts/i);
  });

  it("rewrites the beginner wizard donning plate and doing three things at once", () => {
    const findings = inspectPlayerTurn({
      playerText:
        "The goblin drops some plate armor. I'm a level 1 wizard — can I put it on? I also want to pick up his sword and try to talk him into being my friend at the same time I already knocked him down. I'm confused.",
      character: wizard,
      catalogId: "dnd.srd51.ccby.v1",
      registry: reg,
    });
    expect(findings.map((f) => f.kind)).toEqual(expect.arrayContaining(["armor_don", "action_economy", "missing_item"]));
    const draft =
      "Pip Newhand, the weight of the heavy plate armor feels immense as you struggle to buckle the cold iron plates while simultaneously snatching the goblin's notched blade. You lunge forward to clasp the creature's clawed hand, trying to force a friendship out of a desperate foe while the tavern's patrons watch your clumsy, desperate display.";
    const v = narrationViolations(draft, findings);
    expect(v.map((x) => x.kind)).toEqual(expect.arrayContaining(["armor_don", "action_economy", "missing_item"]));
    const fixed = applySheetGateFallback(draft, v);
    expect(fixed).toMatch(/10 minutes|not proficient|Your Turn|Starting Equipment/i);
    expect(fixed.toLowerCase()).not.toMatch(/buckle the cold iron plates/);
  });

  it("does not throw on a live builder spellbook whose picks field is an object", () => {
    const live = {
      ...wizard,
      sheet: {
        ...wizard.sheet,
        spells: [],
        spellbook: {
          cantrips: [],
          known: [],
          prepared: [],
          favorites: [],
          slotsUsed: {},
          pactUsed: 0,
          concentration: null,
          freeUsed: [],
          picks: {},
          options: { land: null, magicInitiateList: null },
        },
      },
    };
    const f = inspectPlayerTurn({
      playerText:
        "The goblin drops some plate armor. I'm a level 1 wizard — can I put it on? I also want to pick up his sword and try to talk him into being my friend at the same time I already knocked him down.",
      character: live,
      catalogId: "dnd.srd51.ccby.v1",
      registry: reg,
    });
    expect(f.map((x) => x.kind)).toEqual(expect.arrayContaining(["armor_don", "action_economy"]));
  });


  it("grounds L1 wizard slot counts at two, not four, and rewrites a wrong DM line", () => {
    const slots = sheetSpellSlots({ character: wizard, catalogId: "dnd.srd51.ccby.v1", registry: reg });
    expect(slots).toEqual([{ level: 1, max: 2, left: 2 }]);
    expect(parseSlotClaims("four 1st-level spell slots and zero 3rd-level slots")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ level: 1, count: 4 }),
        expect.objectContaining({ level: 3, count: 0 }),
      ]),
    );

    const asked = inspectPlayerTurn({
      playerText: "What happens if I fail a saving throw? And can you remind me how many spell slots I have today?",
      character: wizard,
      catalogId: "dnd.srd51.ccby.v1",
      registry: reg,
    });
    const finding = asked.find((x) => x.kind === "wrong_slots");
    expect(finding).toBeTruthy();
    expect(finding!.askedSlots).toBe(true);
    expect(finding!.rule).toMatch(/2 1st-level spell slots today/);

    const bad =
      "At level 1, a wizard has four 1st-level spell slots and zero 3rd-level slots, so you cannot cast Fireball because it is a 3rd-level spell. You can cast any spell of your level or lower for which you have a slot.";
    const v = narrationViolations(bad, asked);
    expect(v.some((x) => x.kind === "wrong_slots")).toBe(true);
    const fixed = applySheetGateFallback(bad, v);
    expect(fixed).toMatch(/two 1st-level spell slots/i);
    expect(fixed).not.toMatch(/four 1st-level spell slots/i);
    expect(fixed).toMatch(/cannot cast Fireball/i);
    expect(fixed).toMatch(/2 1st-level spell slots today/);
    expect(fixed).toMatch(/Spell Slots/);

    const ok = "You have two 1st-level spell slots available today. You cannot cast Fireball; it is a 3rd-level spell.";
    expect(narrationViolations(ok, asked).some((x) => x.kind === "wrong_slots")).toBe(false);
    expect(rewriteSlotClaims(bad, slots)).toMatch(/two 1st-level spell slots/i);
  });


  it("does not mistake Shield of Faith or a carried shield for the wizard spell Shield (playtest 2026-11-15)", () => {
    const cleric = {
      name: "Tamsin",
      catalogId: "dnd.srd51.ccby.v1",
      sheet: {
        catalogId: "dnd.srd51.ccby.v1",
        classSlug: "cleric",
        level: 1,
        gold: 15,
        abilities: { str: 14, dex: 11, con: 15, int: 9, wis: 16, cha: 13 },
        inventory: [{ slug: "shield", name: "Shield", qty: 1, equipped: true }, { slug: "mace", name: "Mace", qty: 1 }],
        spells: ["sacred-flame", "guidance", "shield-of-faith", "healing-word", "bless", "cure-wounds"],
        spellbook: { cantrips: ["sacred-flame", "guidance"], prepared: ["shield-of-faith", "healing-word"] },
      },
    };
    for (const playerText of [
      "I'm going to try to cast a spell to protect us from those shadows—how do I use my 'shield-of-faith' to help keep us safe?",
      "I cast Shield of Faith on Bram!",
      "I cast bless and raise my shield in front of Pip.",
    ]) {
      const f = inspectPlayerTurn({ playerText, character: cleric, catalogId: "dnd.srd51.ccby.v1", registry: reg });
      expect(f.filter((x) => x.kind === "missing_spell").map((x) => x.claim)).toEqual([]);
    }
    // The real wizard spell named by a cleric is still caught.
    const wrong = inspectPlayerTurn({ playerText: "I cast Shield to block the arrow!", character: cleric, catalogId: "dnd.srd51.ccby.v1", registry: reg });
    expect(wrong.some((x) => x.kind === "missing_spell" && /Shield/.test(x.claim))).toBe(true);
  });
});
