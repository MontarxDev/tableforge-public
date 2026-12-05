import { describe, it, expect } from "vitest";
import { aimPreview, clampAimPoint, formatAimHarm, helpAimProfile, jumpDistances, pointGapFt, reachableCells, shoveAimProfile, spellAimProfile, turnResources, weaponAimProfile, movePreview } from "./aim";
import type { BattleMap, MapToken } from "./battlemap";

function map(cols = 40, rows = 40, tokens: Partial<MapToken>[] = [], tiles?: string[]): BattleMap {
  return { id: "m", campaignId: "c", name: "t", biome: "dungeon", cols, rows, tiles: tiles ?? Array.from({ length: rows }, () => ".".repeat(cols)), tokens: tokens.map((t, i) => ({ id: `t${i}`, name: `T${i}`, kind: "monster", x: 0, y: 0, size: 1, ...t })) as MapToken[], templates: [], fog: { enabled: false, revealed: [] }, version: 1 } as any;
}
const fireball = { slug: "fireball", name: "Fireball", data: { range: "150 feet", level: 3, castingTime: "Action" }, textMarkdown: "A bright streak flashes from you to a point you choose within range and then blossoms with a low roar into a fiery explosion. Each creature in a 20-foot-radius Sphere centered on that point makes a Dexterity saving throw, taking 8d6 Fire damage on a failed save or half as much damage on a successful one." };
const burningHands = { slug: "burning-hands", name: "Burning Hands", data: { range: "Self", level: 1 }, textMarkdown: "A thin sheet of flames shoots forth from you. Each creature in a 15-foot Cone makes a Dexterity saving throw, taking 3d6 Fire damage on a failed save or half as much damage on a successful one." };
const lightning = { slug: "lightning-bolt", name: "Lightning Bolt", data: { range: "Self", level: 3 }, textMarkdown: "A stroke of lightning forming a 100-foot-long, 5-foot-wide Line blasts out from you in a direction you choose. Each creature in the Line makes a Dexterity saving throw." };

describe("aim profiles", () => {
  it("reads spell shapes, ranges and saves", () => {
    expect(spellAimProfile(fireball, { saveDc: 15 })).toMatchObject({ kind: "area", shape: "sphere", sizeFt: 20, rangeFt: 150, save: { ability: "dex", dc: 15 }, cost: "action", damage: "8d6", damageType: "fire", halfOnSave: true });
    expect(spellAimProfile(burningHands)).toMatchObject({ kind: "area", shape: "cone", sizeFt: 15, rangeFt: 0, selfOrigin: true });
    expect(spellAimProfile(lightning)).toMatchObject({ shape: "line", sizeFt: 100, widthFt: 5, selfOrigin: true });
    expect(spellAimProfile({ slug: "fire-bolt", name: "Fire Bolt", data: { range: "120 feet", attackType: "ranged" } })).toMatchObject({ kind: "single", rangeFt: 120, attack: true });
    expect(spellAimProfile({ slug: "cure-wounds", name: "Cure Wounds", data: { range: "Touch" } })).toMatchObject({ kind: "melee", rangeFt: 5 });
  });
  it("reads weapons: reach, ranged normal/long, thrown", () => {
    expect(weaponAimProfile({ name: "Longsword", data: { weaponRange: "melee", properties: ["versatile"] } })).toMatchObject({ kind: "melee", rangeFt: 5 });
    expect(weaponAimProfile({ name: "Glaive", data: { weaponRange: "melee", properties: ["heavy", "reach"] } })).toMatchObject({ kind: "melee", rangeFt: 10 });
    expect(weaponAimProfile({ name: "Longbow", data: { weaponRange: "ranged", range: { normal: 150, long: 600 } } })).toMatchObject({ kind: "ranged", rangeFt: 150, longFt: 600 });
    expect(weaponAimProfile({ name: "Dagger", data: { weaponRange: "melee", throwRange: { normal: 20, long: 60 } } }, { thrown: true })).toMatchObject({ kind: "ranged", rangeFt: 20, longFt: 60 });
    expect(weaponAimProfile({ name: "Longsword", data: { weaponRange: "melee" } }, { damage: "1d8+3", damageType: "slashing" })).toMatchObject({ damage: "1d8+3", damageType: "slashing" });
  });
  it("reads expected damage, the average, and half-on-save from spell data (including imported structured fields)", () => {
    const fb = spellAimProfile(fireball, { saveDc: 15 });
    expect(formatAimHarm(fb)).toBe("8d6 fire (avg 28; half on a save)");
    expect(spellAimProfile(burningHands).damage).toBe("3d6");
    expect(formatAimHarm(spellAimProfile(burningHands))).toBe("3d6 fire (avg 10.5; half on a save)");
    const bolt = { slug: "fire-bolt", name: "Fire Bolt", data: { range: "120 feet", attackType: "ranged", level: 0, damageAtCharacterLevel: { "1": "1d10", "5": "2d10" }, damageType: "fire" }, textMarkdown: "You hurl a mote of fire. Make a ranged spell attack. On a hit, the target takes 1d10 Fire damage." };
    expect(spellAimProfile(bolt, { casterLevel: 1 })).toMatchObject({ damage: "1d10", damageType: "fire", halfOnSave: false, attack: true });
    expect(spellAimProfile(bolt, { casterLevel: 5 }).damage).toBe("2d10");
    const imported = { slug: "imported-burst", name: "Imported Burst", data: { range: "60 feet", level: 2, areaOfEffect: { type: "cube", size: 15 }, save: { ability: "con" }, damageAtSlotLevel: { "2": "4d6" }, damageType: "lightning" }, textMarkdown: "Each creature in the area makes a Constitution saving throw, taking the damage on a failed save or half as much damage on a successful one." };
    expect(spellAimProfile(imported, { saveDc: 13 })).toMatchObject({ kind: "area", shape: "cube", sizeFt: 15, rangeFt: 60, damage: "4d6", damageType: "lightning", halfOnSave: true, save: { ability: "con", dc: 13 } });
  });
});

