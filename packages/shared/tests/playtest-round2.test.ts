import { describe, it, expect } from "vitest";
import { viewForPlayer, eventForViewer, spellMechanics, spellAimProfile, INTERNAL_EVENT_KINDS, type BattleMap, type MapToken } from "../src/index";

function map(rows: string[], extra: Partial<BattleMap> = {}): BattleMap {
  return { id: "m", campaignId: "c", name: "t", biome: "plain", cols: rows[0].length, rows: rows.length, tiles: rows, fog: { enabled: true, mode: "los", revealed: rows.map((r) => "1".repeat(r.length)) }, lightFt: 0, lighting: "underground", tokens: [], templates: [], version: 1, seed: 42, ...extra } as BattleMap;
}
const tok = (id: string, kind: MapToken["kind"], x: number, y: number, more: Partial<MapToken> = {}): MapToken => ({ id, name: id, kind, x, y, size: 1, hp: 10, maxHp: 10, ...more });

describe("playtest round 2 (shared)", () => {
  it("a foe in the fight stays on a player's map out of sight, flagged unseen (the rat in the dark)", () => {
    const rows = Array.from({ length: 6 }, () => "............");
    const pc = tok("pip", "pc", 1, 2, { ownerUserId: "u" });
    const rat = tok("rat", "monster", 9, 2, { combatantId: "c-rat" });
    const lurker = tok("lurker", "monster", 9, 4);
    const sneak = tok("sneak", "monster", 8, 4, { combatantId: "c-sneak", hidden: true });
    const v = viewForPlayer(map(rows, { tokens: [pc, rat, lurker, sneak] }), { userId: "u" });
    const r = v.tokens.find((t) => t.id === "rat");
    expect(r?.unseen).toBe(true);
    expect(r?.hp).toBeUndefined();
    expect(v.tokens.some((t) => t.id === "lurker")).toBe(false); // not fighting, not seen
    expect(v.tokens.some((t) => t.id === "sneak")).toBe(false); // hidden stays hidden
  });

  it("engine bookkeeping events are DM-only", () => {
    for (const kind of INTERNAL_EVENT_KINDS) {
      expect(eventForViewer({ kind, payload: {} }, { userId: "p", isDm: false })).toBeNull();
      expect(eventForViewer({ kind, payload: {} }, { userId: "d", isDm: true })).not.toBeNull();
    }
    expect(eventForViewer({ kind: "assistant_message", payload: { text: "hi" } }, { userId: "p", isDm: false })).not.toBeNull();
  });

  it("Light has no save unless the object is held or worn by a hostile creature (C11)", () => {
    const light = {
      slug: "light",
      name: "Light",
      data: { level: 0, range: "Touch", castingTime: "1 action", save: { ability: "dex", onSuccess: "none" } },
      textMarkdown: "You touch one object that is no larger than 10 feet in any dimension. Until the spell ends, the object sheds bright light in a 20-foot radius.\n\nIf you target an object held or worn by a hostile creature, that creature must succeed on a dexterity saving throw to avoid the spell.",
    } as any;
    expect(spellMechanics(light).save).toBeNull();
    expect(spellAimProfile(light, {} as any).save).toBeNull();
    const sacred = { slug: "sacred-flame", name: "Sacred Flame", data: { level: 0, range: "60 feet", castingTime: "1 action" }, textMarkdown: "The target must succeed on a Dexterity saving throw or take 1d8 radiant damage." } as any;
    expect(spellMechanics(sacred).save).toBe("dex");
  });
});
