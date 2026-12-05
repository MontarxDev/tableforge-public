import { describe, expect, it } from "vitest";
import { planTurn, type BattleMap, type MapToken } from "./index.js";

function tok(partial: Partial<MapToken> & Pick<MapToken, "id" | "name" | "kind" | "x" | "y">): MapToken {
  return { size: 1, hp: 10, maxHp: 10, speedFt: 30, ...partial };
}

function blankMap(tokens: MapToken[]): BattleMap {
  const cols = 12;
  const rows = 8;
  return {
    id: "m1",
    campaignId: "c1",
    name: "Tavern",
    biome: "tavern",
    cols,
    rows,
    tiles: Array.from({ length: rows }, () => ".".repeat(cols)),
    tokens,
    templates: [],
    fog: { enabled: false, mode: "los", revealed: Array.from({ length: rows }, () => "1".repeat(cols)) },
    version: 1,
    updatedAt: new Date().toISOString(),
    seed: 42,
    lightFt: 20,
    lighting: "indoor",
  } as BattleMap;
}

const profile = () => ({ reachFt: 5, rangedFt: 80, meleeName: "Scimitar", rangedName: "Shortbow", speedFt: 30 });

describe("planTurn combat foe filter", () => {
  it("without foeTokenIds does not auto-target scene NPCs", () => {
    const pc = tok({ id: "pc-tok", name: "Bran", kind: "pc", x: 2, y: 2 });
    const npc = tok({ id: "reeve", name: "Reeve Dunstan Coll", kind: "npc", x: 3, y: 2, hp: null, maxHp: null });
    const gob = tok({ id: "gob-tok", name: "Goblin", kind: "monster", x: 6, y: 2, monsterSlug: "goblin" });
    const m = blankMap([pc, npc, gob]);
    const plan = planTurn(m, null, gob.id, { profile, seed: 1 });
    expect(plan.target?.id).toBe(pc.id);
    expect(plan.target?.name).not.toMatch(/Reeve|Marta/i);
  });

  it("with foeTokenIds only attacks listed combatant tokens", () => {
    const pc = tok({ id: "pc-tok", name: "Bran", kind: "pc", x: 2, y: 2, combatantId: "pc1" });
    const npc = tok({ id: "marta", name: "Marta Hobb", kind: "npc", x: 4, y: 3, hp: null, maxHp: null });
    const gob = tok({ id: "gob-tok", name: "Goblin", kind: "monster", x: 7, y: 2, monsterSlug: "goblin", combatantId: "m1" });
    const m = blankMap([pc, npc, gob]);
    const plan = planTurn(m, null, gob.id, { profile, seed: 7, foeTokenIds: [pc.id] });
    expect(plan.target?.id).toBe(pc.id);
    const bad = planTurn(m, null, gob.id, { profile, seed: 7, foeTokenIds: [] });
    expect(bad.intent).toBe("hold");
    expect(bad.target).toBeFalsy();
  });
});