describe("aim preview", () => {
  const caster = { id: "me", name: "Wren", kind: "pc", x: 2, y: 2, size: 1 } as MapToken;
  it("fireball: 20-ft sphere, can't be dragged past 150 ft, counts creatures and flags allies", () => {
    const m = map(80, 80, [caster, { name: "Goblin 1", x: 20, y: 20 }, { name: "Goblin 2", x: 22, y: 21 }, { name: "Brann", kind: "pc", x: 18, y: 19 }, { name: "Far", x: 60, y: 60 }]);
    const p = aimPreview(m, m.tokens[0], spellAimProfile(fireball, { saveDc: 14 }), { x: 21, y: 21 });
    expect(p.clamped).toBe(false);
    expect(p.affected.map((a) => a.name).sort()).toEqual(["Brann", "Goblin 1", "Goblin 2"]);
    expect(p.summary).toMatch(/3 creatures \(1 ally!\) · 8d6 fire \(avg 28; half on a save\) · DEX save DC 14/);
    const far = aimPreview(m, m.tokens[0], spellAimProfile(fireball), { x: 70, y: 70 });
    expect(far.clamped).toBe(true);
    expect(pointGapFt(caster, far.point)).toBeLessThanOrEqual(150);
    expect(far.affected.map((a) => a.name)).not.toContain("Far");
  });
  it("burning hands: 15-ft cone from the caster toward the drag", () => {
    const m = map(20, 20, [caster, { name: "A", x: 4, y: 2 }, { name: "B", x: 5, y: 3 }, { name: "Behind", x: 0, y: 2 }]);
    const p = aimPreview(m, m.tokens[0], spellAimProfile(burningHands), { x: 10, y: 2.5 });
    expect(p.template?.shape).toBe("cone");
    expect(p.affected.map((a) => a.name).sort()).toEqual(["A", "B"]);
  });
  it("weapons: melee reach, ranged long-range Disadvantage, out of range", () => {
    const m = map(200, 10, [caster, { name: "Adjacent", x: 3, y: 2 }, { name: "Near", x: 30, y: 2 }, { name: "Long", x: 100, y: 2 }, { name: "Way", x: 150, y: 2 }]);
    const sword = weaponAimProfile({ name: "Longsword", data: { weaponRange: "melee", properties: [] } }, { damage: "1d8+3", damageType: "slashing" });
    expect(aimPreview(m, m.tokens[0], sword, { x: 3.5, y: 2.5 })).toMatchObject({ ok: true, band: "normal" });
    expect(aimPreview(m, m.tokens[0], sword, { x: 3.5, y: 2.5 }).summary).toMatch(/1d8\+3 slashing \(avg 7\.5\)/);
    expect(aimPreview(m, m.tokens[0], sword, { x: 30.5, y: 2.5 })).toMatchObject({ ok: false, band: "out" });
    const bow = weaponAimProfile({ name: "Longbow", data: { weaponRange: "ranged", range: { normal: 150, long: 600 } } });
    expect(aimPreview(m, m.tokens[0], bow, { x: 30.5, y: 2.5 }).band).toBe("normal");
    const lr = aimPreview(m, m.tokens[0], bow, { x: 100.5, y: 2.5 });
    expect(lr.band).toBe("long");
    expect(lr.summary).toMatch(/Disadvantage/);
  });
  it("flags a target behind a wall as no line of sight, even when it is in range", () => {
    const tiles = Array.from({ length: 10 }, (_, y) => (y === 2 ? ".#........" : ".".repeat(10)));
    const shooter = { id: "me", name: "Wren", kind: "pc", x: 0, y: 2, size: 1 } as MapToken;
    const m = map(10, 10, [shooter, { name: "Goblin", x: 3, y: 2 }], tiles);
    const bow = weaponAimProfile({ name: "Longbow", data: { weaponRange: "ranged", range: { normal: 150, long: 600 } } });
    const p = aimPreview(m, m.tokens[0], bow, { x: 3.5, y: 2.5 });
    expect(p).toMatchObject({ ok: false, hasLos: false, band: "normal" });
    expect(p.reason).toMatch(/No line of sight/i);
  });
  it("clampAimPoint keeps a point inside the range", () => {
    const r = clampAimPoint(caster, { x: 100, y: 2 }, 30);
    expect(r.clamped).toBe(true);
    expect(pointGapFt(caster, r.point)).toBeLessThanOrEqual(30);
  });
});

