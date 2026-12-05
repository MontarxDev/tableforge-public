import { describe, expect, it } from "vitest";
import { offlineSheet as O, offlinePlay as P } from "./index";

const seq = (...v: number[]) => { let i = 0; return () => (v[i++ % v.length] - 1) / 20 + 0.0001; }; // d20 faces
const lvl = (cls: string, to: number, opts: any = {}) => { let c = O.suggestNewCharacter(cls, { name: "T", ...opts }); for (let l = 2; l <= to; l++) c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, cls)); return P.ensureInventory(c); };

describe("rolls", () => {
  it("advantage keeps the higher, disadvantage the lower, both cancel", () => {
    expect(P.rollD20("x", 3, "advantage", [], seq(4, 17)).total).toBe(20);
    expect(P.rollD20("x", 3, "disadvantage", [], seq(4, 17)).total).toBe(7);
    const r = P.rollD20("x", 0, "advantage", [{ label: "Poisoned", kind: "dis" }], seq(4, 17));
    expect(r.mode).toBe("normal");
    expect(r.dice.length).toBe(1);
    expect(P.rollD20("x", 0, "normal", [], seq(20)).nat20).toBe(true);
  });
  it("crits double damage dice, not the modifier", () => {
    const r = P.rollDamage("Longsword", "1d8", 3, true, () => 0.999);
    expect(r.dice).toEqual([8, 8]);
    expect(r.total).toBe(19);
  });
  it("conditions and exhaustion give the SRD sources", () => {
    const c = { ...lvl("fighter", 1), conditions: ["poisoned"], exhaustion: 3 };
    expect(P.rollSources(c, "attack").map((s) => s.label)).toEqual(["Exhaustion 3", "Poisoned"]);
    expect(P.rollSources(c, "check").map((s) => s.kind)).toEqual(["dis", "dis"]);
    expect(P.autoFailSave({ ...c, conditions: ["stunned"] }, "dex")).toBe(true);
    expect(P.autoFailSave({ ...c, conditions: ["stunned"] }, "wis")).toBe(false);
  });
});

describe("HP and death saves", () => {
  it("temp HP absorbs first and doesn't stack", () => {
    let c: O.OfflineCharacter = { ...lvl("fighter", 1), currentHp: 12 };
    c = P.setTempHp(P.setTempHp(c, 5), 3);
    expect(c.tempHp).toBe(5);
    c = P.applyDamage(c, 7);
    expect([c.tempHp, c.currentHp]).toEqual([0, 10]);
  });
  it("0 HP → unconscious; damage at 0 = failed save (crit = 2); massive damage kills", () => {
    const base = lvl("wizard", 1);
    const max = O.deriveSheet(base).maxHp;
    let c = P.applyDamage({ ...base, currentHp: max }, max + 1);
    expect(c.currentHp).toBe(0);
    expect(c.conditions).toContain("unconscious");
    c = P.applyDamage(c, 1, { crit: true });
    expect(c.deathSaves!.fail).toBe(2);
    expect(P.applyDamage({ ...base, currentHp: 2 }, 2 + max).deathSaves!.dead).toBe(true);
  });
  it("death saves: 10+ success, 1 = two fails, 20 = 1 HP, 3 successes = stable", () => {
    let c: O.OfflineCharacter = { ...lvl("cleric", 1), currentHp: 0, deathSaves: { success: 0, fail: 0 } };
    c = P.deathSave(P.deathSave(P.deathSave(c, 10), 15), 12);
    expect(c.deathSaves!.stable).toBe(true);
    c = P.deathSave({ ...c, deathSaves: { success: 0, fail: 0 } }, 1);
    expect(c.deathSaves!.fail).toBe(2);
    expect(P.deathSave({ ...c, deathSaves: { success: 0, fail: 0 } }, 9).deathSaves!.fail).toBe(1);
    const up = P.deathSave(c, 20);
    expect(up.currentHp).toBe(1);
    expect(up.deathSaves).toEqual({ success: 0, fail: 0 });
  });
});

