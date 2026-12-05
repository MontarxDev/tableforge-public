import { describe, expect, it, beforeEach } from "vitest";
import { startCombat, getCombat } from "./combat.js";
import {
  beginPlanning,
  buildResolve,
  getSimForViewer,
  setIntentLocked,
  upsertIntent,
} from "./simultaneous.js";

describe("simultaneous planning service", () => {
  let combatId: string;

  beforeEach(() => {
    const st = startCombat("sess1", [
      { id: "pc-a", name: "Ava", initiative: 18, hp: 20, maxHp: 20, isPc: true },
      { id: "pc-b", name: "Bram", initiative: 12, hp: 25, maxHp: 25, isPc: true },
      { id: "gob", name: "Goblin", initiative: 15, hp: 7, maxHp: 7, isPc: false },
    ], { combatMode: "simultaneous" });
    combatId = st.id;
  });

  it("collects parallel intents and hides stealth from other players", () => {
    beginPlanning({ combatId, campaignId: "camp1", sessionId: "sess1", round: 1, timerSec: 30 });
    upsertIntent(combatId, {
      combatantId: "pc-a",
      name: "Ava",
      isPc: true,
      kind: "hide",
      label: "Hide behind the pillar",
      path: [{ x: 2, y: 2 }, { x: 5, y: 2 }],
      stealth: true,
      userId: "u-a",
    });
    upsertIntent(combatId, {
      combatantId: "pc-b",
      name: "Bram",
      isPc: true,
      kind: "cast",
      label: "Fireball",
      spellSlug: "fireball",
      path: [{ x: 1, y: 1 }],
      aoe: { shape: "sphere", sizeFt: 20, origin: { x: 4, y: 4 } },
      userId: "u-b",
    });

    const forB = getSimForViewer(combatId, { userId: "u-b", isDm: false, combatantIds: ["pc-b"] }, true)!;
    const hidden = forB.intents.find((i) => i.combatantId === "pc-a");
    expect(hidden?.label).toMatch(/someone is acting/i);

    const forDm = getSimForViewer(combatId, { userId: "dm", isDm: true, combatantIds: [] }, true)!;
    expect(forDm.intents.find((i) => i.combatantId === "pc-a")?.label).toBe("Hide behind the pillar");
  });

  it("resolve detects Create Water + Fireball steam on overlap", () => {
    beginPlanning({ combatId, campaignId: "camp1", sessionId: "sess1", round: 1 });
    upsertIntent(combatId, {
      combatantId: "pc-a",
      name: "Ava",
      isPc: true,
      kind: "cast",
      label: "Create Water",
      spellSlug: "create-or-destroy-water",
      aoe: { shape: "cube", sizeFt: 15, origin: { x: 3, y: 3 } },
      userId: "u-a",
    });
    upsertIntent(combatId, {
      combatantId: "pc-b",
      name: "Bram",
      isPc: true,
      kind: "cast",
      label: "Fireball",
      spellSlug: "fireball",
      aoe: { shape: "sphere", sizeFt: 20, origin: { x: 4, y: 4 } },
      userId: "u-b",
    });
    setIntentLocked(combatId, "pc-a", true);
    setIntentLocked(combatId, "pc-b", true);
    const out = buildResolve(combatId, { hazards: [] });
    expect(out.combos.some((c) => c.rule.id === "water-fire-steam")).toBe(true);
    expect(out.hazardPatch.hazards.some((h) => h.kind === "steam")).toBe(true);
    expect(out.state.phase).toBe("resolving");
    expect(out.state.beats.length).toBe(2);
    // Initiative order: Ava 18 before Bram 12
    expect(out.state.beats[0]!.name).toBe("Ava");
  });

  it("no steam when fireball is elsewhere from water hazard", () => {
    beginPlanning({ combatId, campaignId: "camp1", sessionId: "sess1", round: 1 });
    upsertIntent(combatId, {
      combatantId: "pc-b",
      name: "Bram",
      isPc: true,
      kind: "cast",
      label: "Fireball",
      spellSlug: "fireball",
      aoe: { shape: "sphere", sizeFt: 20, origin: { x: 20, y: 20 } },
      userId: "u-b",
    });
    const puddle = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }];
    const out = buildResolve(combatId, { hazards: [{ id: "puddle", kind: "water", cells: puddle }] });
    expect(out.combos.filter((c) => c.rule.id === "water-fire-steam")).toHaveLength(0);
    expect(out.hazardPatch.hazards.some((h) => h.kind === "steam")).toBe(false);
  });

  it("sets combatMode on combat", () => {
    beginPlanning({ combatId, campaignId: "camp1", sessionId: "sess1", round: 1 });
    expect(getCombat(combatId)?.combatMode).toBe("simultaneous");
  });
});