describe("movement", () => {
  it("reachable area honours speed, walls, difficult terrain and enemies", () => {
    const tiles = Array.from({ length: 12 }, (_, y) => (y === 5 ? "....#######." : y === 2 ? "..,,,,,,,,.." : "............"));
    const me = { id: "me", name: "Me", kind: "pc", x: 0, y: 0, size: 1 } as MapToken;
    const m = map(12, 12, [me, { name: "Ogre", x: 1, y: 1 }], tiles);
    const r = reachableCells(m, m.tokens[0], 30);
    expect(r.get("6,0")).toBe(30);
    expect(r.has("7,0")).toBe(false);
    expect(r.has("1,1")).toBe(false); // can't end on the ogre
    // Difficult row 2 costs double.
    expect(r.get("2,2")).toBeGreaterThan(10);
    const mv = movePreview(m, m.tokens[0], { x: 3, y: 0 }, 30);
    expect(mv).toMatchObject({ ok: true, costFt: 15, leftAfterFt: 15 });
    expect(movePreview(m, m.tokens[0], { x: 9, y: 0 }, 30).ok).toBe(false);
  });
  it("jump distances per SRD (Strength score / 3 + mod; half standing)", () => {
    expect(jumpDistances(16)).toMatchObject({ runLongFt: 16, standLongFt: 8, runHighFt: 6, standHighFt: 3 });
    expect(jumpDistances(8)).toMatchObject({ runLongFt: 8, standLongFt: 4, runHighFt: 2, standHighFt: 1 });
  });
  it("turn resources: movement with Dash, economy, slots, AC", () => {
    const combat: any = { id: "c", status: "active", round: 1, turnIndex: 0, combatants: [{ id: "pc1", name: "Wren", isPc: true, hp: 10, maxHp: 10, initiative: 10, conditions: [], used: { action: 1 } }] };
    const r = turnResources({ combat, combatantId: "pc1", token: { id: "t", name: "Wren", kind: "pc", x: 0, y: 0, size: 1, speedFt: 30, movedFt: 20, dashFt: 30 } as any, sheet: { ac: 13, abilities: { str: 10 } }, spellSlots: { max: { "1": 4, "2": 2 }, left: { "1": 1, "2": 2 } } });
    expect(r).toMatchObject({ isTurn: true, leftFt: 40, action: { left: 0, max: 1 }, bonus: { left: 1 }, ac: 13, slots: [{ level: 1, left: 1, max: 4 }, { level: 2, left: 2, max: 2 }] });
  });
});