describe("rests, exhaustion, resources", () => {
  it("short rest spends hit dice (+CON, min 0), recovers short-rest features; long rest regains half the dice", () => {
    let c = lvl("fighter", 4);
    const d = O.deriveSheet(c);
    c = { ...c, currentHp: 1, uses: { "second-wind": 1, "action-surge": 1 } };
    const r = P.shortRest(c, [{ die: 10, roll: 5 }, { die: 10, roll: 1 }]);
    expect(r.healed).toBe(5 + d.mods.con + Math.max(0, 1 + d.mods.con));
    expect(r.c.hitDiceSpent).toEqual({ 10: 2 });
    expect(r.c.uses).toEqual({});
    expect(P.shortRest(c, [{ die: 10, roll: 11 }]).errors[0]).toMatch(/can't roll 11/);
    const spentAll = { ...c, hitDiceSpent: { 10: 4 } };
    expect(P.longRest(spentAll).hitDiceSpent).toEqual({ 10: 2 }); // half of 4
    expect(P.longRest({ ...lvl("wizard", 1), hitDiceSpent: { 6: 1 } }).hitDiceSpent).toEqual({}); // min 1
  });
  it("long rest: full HP, slots back, exhaustion −1", () => {
    const c = { ...lvl("wizard", 3), currentHp: 1, slotsUsed: [2, 1], exhaustion: 2 };
    const n = P.longRest(c);
    expect(n.currentHp).toBe(O.deriveSheet(c).maxHp);
    expect(n.slotsUsed).toEqual([]);
    expect(n.exhaustion).toBe(1);
  });
  it("exhaustion 2 halves speed, 4 halves max HP, 5 = speed 0", () => {
    const c = lvl("fighter", 2);
    expect(P.derivePlay({ ...c, exhaustion: 2 }).effectiveSpeed).toBe(15);
    expect(P.derivePlay({ ...c, exhaustion: 4 }).effectiveMaxHp).toBe(Math.floor(O.deriveSheet(c).maxHp / 2));
    expect(P.derivePlay({ ...c, exhaustion: 5 }).effectiveSpeed).toBe(0);
  });
  it("feature uses follow the SRD tables", () => {
    const f = P.resources(lvl("fighter", 17));
    expect(f.find((r) => r.key === "action-surge")!.max).toBe(2);
    expect(f.find((r) => r.key === "indomitable")!.max).toBe(3);
    expect(P.resources(lvl("monk", 5)).find((r) => r.key === "ki")!.max).toBe(5);
    expect(P.resources(lvl("bard", 4)).find((r) => r.key === "bardic-inspiration")!.recharge).toBe("long");
    expect(P.resources(lvl("bard", 5)).find((r) => r.key === "bardic-inspiration")!.recharge).toBe("short");
    expect(P.resources(lvl("barbarian", 6)).find((r) => r.key === "rage")!.max).toBe(4);
    expect(P.resources(lvl("paladin", 3)).find((r) => r.key === "lay-on-hands")!.max).toBe(15);
    expect(P.resources(lvl("sorcerer", 5)).find((r) => r.key === "sorcery-points")!.max).toBe(5);
    expect(P.resources(lvl("cleric", 6)).find((r) => r.key === "channel-divinity")!.max).toBe(2);
  });
  it("slots can't be overspent", () => {
    let c: any = lvl("wizard", 1);
    c = P.spendSlot(c, 1); c = P.spendSlot(c, 1);
    expect(P.spendSlot(c, 1)).toBeNull();
  });
});

describe("inventory", () => {
  it("equipping armor/shield updates AC; only one suit of armor; proficiency checked", () => {
    let c = O.suggestNewCharacter("fighter", { name: "T" });
    c = { ...c, inventory: [P.itemFromSrd("Chain Mail"), P.itemFromSrd("Shield"), P.itemFromSrd("Leather Armor"), P.itemFromSrd("Longsword")] };
    const id = (n: string) => c.inventory!.find((i) => i.name === n)!.id;
    const base = O.deriveSheet(c).ac;
    c = P.setEquipped(c, id("Chain Mail"), true).c;
    c = P.setEquipped(c, id("Shield"), true).c;
    const def = c.classes[0].featureChoices?.["fighter-fighting-style"]?.[0] === "fighter-fighting-style-defense" ? 1 : 0;
    expect(O.deriveSheet(c).ac).toBe(16 + 2 + def);
    c = P.setEquipped(c, id("Leather Armor"), true).c;
    expect(c.inventory!.find((i) => i.name === "Chain Mail")!.equipped).toBe(false);
    expect(base).toBe(10 + O.deriveSheet(c).mods.dex);
    const w = { ...O.suggestNewCharacter("wizard", { name: "W" }), inventory: [P.itemFromSrd("Plate Armor")] };
    expect(P.setEquipped(w, w.inventory[0].id, true).errors[0]).toMatch(/heavy/);
  });
  it("weapon attacks come from equipped weapons; +1 bonus applies", () => {
    let c: O.OfflineCharacter = { ...O.suggestNewCharacter("fighter", { name: "T" }), inventory: [{ ...P.itemFromSrd("Longsword"), name: "Longsword, +1", bonus: { attack: 1, damage: 1 } }] };
    expect(O.deriveSheet(c).attacks).toEqual([]);
    c = P.setEquipped(c, c.inventory![0].id, true).c;
    const d = O.deriveSheet(c);
    expect(d.attacks[0].bonus).toBe(d.mods.str + 2 + 1);
    expect(d.attacks[0].damageMod).toBe(d.mods.str + 1);
  });
  it("attunement max 3, only items that need it", () => {
    let c: O.OfflineCharacter = { ...O.suggestNewCharacter("wizard", { name: "W" }), inventory: ["Ring of Protection", "Cloak of Protection", "Wand of Magic Missiles", "Amulet of Health", "Bag of Holding"].map((n) => P.itemFromSrd(n)) };
    const ids = c.inventory!.map((i) => i.id);
    expect(c.inventory![0].requiresAttunement).toBe(true);
    expect(P.setAttuned(c, ids[4], true).errors[0]).toMatch(/doesn't require/);
    for (const i of [0, 1, 3]) c = P.setAttuned(c, ids[i], true).c;
    expect(P.derivePlay(c).attuned).toBe(3);
    const wand = c.inventory!.find((i) => i.name === "Wand of Magic Missiles")!;
    expect(wand.requiresAttunement).toBe(false);
  });
  it("weight + carrying capacity (STR × 15), variant encumbrance, coin weight", () => {
    const c = { ...O.suggestNewCharacter("wizard", { name: "W", base: { str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 10 } }), race: "elf", subrace: "high-elf", raceCantrip: "fire-bolt" } as any;
    c.inventory = [{ ...P.itemFromSrd("Chain Mail") }]; // 55 lb
    c.coins = { cp: 0, sp: 0, ep: 0, gp: 500, pp: 0 }; // 10 lb
    const d = P.derivePlay(c);
    expect(d.weight.total).toBe(65);
    expect(d.weight.capacity).toBe(120);
    expect(d.weight.status).toBe("ok");
    const v = P.derivePlay({ ...c, variantEncumbrance: true });
    expect(v.weight.status).toBe("encumbered"); // > 5 × 8, ≤ 10 × 8
    expect(v.effectiveSpeed).toBe(20);
    c.inventory.push(P.itemFromSrd("Chain Mail"));
    expect(P.derivePlay({ ...c, variantEncumbrance: true }).weight.status).toBe("heavily");
  });
});

describe("files + DM sync", () => {
  it("export/import round-trip validates", () => {
    const c = lvl("rogue", 5);
    expect(P.importFile(P.exportFile(c)).c).toEqual(c);
    const bad = JSON.parse(P.exportFile(c)); bad.character.base.str = 30;
    expect(P.importFile(JSON.stringify(bad)).errors.length).toBeGreaterThan(0);
  });
  it("loot from the game lands in the inventory; DM HP + conditions win; removed loot leaves", () => {
    const c = lvl("fighter", 2);
    const m = P.mergeFromHost(c, { currentHp: 3, conditions: ["poisoned"], inventory: [{ slug: "potion-of-healing", name: "Potion of Healing", qty: 2 }] });
    expect(m.currentHp).toBe(3);
    expect(m.conditions).toEqual(["poisoned"]);
    expect(m.inventory!.find((i) => i.name === "Potion of Healing")!.qty).toBe(2);
    const m2 = P.mergeFromHost(m, { inventory: [] });
    expect(m2.inventory!.some((i) => i.name === "Potion of Healing")).toBe(false);
    expect(m2.inventory!.length).toBe(c.inventory!.length);
    expect(P.hostMirror(m).maxHp).toBe(O.deriveSheet(c).maxHp);
  });
});

describe("1.1.1 fixes", () => {
  it("every class starts with its weapons equipped (no more Unarmed-only Actions)", () => {
    for (const k of Object.keys(O.srd.classes)) {
      const c = O.suggestNewCharacter(k, { name: "T" });
      const e = O.startingEquipment(k, c.background, []);
      const ch = P.ensureInventory({ ...c, equipment: e.items, inventory: undefined } as any);
      const d = O.deriveSheet(ch);
      expect(d.attacks.length, k).toBeGreaterThan(0);
      expect(ch.inventory!.some((i) => i.ref?.kind === "custom" && /^(light|crossbow)$/i.test(i.name)), k).toBe(false);
    }
    expect(O.startingEquipment("fighter", "soldier", [0, 0, 0, 0]).items).toContain("Longsword"); // unpicked "any martial weapon"
    expect(O.startingEquipment("cleric", "acolyte", []).items).toContain("Crossbow, light");
  });
  it("repairs 1.1.0 saves: rejoins a split light crossbow and equips carried weapons", () => {
    const c = O.suggestNewCharacter("fighter", { name: "T" });
    const legacy: any = { ...c, inventory: [P.itemFromSrd("Chain Mail"), P.itemFromSrd("Crossbow"), P.itemFromSrd("light"), P.itemFromSrd("Longsword")] };
    const fixed = P.ensureInventory(legacy);
    expect(fixed.inventory!.map((i) => i.name)).toEqual(["Chain Mail", "Crossbow, light", "Longsword"]);
    expect(O.deriveSheet(fixed).attacks.map((a) => a.name)).toEqual(expect.arrayContaining(["Crossbow, light", "Longsword"]));
  });
  it("pullFromGame: HP, conditions, slots, loot and DM-granted levels flow back to the phone", () => {
    const local = { ...lvl("wizard", 3), link: { origin: "https://x.trycloudflare.com", campaignId: "c", characterId: "h1" } };
    const inGame = { ...local, slotsUsed: [2, 1], currentHp: 9 };
    const host = { level: 5, offlineSheet: inGame, currentHp: 4, conditions: ["poisoned"], inventory: [{ slug: "unidentified-0", name: "Unidentified wondrous item", qty: 1, identified: false }], coins: { gp: 42 } };
    const { c, changed } = P.pullFromGame(local, host, "2026-10-25T12:00:00.000Z");
    expect(c.currentHp).toBe(4);
    expect(c.conditions).toEqual(["poisoned"]);
    expect(c.slotsUsed).toEqual([2, 1]);
    expect(c.inventory!.some((i) => i.name === "Unidentified wondrous item")).toBe(true);
    expect(c.coins!.gp).toBe(42);
    expect(c.pendingLevelUps).toBe(2);
    expect(c.link!.syncedAt).toBe("2026-10-25T12:00:00.000Z");
    expect(changed).toEqual(expect.arrayContaining(["HP", "conditions", "spell slots", "items", "2 levels to spend"]));
    expect(O.validateCharacter(c)).toEqual([]);
    const up = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "wizard"));
    expect(up.pendingLevelUps).toBe(1);
    // Nothing new: no changes reported, and the owed level survives a second pull.
    const again = P.pullFromGame(c, host);
    expect(again.changed).toEqual([]);
    expect(again.c.pendingLevelUps).toBe(2);
    // A foreign/invalid host copy never replaces the phone's choices.
    expect(P.pullFromGame(local, { offlineSheet: { id: "other" }, currentHp: 1 }).c.classes).toEqual(local.classes);
  });
  it("advantage really rolls two d20s and keeps the higher", () => {
    const r = P.rollD20("Attack", 5, "advantage", [], seq(3, 18));
    expect(r.dice).toEqual([3, 18]);
    expect(r.kept).toBe(18);
    expect(r.total).toBe(23);
    const lo = P.rollD20("Attack", 5, "advantage", [], seq(18, 3));
    expect(lo.kept).toBe(18);
  });
});
describe("1.1.2 fixes", () => {
  it("ammunition weighs per piece (SRD: 20 bolts or arrows are 1.5 / 1 lb)", () => {
    expect(P.itemFromSrd("20 × Crossbow bolt").weight * 20).toBeCloseTo(1.5);
    expect(P.itemFromSrd("20 × Arrow").weight * 20).toBeCloseTo(1);
    const c = O.suggestNewCharacter("fighter", { name: "T" });
    const old: any = { ...c, inventory: [{ ...P.itemFromSrd("20 × Crossbow bolt"), weight: 1.5, equipped: false }, { ...P.itemFromSrd("Longsword"), equipped: true }] };
    expect(P.ensureInventory(old).inventory![0].weight * 20).toBeCloseTo(1.5);
  });
});
