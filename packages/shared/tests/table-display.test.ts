import { describe, expect, it } from "vitest";
import { buildTableDisplay, messageForTableDisplay, tableImageUrl } from "../src/table-display";

const secretSheet = {
  classSlug: "wizard",
  level: 5,
  currentHp: 17,
  maxHp: 27,
  gold: 918273,
  coins: { cp: 0, sp: 0, ep: 0, gp: 918273, pp: 0 },
  inventory: [{ slug: "cursed-ring", name: "SENTINEL-RING", qty: 1 }],
  spells: ["fireball"],
  abilities: { int: 18 },
  conditions: ["poisoned", "invisible"],
  secretConditions: ["invisible"],
  ac: 12,
};

describe("table display payload", () => {
  it("keeps the map-facing whitelist and drops secrets", () => {
    const out = buildTableDisplay({
      campaign: { id: "c1", name: "Candlekeep" },
      party: [{ id: "pc", name: "Mira", sheet: secretSheet }],
      combat: {
        id: "fight",
        sessionId: "sess",
        round: 2,
        turnIndex: 1,
        status: "active",
        notes: "SENTINEL-DM-NOTE",
        combatants: [
          { id: "pc", name: "Mira", initiative: 15, hp: 17, maxHp: 27, isPc: true, conditions: ["poisoned", "invisible"], used: { notes: ["SENTINEL-AMBUSH-NOTE"] } },
          { id: "gob", name: "Goblin", initiative: 12, hp: 6, maxHp: 13, isPc: false, conditions: [], intent: "SENTINEL-INTENT", ac: 15 },
          { id: "veil", name: "SENTINEL-VEILED", initiative: 18, hp: 2, maxHp: 11, isPc: false, conditions: ["invisible"] },
        ],
      },
      hiddenTokens: [{ id: "tok", name: "SENTINEL-VEILED", hidden: true, combatantId: "veil" }],
      reveal: { kind: "handout", title: "Oak", body: "Meet at the oak.", imageUrl: "/api/art/x.webp" },
    });
    const raw = JSON.stringify(out);
    expect(raw).not.toContain("SENTINEL");
    expect(raw).not.toContain("918273");
    expect(raw).not.toContain("fireball");
    expect(raw).not.toContain("invisible");
    expect(raw).not.toContain('"gold"');
    expect(raw).not.toContain('"inventory"');
    expect(raw).not.toContain('"hp":6');
    expect(raw).not.toContain("sess");
    expect(out.party[0].conditions).toEqual(["poisoned"]);
    expect(out.party[0].hp).toBe(17);
    expect(out.party[0].maxHp).toBe(27);
    expect(out.combat?.combatants.map((c) => c.name)).toEqual(["Mira", "Goblin"]);
    expect(out.combat?.turnIndex).toBe(1);
    const gob = out.combat?.combatants.find((c) => c.name === "Goblin");
    expect(gob?.hp).toBeUndefined();
    expect(gob?.hpState).toBe("bloodied");
    expect(out.reveal).toEqual({ kind: "handout", title: "Oak", body: "Meet at the oak.", imageUrl: "/api/art/x.webp" });
  });

  it("display stream messages are pokes with no body", () => {
    const combat = messageForTableDisplay({
      type: "combat",
      state: { combatants: [{ name: "Ogre", hp: 10, maxHp: 59, notes: "SENTINEL-NOTE" }] },
    });
    expect(combat).toEqual({ type: "combat" });
    expect(JSON.stringify(combat)).not.toContain("Ogre");
    expect(JSON.stringify(combat)).not.toContain("SENTINEL");
    expect(messageForTableDisplay({ type: "event", event: { kind: "dm_whisper", payload: { text: "SENTINEL-WHISPER" } } })).toBeNull();
    expect(messageForTableDisplay({ type: "stream", text: "The door opens on a secret passage.", audience: "dm" })).toBeNull();
    expect(messageForTableDisplay({ type: "lookahead", plan: { secret: "SENTINEL" } })).toBeNull();
    expect(messageForTableDisplay({ type: "simultaneous", state: { intents: [{ summary: "SENTINEL-INTENT" }] } })).toBeNull();
    expect(messageForTableDisplay({ type: "fx", fx: [{ text: "-12" }] })).toBeNull();
    expect(messageForTableDisplay({ type: "reveal", body: "SENTINEL" })).toEqual({ type: "reveal" });
    expect(messageForTableDisplay({ type: "battlemap", reason: "secret door at 3,4" })).toEqual({ type: "battlemap" });
  });

  it("rejects off-host image urls", () => {
    expect(tableImageUrl("/api/art/portraits/human-fighter.webp")).toBe("/api/art/portraits/human-fighter.webp");
    expect(tableImageUrl("https://evil.example/x.png")).toBeNull();
    expect(tableImageUrl("/api/../secrets")).toBeNull();
  });
});