describe("hit and save chance on the aim preview", () => {
  const caster = { id: "me", name: "Wren", kind: "pc", x: 2, y: 2, size: 1 } as MapToken;
  it("omits a hit percentage when AC or the attack bonus is missing, and still mentions long-range Disadvantage", () => {
    const m = map(200, 10, [caster, { name: "Adjacent", x: 3, y: 2, ac: 15 }, { name: "Long", x: 100, y: 2 }]);
    const sword = weaponAimProfile({ name: "Longsword", data: { weaponRange: "melee" } }, { damage: "1d8+3", damageType: "slashing" });
    // Sword profile has no attackBonus, even with a known AC.
    expect(aimPreview(m, m.tokens[0], sword, { x: 3.5, y: 2.5 }).summary).not.toMatch(/% to hit/);
    const bow = { ...weaponAimProfile({ name: "Longbow", data: { weaponRange: "ranged", range: { normal: 150, long: 600 } } }), attackBonus: 5 };
    const lr = aimPreview(m, m.tokens[0], bow, { x: 100.5, y: 2.5 });
    expect(lr.band).toBe("long");
    expect(lr.summary).toMatch(/Disadvantage/);
    expect(lr.summary).not.toMatch(/% to hit/);
  });
  it("shows the chance to hit, with Advantage, Disadvantage, cover, and a nearby foe", () => {
    const gob = { name: "Goblin", kind: "monster" as const, x: 3, y: 2, ac: 15 };
    const m = map(40, 10, [caster, gob]);
    const sword = { ...weaponAimProfile({ name: "Longsword", data: { weaponRange: "melee" } }), attackBonus: 5, attack: true };
    const hit = aimPreview(m, m.tokens[0], sword, { x: 3.5, y: 2.5 });
    expect(hit.summary).toMatch(/55% to hit/);
    expect(hit.odds).toMatchObject({ chance: 0.55, kind: "attack" });

    const proneMap = map(40, 10, [caster, { ...gob, conditions: ["prone"] }]);
    expect(aimPreview(proneMap, proneMap.tokens[0], sword, { x: 3.5, y: 2.5 }).summary).toMatch(/80% to hit \(Advantage\)/);

    const bow = { ...weaponAimProfile({ name: "Longbow", data: { weaponRange: "ranged", range: { normal: 150, long: 600 } } }), attackBonus: 5, attack: true };
    // Caster at (0,2), target at (8,2), crate in between at (4,2).
    const shooter = { id: "me", name: "Wren", kind: "pc", x: 0, y: 2, size: 1 } as MapToken;
    const between = {
      ...map(40, 10, [shooter, { name: "Goblin", kind: "monster", x: 8, y: 2, ac: 15 }]),
      world: { props: [{ id: "crate", name: "Crate", kind: "crate", x: 4, y: 2, cells: [{ x: 4, y: 2 }], cover: "half", state: "intact" }] },
    } as unknown as BattleMap;
    expect(aimPreview(between, between.tokens[0], bow, { x: 8.5, y: 2.5 }).summary).toMatch(/45% to hit \(half cover\)/);
    const near = map(200, 10, [caster, { name: "Near", kind: "monster", x: 16, y: 2, ac: 15 }]);
    const nearHit = aimPreview(near, near.tokens[0], bow, { x: 16.5, y: 2.5 });
    expect(nearHit.band).toBe("normal");
    expect(nearHit.summary).toMatch(/55% to hit/);

    const long = map(200, 10, [caster, { name: "Long", kind: "monster", x: 40, y: 2, ac: 15 }]);
    const lr = aimPreview(long, long.tokens[0], bow, { x: 40.5, y: 2.5 });
    expect(lr.band).toBe("long");
    expect(lr.summary).toMatch(/30% to hit \(Disadvantage\)/);

    const flanked = map(20, 10, [caster, { name: "Target", kind: "monster", x: 8, y: 2, ac: 15 }, { name: "Adjacent foe", kind: "monster", x: 2, y: 3 }]);
    expect(aimPreview(flanked, flanked.tokens[0], bow, { x: 8.5, y: 2.5 }).summary).toMatch(/30% to hit \(Disadvantage\)/);

    const cancelled = map(40, 10, [{ ...caster, conditions: ["poisoned"] }, { name: "Goblin", kind: "monster", x: 3, y: 2, ac: 15, conditions: ["prone"] }]);
    const melee = aimPreview(cancelled, cancelled.tokens[0], sword, { x: 3.5, y: 2.5 });
    // Prone (melee Advantage) cancels Poisoned (Disadvantage) → a straight 55%.
    expect(melee.summary).toMatch(/55% to hit/);
    expect(melee.summary).not.toMatch(/Advantage|Disadvantage/);
  });
  it("shows the chance each target fails a save, and leaves it off when bonuses are unknown", () => {
    const known = map(80, 80, [
      caster,
      { name: "Goblin 1", x: 20, y: 20, saveBonuses: { dex: 2 } },
      { name: "Goblin 2", x: 22, y: 21, saveBonuses: { dex: -1 } },
      { name: "Brann", kind: "pc", x: 18, y: 19, saveBonuses: { dex: 4 } },
    ]);
    const p = aimPreview(known, known.tokens[0], spellAimProfile(fireball, { saveDc: 14 }), { x: 21, y: 21 });
    // DC 14: +2 → 55% fail, -1 → 70% fail, +4 → 45% fail → 45–70% fail
    expect(p.summary).toMatch(/DEX save DC 14 \(45–70% fail\)/);
    expect(p.affected.find((a) => a.name === "Goblin 1")?.odds?.label).toMatch(/Goblin 1 55% fail DC 14/);
    const unknown = map(80, 80, [caster, { name: "Goblin 1", x: 20, y: 20 }, { name: "Goblin 2", x: 22, y: 21 }]);
    const u = aimPreview(unknown, unknown.tokens[0], spellAimProfile(fireball, { saveDc: 14 }), { x: 21, y: 21 });
    expect(u.summary).toMatch(/DEX save DC 14/);
    expect(u.summary).not.toMatch(/% fail/);
  });
  it("carries a spell attack bonus on the profile", () => {
    expect(spellAimProfile({ slug: "fire-bolt", name: "Fire Bolt", data: { range: "120 feet", attackType: "ranged" } }, { attackBonus: 7 }).attackBonus).toBe(7);
  });
});

describe("shove and help aim profiles", () => {
  const caster = { id: "me", name: "Wren", kind: "pc", x: 2, y: 2, size: 1 } as MapToken;
  it("is a 5-foot melee aim and names the 2014 contest or the 2024 save", () => {
    const c = shoveAimProfile({ edition: "2014" });
    expect(c).toMatchObject({ special: "shove", kind: "melee", rangeFt: 5, cost: "action" });
    expect(c.note).toMatch(/Athletics contest/);
    expect(shoveAimProfile({ edition: "2024", saveDc: 15 }).note).toMatch(/DC 15/);
    const m = map(10, 10, [caster, { name: "Goblin", kind: "monster", x: 3, y: 2 }]);
    const p = aimPreview(m, m.tokens[0], c, { x: 3.5, y: 2.5 });
    expect(p.ok).toBe(true);
    expect(p.summary).toMatch(/Athletics contest/);
    expect(p.summary).not.toMatch(/% to hit/);
    const help = aimPreview(m, m.tokens[0], helpAimProfile(), { x: 3.5, y: 2.5 });
    expect(help.ok).toBe(true);
    expect(help.summary).toMatch(/Advantage/);
  });
});
