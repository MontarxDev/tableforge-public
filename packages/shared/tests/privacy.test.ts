import { describe, it, expect } from "vitest";
import { publicCombat, eventForViewer, viewForPlayer, withStatus, currentlyVisible, revealFromParty, templateCells, tokensInTemplate, emptyFog, type BattleMap, type MapToken } from "../src";

function blank(cols = 20, rows = 7): BattleMap {
  return {
    id: "m",
    campaignId: "c",
    name: "Test",
    biome: "dungeon",
    cols,
    rows,
    tiles: Array.from({ length: rows }, () => ".".repeat(cols)),
    fog: { enabled: true, mode: "los", revealed: emptyFog(cols, rows) },
    lightFt: 20,
    tokens: [],
    templates: [],
    version: 1,
  };
}
const tok = (o: Partial<MapToken>): MapToken => ({ id: o.name ?? "t", name: "t", kind: "pc", x: 0, y: 0, size: 1, ...o });

describe("publicCombat", () => {
  it("keeps party HP, turns foe HP into a status", () => {
    const s = publicCombat({
      id: "c",
      combatants: [
        { id: "p", name: "Mira", initiative: 10, hp: 20, maxHp: 27, isPc: true, conditions: [] },
        { id: "g", name: "Ogre", initiative: 5, hp: 20, maxHp: 59, isPc: false, conditions: ["prone"], monsterSlug: "ogre" },
        { id: "z", name: "Zombie", initiative: 1, hp: 0, maxHp: 22, isPc: false, conditions: [] },
      ],
    });
    expect(s.combatants[0]).toMatchObject({ hp: 20, maxHp: 27, hpState: "healthy" });
    expect(s.combatants[1].hp).toBeUndefined();
    expect(s.combatants[1].maxHp).toBeUndefined();
    expect(s.combatants[1]).toMatchObject({ hpState: "bloodied", conditions: ["prone"], monsterSlug: "ogre" });
    expect(s.combatants[2].hpState).toBe("down");
    expect(publicCombat(null)).toBeNull();
  });
});

describe("eventForViewer", () => {
  const me = { userId: "u", isDm: false };
  it("redacts secret tool results and hides DM-only events", () => {
    expect(eventForViewer({ kind: "tool_result", payload: { name: "move_token", args: { name: "Assassin", x: 1, y: 2 }, result: { ok: true, at: { x: 1, y: 2 } } } }, me)!.payload).toEqual({ name: "move_token", args: {}, result: { ok: true, redacted: true } });
    expect(eventForViewer({ kind: "tool_result", payload: { name: "lookup_spell", result: { name: "Fireball" } } }, me)!.payload.result.name).toBe("Fireball");
    expect(eventForViewer({ kind: "dm_note", payload: {} }, me)).toBeNull();
    expect(eventForViewer({ kind: "dm_note", payload: {} }, { userId: "d", isDm: true })).not.toBeNull();
  });
});

describe("line-of-sight fog: explored vs visible", () => {
  it("monsters show only while in sight; remembered squares stay explored", () => {
    const m = blank();
    // The PC first stands at x=2 and sees the goblin at x=5 (20 ft light).
    m.tokens = [tok({ name: "Mira", kind: "pc", x: 2, y: 3 }), tok({ name: "Goblin", kind: "monster", x: 5, y: 3, hp: 7, maxHp: 7 })];
    m.fog.revealed = revealFromParty(m);
    let pv = viewForPlayer(m);
    expect(pv.tokens.map((t) => t.name)).toEqual(["Mira", "Goblin"]);
    expect(pv.fog.visible?.[3][5]).toBe("1");
    // The PC walks far right; the goblin's square is now explored but out of sight.
    m.tokens[0] = { ...m.tokens[0], x: 17 };
    m.fog.revealed = revealFromParty(m);
    pv = viewForPlayer(m);
    expect(pv.fog.revealed[3][5]).toBe("1");
    expect(pv.fog.visible?.[3][5]).toBe("0");
    expect(pv.tokens.map((t) => t.name)).toEqual(["Mira"]);
    expect(pv.tiles[3][5]).toBe("."); // remembered terrain is still drawn (dimmed by the client)
    // The DM still sees everything, plus the party's current sight.
    const dm = withStatus(m);
    expect(dm.tokens).toHaveLength(2);
    expect(dm.fog.visible?.[3][17]).toBe("1");
  });

  it("walls block current sight; DM-reveal mode has no 'visible' layer", () => {
    const m = blank();
    m.tiles = m.tiles.map((r) => r.slice(0, 8) + "#" + r.slice(9));
    m.tokens = [tok({ name: "Mira", x: 6, y: 3 })];
    const vis = currentlyVisible(m)!;
    expect(vis[3][7]).toBe("1");
    expect(vis[3][10]).toBe("0");
    expect(currentlyVisible({ ...m, fog: { ...m.fog, mode: "dm" } })).toBeUndefined();
  });
});

describe("emanation templates", () => {
  it("surround the creature's space (not including it) and follow the token", () => {
    const m = blank(20, 20);
    m.fog.enabled = false;
    m.tokens = [tok({ id: "cleric", name: "Cleric", x: 5, y: 5 }), tok({ id: "ogre", name: "Ogre", kind: "monster", x: 7, y: 5, size: 2 }), tok({ id: "far", name: "Far", kind: "monster", x: 12, y: 5 })];
    const t = { id: "e", shape: "emanation" as const, sizeFt: 15, ox: 0, oy: 0, tokenId: "cleric" };
    const cells = templateCells(m, t);
    expect(cells).toHaveLength(7 * 7 - 1);
    expect(cells.some((c) => c.x === 5 && c.y === 5)).toBe(false);
    expect(tokensInTemplate(m, t).map((k) => k.name).sort()).toEqual(["Ogre"]);
    // Moves with its creature.
    m.tokens[0] = { ...m.tokens[0], x: 10 };
    expect(tokensInTemplate(m, t).map((k) => k.name).sort()).toEqual(["Far", "Ogre"]);
    // A Large creature's emanation is measured from the edge of its 2x2 space.
    const big = templateCells(m, { id: "b", shape: "emanation", sizeFt: 5, ox: 0, oy: 0, tokenId: "ogre" });
    expect(big).toHaveLength(4 * 4 - 4);
  });
});
