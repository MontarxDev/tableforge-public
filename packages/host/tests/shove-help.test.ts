import { describe, it, expect } from "vitest";
import { resolveShove, resolveHelp, canLand } from "../src/services/shove-help";
import type { BattleMap, MapToken } from "@tableforge/shared";

const tok = (over: Partial<MapToken>): MapToken => ({ id: "a", name: "A", kind: "pc", x: 0, y: 0, size: 1, ...over }) as MapToken;
const map = (tokens: MapToken[]): BattleMap =>
  ({ id: "m", campaignId: "c", name: "t", biome: "dungeon", cols: 12, rows: 8, tiles: Array.from({ length: 8 }, () => ".".repeat(12)), tokens, templates: [], fog: { enabled: false, revealed: [] }, version: 1 }) as BattleMap;

const high = () => 0.99; // nat 20
const low = () => 0; // nat 1

describe("resolveShove / resolveHelp", () => {
  const actor = tok({ id: "me", name: "Mira", kind: "pc", x: 2, y: 2 });
  const ogre = tok({ id: "ogre", name: "Ogre", kind: "monster", x: 3, y: 2, size: 2 });
  const gob = tok({ id: "gob", name: "Goblin", kind: "monster", x: 3, y: 2, size: 1 });
  const sheet = { abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 10, cha: 10 }, skills: ["Athletics"], proficiencyBonus: 3, level: 5 };

  it("2014: a high Athletics roll beats a low defense and can push or knock prone", () => {
    const m = map([actor, gob]);
    const push = resolveShove({ edition: "2014", rules: { shoveVsPassive: false }, map: m, actor, target: gob, actorSheet: sheet, targetSheet: { abilities: { str: 8, dex: 8 } }, choice: "push", strMod: 3, proficiencyBonus: 3, rng: high });
    expect(push.ok).toBe(true);
    if (push.ok) {
      expect(push.success).toBe(true);
      expect(push.dest).toEqual({ x: 4, y: 2 });
      expect(push.text).toMatch(/Athletics/);
    }
    const prone = resolveShove({ edition: "2014", rules: { shoveVsPassive: false }, map: m, actor, target: gob, actorSheet: sheet, targetSheet: { abilities: { str: 8, dex: 8 } }, choice: "prone", strMod: 3, proficiencyBonus: 3, rng: high });
    expect(prone.ok && prone.success && prone.effect === "prone").toBe(true);
    const fail = resolveShove({ edition: "2014", rules: { shoveVsPassive: false }, map: m, actor, target: gob, actorSheet: sheet, targetSheet: { abilities: { str: 20, dex: 20 }, skills: ["Athletics", "Acrobatics"], proficiencyBonus: 6 }, choice: "push", strMod: 3, proficiencyBonus: 3, rng: low });
    expect(fail.ok && "success" in fail && fail.success === false).toBe(true);
  });

  it("2024: the target makes a Strength or Dexterity save vs 8+STR+PB", () => {
    const m = map([actor, gob]);
    const dc = 8 + 3 + 3; // 14
    const failSave = resolveShove({ edition: "2024", rules: { shoveVsPassive: false }, map: m, actor, target: gob, actorSheet: sheet, targetSheet: { abilities: { str: 8, dex: 8 } }, choice: "prone", strMod: 3, proficiencyBonus: 3, rng: low });
    expect(failSave.ok && failSave.success && failSave.effect === "prone").toBe(true);
    if (failSave.ok) expect(failSave.text).toMatch(new RegExp(`DC ${dc}`));
    const made = resolveShove({ edition: "2024", rules: { shoveVsPassive: false }, map: m, actor, target: gob, actorSheet: sheet, targetSheet: { abilities: { str: 18, dex: 18 } }, choice: "push", strMod: 3, proficiencyBonus: 3, rng: high });
    expect(made.ok && "success" in made && made.success === false).toBe(true);
  });

  it("refuses a target more than one size larger, and won't push into a blocked square", () => {
    const wall = map([actor, ogre]);
    wall.tiles[2] = "....#.......";
    // ogre size 2 from medium shover is only one size larger — allowed. Use huge.
    const huge = tok({ id: "huge", name: "Giant", kind: "monster", x: 3, y: 2, size: 3 });
    const tooBig = resolveShove({ edition: "2014", rules: { shoveVsPassive: false }, map: map([actor, huge]), actor, target: huge, actorSheet: sheet, targetSheet: {}, choice: "push", strMod: 3, proficiencyBonus: 3, rng: high });
    expect(tooBig.ok).toBe(false);

    const blocked = tok({ id: "gob", name: "Goblin", kind: "monster", x: 3, y: 2, size: 1 });
    const m = map([actor, blocked]);
    m.tiles[2] = "....#......."; // dest (4,2) is a wall
    const r = resolveShove({ edition: "2014", rules: { shoveVsPassive: false }, map: m, actor, target: blocked, actorSheet: sheet, targetSheet: { abilities: { str: 8, dex: 8 } }, choice: "push", strMod: 3, proficiencyBonus: 3, rng: high });
    expect(r.ok && r.success && r.effect === "no room to push" && !r.dest).toBe(true);
    expect(canLand(m, { x: 4, y: 2 }, blocked.id)).toBe(false);
  });

  it("Help: Advantage on an ally, distract a foe, or stabilise a downed ally", () => {
    const ally = tok({ id: "brann", name: "Brann", kind: "pc", x: 3, y: 2, hp: 8, maxHp: 12 });
    const foe = tok({ id: "gob", name: "Goblin", kind: "monster", x: 3, y: 2, hp: 7, maxHp: 7 });
    const down = tok({ id: "brann", name: "Brann", kind: "pc", x: 3, y: 2, hp: 0, maxHp: 12 });
    const aid = resolveHelp({ rules: { helpRevives: false }, actor, target: ally, actorSheet: sheet });
    expect(aid.ok && aid.effect === "advantage" && aid.condition === "helped").toBe(true);
    const distract = resolveHelp({ rules: { helpRevives: false }, actor, target: foe, actorSheet: sheet });
    expect(distract.ok && distract.effect === "distract" && distract.condition === "distracted").toBe(true);
    const kit = resolveHelp({ rules: { helpRevives: false }, actor, target: down, actorSheet: sheet, healersKit: true });
    expect(kit.ok && kit.effect === "stabilize" && kit.hp === 0).toBe(true);
    const tactical = resolveHelp({ rules: { helpRevives: true }, actor, target: down, actorSheet: sheet });
    expect(tactical.ok && tactical.effect === "revive" && tactical.hp === 1).toBe(true);
    const med = resolveHelp({ rules: { helpRevives: false }, actor, target: down, actorSheet: { abilities: { wis: 16 }, skills: ["Medicine"], proficiencyBonus: 3 }, rng: high });
    expect(med.ok && med.effect === "stabilize").toBe(true);
  });
});
