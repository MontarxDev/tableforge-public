import { describe, expect, it } from "vitest";
import { conditionMark, doorIsLocked, messageForTableDisplay, publicCue, rollWeighted, scrubTokenConditions, toggleDoorTiles, viewForPlayer } from "../src";
import { emptyFog, type BattleMap } from "../src/battlemap";

function blank(): BattleMap {
  const cols = 6;
  const rows = 4;
  return {
    id: "m",
    campaignId: "c",
    name: "Hall",
    biome: "dungeon",
    cols,
    rows,
    tiles: Array.from({ length: rows }, () => ".".repeat(cols)),
    fog: { enabled: false, mode: "dm", revealed: emptyFog(cols, rows) },
    lightFt: 0,
    tokens: [],
    templates: [],
    version: 1,
    marks: [
      { id: "a", layer: "table", kind: "text", points: [{ x: 1, y: 1 }], text: "Stairs" },
      { id: "b", layer: "dm", kind: "text", points: [{ x: 2, y: 1 }], text: "SENTINEL-INK" },
    ],
    pins: [
      { id: "p1", x: 1, y: 1, title: "Oak", audience: "table", refKind: "handout", refId: "h1" },
      { id: "p2", x: 2, y: 2, title: "SENTINEL-PIN", audience: "dm", refKind: "journal", refId: "j1" },
    ],
    doorLocks: [{ x: 4, y: 2 }],
  };
}

describe("table play privacy", () => {
  it("player map drops DM ink, DM pins, and door locks", () => {
    const view = viewForPlayer(blank());
    expect(JSON.stringify(view)).not.toContain("SENTINEL");
    expect(view.marks?.map((m) => m.text)).toEqual(["Stairs"]);
    expect(view.pins?.map((p) => p.title)).toEqual(["Oak"]);
    expect(view.doorLocks).toBeUndefined();
  });

  it("pins with no audience stay DM-only", () => {
    const m = blank();
    m.pins = [{ id: "n", x: 1, y: 1, title: "Tunnel to the crypt", text: "East rack" }];
    m.marks = undefined;
    expect(viewForPlayer(m).pins).toBeUndefined();
  });

  it("cues keep coordinates and drop notes", () => {
    const cue = publicCue({ kind: "ping", x: 3, y: 4, name: "Mira", color: "#e7c27a", note: "SENTINEL-NOTE" });
    expect(cue).toEqual({ kind: "ping", x: 3, y: 4, name: "Mira", color: "#e7c27a" });
    expect(JSON.stringify(cue)).not.toContain("SENTINEL");
    const wire = messageForTableDisplay({ type: "cue", cue: { kind: "fx", preset: "fire", x: 1, y: 2, secret: "SENTINEL-FX" } });
    expect(wire).toEqual({ type: "cue", cue: { kind: "fx", preset: "fire", x: 1, y: 2 } });
    expect(messageForTableDisplay({ type: "event", event: { kind: "dm_secret_roll", payload: { total: 18, text: "SENTINEL-ROLL" } } })).toBeNull();
    expect(messageForTableDisplay({ type: "event", event: { kind: "dm_table_roll", payload: { label: "SENTINEL-LOOT" } } })).toBeNull();
  });

  it("secret conditions leave the token and concentration can be labeled", () => {
    const tokens = scrubTokenConditions(
      [{ characterId: "pc", conditions: ["poisoned", "invisible"] }],
      [{ id: "pc", sheet: { secretConditions: ["invisible"], spellbook: { concentration: { name: "Bless" } } } }],
    );
    expect(tokens[0].conditions).toEqual(["poisoned", "concentrating"]);
    expect(conditionMark("poisoned").label).toBe("Poisoned");
    expect(conditionMark("concentrating").short).toBe("Con");
  });

  it("locked doors and weighted rows", () => {
    expect(doorIsLocked([{ x: 1, y: 2 }], 1, 2)).toBe(true);
    const tiles = ["....+.", "......"];
    expect(toggleDoorTiles(tiles, 4, 0)?.[0][4]).toBe("/");
    expect(toggleDoorTiles(tiles, 1, 0)).toBeNull();
    const rows = [
      { label: "a", weight: 0 },
      { label: "b", weight: 1 },
    ];
    expect(rollWeighted(rows, () => 0.1)?.label).toBe("b");
  });
});