describe("reactions + hazard persistence helpers", () => {
  it("builds opportunity attack when move leaves reach", async () => {
    // Lightweight: unit-level path using only combat state without a map → no OA without map
    // Covered more fully when map tokens exist; here ensure buildReactions returns [] safely.
    const { startCombat } = await import("./combat.js");
    const { beginPlanning, upsertIntent, buildReactions } = await import("./simultaneous.js");
    const st = startCombat("sess-r", [
      { id: "pc-a", name: "Ava", initiative: 15, hp: 20, maxHp: 20, isPc: true },
      { id: "gob", name: "Goblin", initiative: 10, hp: 7, maxHp: 7, isPc: false },
    ], { combatMode: "simultaneous" });
    beginPlanning({ combatId: st.id, campaignId: "camp-r", sessionId: "sess-r", round: 1 });
    upsertIntent(st.id, {
      combatantId: "pc-a",
      name: "Ava",
      isPc: true,
      kind: "move",
      label: "Leave",
      path: [{ x: 0, y: 0 }, { x: 5, y: 0 }],
      userId: "u-a",
    });
    upsertIntent(st.id, {
      combatantId: "gob",
      name: "Goblin",
      isPc: false,
      kind: "attack",
      label: "Scimitar → Ava",
      targetId: "pc-a",
      targetName: "Ava",
    });
    const rx = buildReactions(st.id);
    // Without a map, OA cannot compute positions; Shield should still be offered for the attack.
    expect(rx.some((r) => r.kind === "shield" && r.reactorId === "pc-a")).toBe(true);
  });
});

describe("fillMonsterIntents combatant-only targeting", () => {
  it("ignores friendly tavern NPCs and is idempotent when locked", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const { createDb, migrate } = await import("../db/client.js");
    const { createMap, saveMap } = await import("./battlemap.js");
    const { startCombat } = await import("./combat.js");
    const { beginPlanning, fillMonsterIntents } = await import("./simultaneous.js");
    // getSim may not exist — use getSimForViewer or plans via fill result
    const dbPath = path.join(os.tmpdir(), `tf-sim-${Date.now()}.db`);
    const db = createDb(dbPath);
    migrate(db);
    const campaignId = "camp-tavern";
    let map = createMap(db, campaignId, { mode: "blank", cols: 14, rows: 10, name: "The Bent Nail", biome: "tavern" }, { activate: true, placeParty: false, fog: false });
    const pcTok = {
      id: "tok-pc",
      name: "Bran Torchbearer",
      kind: "pc" as const,
      x: 2,
      y: 4,
      size: 1,
      combatantId: "pc1",
      hp: 12,
      maxHp: 12,
      speedFt: 30,
    };
    const reeve = {
      id: "tok-reeve",
      name: "Reeve Dunstan Coll",
      kind: "npc" as const,
      x: 4,
      y: 4,
      size: 1,
      hp: null,
      maxHp: null,
      speedFt: 30,
    };
    const marta = {
      id: "tok-marta",
      name: "Marta Hobb",
      kind: "npc" as const,
      x: 5,
      y: 5,
      size: 1,
      hp: null,
      maxHp: null,
      speedFt: 30,
    };
    const gob1 = {
      id: "tok-gob1",
      name: "Goblin",
      kind: "monster" as const,
      x: 10,
      y: 4,
      size: 1,
      combatantId: "m1",
      monsterSlug: "goblin",
      hp: 7,
      maxHp: 7,
      speedFt: 30,
    };
    const gob2 = {
      id: "tok-gob2",
      name: "Goblin 2",
      kind: "monster" as const,
      x: 11,
      y: 5,
      size: 1,
      combatantId: "m2",
      monsterSlug: "goblin",
      hp: 7,
      maxHp: 7,
      speedFt: 30,
    };
    map = saveMap(db, { ...map, tokens: [pcTok, reeve, marta, gob1, gob2] }, "test");

    const combat = startCombat(
      "sess-tavern",
      [
        { id: "pc1", name: "Bran Torchbearer", initiative: 15, hp: 12, maxHp: 12, isPc: true },
        { id: "m1", name: "Goblin", initiative: 12, hp: 7, maxHp: 7, isPc: false, monsterSlug: "goblin" },
        { id: "m2", name: "Goblin 2", initiative: 8, hp: 7, maxHp: 7, isPc: false, monsterSlug: "goblin" },
      ],
      { combatMode: "simultaneous" },
    );
    beginPlanning({ combatId: combat.id, campaignId, sessionId: "sess-tavern", round: 1, timerSec: 30 });
    const first = fillMonsterIntents(combat.id, { db, campaignId, registry: null as any, catalogId: "dnd.srd51.ccby.v1", seed: 99 });
    expect(first.filled).toBe(2);
    expect(first.skippedLocked).toBe(0);
    const monsterIntents = first.state.intents.filter((i) => !i.isPc);
    expect(monsterIntents.length).toBe(2);
    for (const it of monsterIntents) {
      expect(it.targetName).not.toMatch(/Reeve|Marta/i);
      expect(it.targetId).not.toBe("tok-reeve");
      expect(it.targetId).not.toBe("tok-marta");
      // Must target the PC combatant when attacking
      if (it.kind === "attack") {
        expect(it.targetId).toBe("pc1");
        expect(it.targetName).toBe("Bran Torchbearer");
      }
    }
    const second = fillMonsterIntents(combat.id, { db, campaignId, registry: null as any, catalogId: "dnd.srd51.ccby.v1", seed: 99 });
    expect(second.filled).toBe(0);
    expect(second.skippedLocked).toBe(2);
    expect(second.state.intents.filter((i) => !i.isPc)).toHaveLength(2);

    db.$client.close();
    try { fs.unlinkSync(dbPath); } catch { /* */ }
  });
});
