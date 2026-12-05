import { describe, it, expect } from "vitest";
import {
  darkvisionFromText,
  emptyFog,
  findSecrets,
  generateBattleMap,
  lightFromText,
  lightGrid,
  lightingNotes,
  mapLighting,
  revealFromParty,
  revealSecrets,
  sensesFromMonster,
  sightGrid,
  viewForPlayer,
  withVision,
  LIGHT_PRESETS,
  type BattleMap,
  type MapToken,
} from "../src";

function room(cols = 30, rows = 9, lighting: BattleMap["lighting"] = "underground"): BattleMap {
  const tiles = Array.from({ length: rows }, (_, y) =>
    Array.from({ length: cols }, (_, x) => (x === 0 || y === 0 || x === cols - 1 || y === rows - 1 ? "#" : ".")).join(""),
  );
  return {
    id: "m", campaignId: "c", name: "Test", biome: "dungeon", cols, rows, tiles, lighting,
    fog: { enabled: true, mode: "los", revealed: emptyFog(cols, rows) },
    lightFt: 0, tokens: [], templates: [], version: 1,
  };
}
const tok = (o: Partial<MapToken>): MapToken => ({ id: o.name ?? "t", name: "t", kind: "pc", x: 1, y: 4, size: 1, ...o });
const at = (m: BattleMap, g: Uint8Array, x: number, y: number) => g[y * m.cols + x];

describe("SRD light / darkvision text parsing", () => {
  it("reads carried light from item and spell text in both editions", () => {
    expect(lightFromText("A Torch burns for 1 hour, casting Bright Light in a 20-foot radius and Dim Light for an additional 20 feet.")).toEqual({ bright: 20, dim: 20 });
    expect(lightFromText("A torch burns for 1 hour, providing bright light in a 20-foot radius and dim light for an additional 20 feet.")).toEqual({ bright: 20, dim: 20 });
    expect(lightFromText("A lamp casts bright light in a 15-foot radius and dim light for an additional 30 feet.")).toEqual({ bright: 15, dim: 30 });
    expect(lightFromText("fills a 60-foot-radius Sphere. The sunlight's area is Bright Light and sheds Dim Light for an additional 60 feet.")).toEqual({ bright: 60, dim: 60 });
    expect(lightFromText("each light sheds Dim Light in a 10foot radius.")).toEqual({ bright: 0, dim: 10 });
    expect(LIGHT_PRESETS.torch).toMatchObject({ bright: 20, dim: 20 });
  });
  it("reads darkvision from species traits and senses from monster stats", () => {
    expect(darkvisionFromText("Darkvision (60 ft.) You have Darkvision with a range of 60 feet.")).toBe(60);
    expect(darkvisionFromText("You have superior vision in dark and dim conditions. You can see in dim light within 60 feet of you as if it were bright light")).toBe(60);
    expect(darkvisionFromText("Brave. You have advantage on saving throws against being frightened.")).toBeNull();
    expect(sensesFromMonster({ senses: { darkvision: "60 ft.", passive_perception: 9 } })).toEqual({ darkvision: 60 });
    expect(sensesFromMonster({ senses: { blindsight: "60 ft." } })).toEqual({ blindsight: 60 });
    expect(sensesFromMonster({ senses: "truesight 120 ft., passive Perception 19" })).toEqual({ truesight: 120 });
  });
});

describe("light levels", () => {
  it("a torch makes bright light to 20 ft and dim light 20 ft beyond; the rest is dark underground", () => {
    const m = room();
    m.tokens = [tok({ light: { bright: 20, dim: 20 } })];
    const g = lightGrid(m);
    expect(at(m, g, 5, 4)).toBe(2);
    expect(at(m, g, 8, 4)).toBe(1);
    expect(at(m, g, 12, 4)).toBe(0);
  });
  it("walls block light", () => {
    const m = room();
    m.tiles = m.tiles.map((r, y) => (y > 0 && y < m.rows - 1 ? r.slice(0, 4) + "#" + r.slice(5) : r));
    m.tokens = [tok({ light: { bright: 20, dim: 20 } })];
    expect(at(m, lightGrid(m), 6, 4)).toBe(0);
  });
  it("daylight is bright everywhere; dusk dim", () => {
    expect(lightGrid(room(10, 6, "daylight")).every((v) => v === 2)).toBe(true);
    expect(lightGrid(room(10, 6, "dusk")).every((v) => v === 1)).toBe(true);
  });
  it("lit props (a brazier) light the room around them", () => {
    const m = room();
    m.decor = [{ k: "brazier", x: 20.5, y: 4.5 }];
    const g = lightGrid(m);
    expect(at(m, g, 20, 4)).toBe(2);
    expect(at(m, g, 24, 4)).toBe(1);
    expect(at(m, g, 10, 4)).toBe(0);
  });
});

describe("per-token vision", () => {
  it("no light, no darkvision: sees nothing in darkness but does see a lit area", () => {
    const m = room();
    m.decor = [{ k: "brazier", x: 20.5, y: 4.5 }];
    const g = sightGrid(m, [tok({})]);
    expect(at(m, g, 3, 4)).toBe(0);
    expect(at(m, g, 20, 4)).toBe(2);
  });
  it("darkvision 60: darkness seen as dim (gray) within 60 ft, dim seen as bright", () => {
    const m = room(40, 9);
    const elf = tok({ senses: { darkvision: 60 } });
    let g = sightGrid(m, [elf]);
    expect(at(m, g, 10, 4)).toBe(3);
    expect(at(m, g, 14, 4)).toBe(0); // 65 ft away
    const dusk = { ...m, lighting: "dusk" as const };
    g = sightGrid(dusk, [elf]);
    expect(at(dusk, g, 10, 4)).toBe(2);
    expect(at(dusk, g, 20, 4)).toBe(1);
  });
  it("torch vs darkvision: colour in torchlight, gray beyond", () => {
    const m = room(40, 9);
    m.tokens = [tok({ senses: { darkvision: 60 }, light: { bright: 20, dim: 20 } })];
    const g = sightGrid(m, m.tokens);
    expect(at(m, g, 4, 4)).toBe(2);
    expect(at(m, g, 8, 4)).toBe(2); // dim light inside darkvision = bright
    expect(at(m, g, 11, 4)).toBe(3);
  });
  it("blindsight perceives within range regardless of light", () => {
    const m = room();
    const g = sightGrid(m, [tok({ kind: "monster", senses: { blindsight: 30 } })]);
    expect(at(m, g, 6, 4)).toBe(2);
    expect(at(m, g, 9, 4)).toBe(0);
  });
});

describe("player views: exploration fog, per-player sight, no leaks", () => {
  function twoRooms() {
    // Left room x1..9, right room x11..28 joined by a closed door at x10.
    const m = room();
    m.tiles = m.tiles.map((r, y) => (y > 0 && y < m.rows - 1 ? r.slice(0, 10) + (y === 4 ? "+" : "#") + r.slice(11) : r));
    m.tokens = [
      tok({ id: "a", name: "Ari", ownerUserId: "u1", x: 2, y: 4, light: { bright: 20, dim: 20 } }),
      tok({ id: "b", name: "Bo", ownerUserId: "u2", x: 14, y: 4, light: { bright: 20, dim: 20 } }),
      tok({ id: "g", name: "Goblin", kind: "monster", x: 16, y: 4, hp: 7, maxHp: 7, monsterSlug: "goblin", senses: { darkvision: 60 } }),
    ];
    m.decor = [{ k: "chest", x: 25.5, y: 4.5 }, { k: "barrel", x: 3.5, y: 2.5 }];
    m.tiles[4] = m.tiles[4].slice(0, 29) + "+";
    m.secrets = [{ x: 29, y: 4, dc: 15 }];
    m.starts = { party: { x: 2, y: 4 }, foes: { x: 16, y: 4 } };
    return m;
  }
  it("each player sees through their own character; shared vision and the table screen show the party union", () => {
    let m = twoRooms();
    m = { ...m, fog: { ...m.fog, revealed: revealFromParty(m) } };
    const u1 = viewForPlayer(m, { userId: "u1" });
    const u2 = viewForPlayer(m, { userId: "u2" });
    expect(u1.tokens.map((t) => t.name).sort()).toEqual(["Ari", "Bo"]);
    expect(u2.tokens.map((t) => t.name).sort()).toEqual(["Ari", "Bo", "Goblin"]);
    expect(viewForPlayer(m).tokens.some((t) => t.name === "Goblin")).toBe(true);
    const shared = { ...m, fog: { ...m.fog, shared: true } };
    expect(viewForPlayer(shared, { userId: "u1" }).tokens.some((t) => t.name === "Goblin")).toBe(true);
    // Goblin: no exact HP, stat slug or senses for players.
    const g = u2.tokens.find((t) => t.name === "Goblin")!;
    expect(g.hp).toBeUndefined();
    expect(g.monsterSlug).toBeUndefined();
    expect(g.senses).toBeUndefined();
    expect(u2.fog.sight?.[4][14]).toBe("2");
  });
  it("unexplored terrain, props, secrets and start positions never reach players", () => {
    const m0 = twoRooms();
    m0.tokens = m0.tokens.filter((t) => t.id === "a");
    const m = { ...m0, fog: { ...m0.fog, revealed: revealFromParty(m0) } };
    const v = viewForPlayer(m, { userId: "u1" });
    expect(v.tiles[4][20]).toBe(" ");
    expect(v.decor?.map((d) => d.k)).toEqual(["barrel"]);
    expect(v.secrets).toBeUndefined();
    expect(v.starts).toBeUndefined();
    expect(v.rooms).toBeUndefined();
    expect(JSON.stringify(v)).not.toContain("chest");
  });
  it("a secret door reads as wall until found by a check that meets its DC", () => {
    const m0 = twoRooms();
    m0.tokens = [tok({ id: "b", name: "Bo", x: 27, y: 4, light: { bright: 20, dim: 20 } })];
    let m = { ...m0, fog: { ...m0.fog, revealed: revealFromParty(m0) } };
    expect(viewForPlayer(m).tiles[4][29]).toBe("#");
    expect(findSecrets(m, m.tokens[0], 12)).toHaveLength(0);
    const found = findSecrets(m, m.tokens[0], 16);
    expect(found).toHaveLength(1);
    m = revealSecrets(m, found);
    expect(viewForPlayer(m).tiles[4][29]).toBe("+");
  });
  it("DM view keeps everything and gets the party's sight", () => {
    const m = twoRooms();
    const v = withVision(m);
    expect(v.fog.sight?.length).toBe(m.rows);
    expect(v.secrets).toHaveLength(1);
  });
});

describe("generator: lighting + hidden vault", () => {
  it("picks ambient light from the scene", () => {
    expect(mapLighting(generateBattleMap({ biome: "forest", seed: 3, scene: "a moonlit forest clearing at night" }))).toBe("night");
    expect(mapLighting(generateBattleMap({ biome: "plain", seed: 3, scene: "sunset over the hills at dusk" }))).toBe("dusk");
    expect(mapLighting(generateBattleMap({ biome: "dungeon", seed: 3 }))).toBe("underground");
    expect(mapLighting(generateBattleMap({ biome: "tavern", seed: 3 }))).toBe("indoor");
  });
  it("dungeons get a treasure vault behind a secret door (deterministic per seed)", () => {
    let hits = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const a = generateBattleMap({ biome: "dungeon", seed });
      const b = generateBattleMap({ biome: "dungeon", seed });
      expect(a.secrets).toEqual(b.secrets);
      for (const s of a.secrets ?? []) {
        hits++;
        expect(a.tiles[s.y][s.x]).toBe("+");
        expect(a.rooms?.some((r) => r.id === "secret-vault")).toBe(true);
        expect(a.decor?.some((d) => d.k === "chest")).toBe(true);
      }
    }
    expect(hits).toBeGreaterThan(8);
  });
  it("lighting notes give the AI DM light levels, senses and the obscurement rules", () => {
    const m = room();
    m.tokens = [tok({ name: "Ari", light: { label: "Torch", bright: 20, dim: 20 } }), tok({ name: "Goblin", kind: "monster", x: 20, senses: { darkvision: 60 } })];
    const notes = lightingNotes(m).join("\n");
    expect(notes).toMatch(/Underground/);
    expect(notes).toMatch(/Ari: in bright light; carries Torch \(20\/20 ft\)/);
    expect(notes).toMatch(/Goblin: in darkness; darkvision 60 ft; party cannot see it/);
    expect(notes).toMatch(/heavily obscured/);
  });
});

describe("carried light privacy", () => {
  // Left room / right room split by a wall at x = 12 (rows 1–5), open at rows 6–7.
  function corner() {
    const m = room(30, 9);
    m.tiles = m.tiles.map((row, y) => (y >= 1 && y <= 5 ? row.slice(0, 12) + "#" + row.slice(13) : row));
    m.tokens = [
      tok({ id: "pc", name: "Bram", x: 2, y: 1, ownerUserId: "u1", senses: {} }),
      tok({ id: "gob-secret-id", name: "Goblin Sneak", kind: "monster", x: 16, y: 2, light: { bright: 20, dim: 20 } as any, senses: { darkvision: 60 } }),
    ];
    m.fog.revealed = revealFromParty(m);
    return m;
  }

  it("an unseen torch-bearer lights the squares you can see but never appears (no glow centred on it, nothing in the payload)", () => {
    const m = corner();
    const v = viewForPlayer(m, { userId: "u1" });
    expect(v.tokens.map((t) => t.id)).toEqual(["pc"]);
    expect(v.fog.glow).toBeDefined();
    const glow = v.fog.glow!;
    const seen = (x: number, y: number) => v.fog.visible![y][x] === "1";
    // Some lit squares spill round the corner into what Bram sees…
    let litSeen = 0;
    for (let y = 0; y < m.rows; y++)
      for (let x = 0; x < m.cols; x++) {
        const g = Number(glow[y][x]);
        if (g > 0) litSeen++;
        // …but warmth is only ever sent for squares in sight right now.
        if (!seen(x, y)) expect(g, `${x},${y}`).toBe(0);
      }
    expect(litSeen).toBeGreaterThan(0);
    // Not where the goblin stands (out of sight), and not its neighbourhood behind the wall.
    expect(glow[2][16]).toBe("0");
    expect(glow[2].slice(13)).toMatch(/^0+$/);
    const json = JSON.stringify(v);
    expect(json).not.toMatch(/gob-secret-id|Goblin Sneak|darkvision":60/);
  });

  it("a creature in plain view still lights its area, but its light isn't a token property for players", () => {
    const m = corner();
    m.tokens[1] = { ...m.tokens[1], x: 8, y: 3 };
    m.fog.revealed = revealFromParty(m);
    const v = viewForPlayer(m, { userId: "u1" });
    const g = v.tokens.find((t) => t.id === "gob-secret-id")!;
    expect(g).toBeDefined();
    expect(g.light).toBeUndefined();
    expect(Number(v.fog.glow![3][8])).toBeGreaterThanOrEqual(8);
  });

  it("the table screen gets the party-union glow; the DM view is unchanged", () => {
    const m = corner();
    expect(viewForPlayer(m).fog.glow?.[2][16]).toBe("0");
    expect(withVision(m).tokens.find((t) => t.id === "gob-secret-id")!.light).toEqual({ bright: 20, dim: 20 });
  });
});

describe("SRD magical darkness (the Darkness spell)", () => {
  const darkness = (ox: number, oy: number, extra: Partial<import("../src").AreaTemplate> = {}) =>
    ({ id: "dk", shape: "sphere", sizeFt: 15, ox, oy, spellSlug: "darkness", label: "Darkness", ...extra }) as import("../src").AreaTemplate;

  it("nonmagical light can't illuminate it, even in daylight", () => {
    const m = room(30, 9, "daylight");
    m.tokens = [tok({ name: "Torchbearer", kind: "monster", x: 15, y: 4, light: { bright: 20, dim: 20 } as any })];
    m.templates = [darkness(15.5, 4.5)];
    const L = lightGrid(m);
    expect(at(m, L, 15, 4)).toBe(0);
    expect(at(m, L, 17, 4)).toBe(0);
    expect(at(m, L, 25, 4)).toBe(2);
  });

  it("darkvision can't see into or through it; blindsight and truesight can perceive within range", () => {
    const m = room(30, 15);
    m.tokens = [tok({ name: "Elf", x: 2, y: 12, senses: { darkvision: 120 } })];
    m.templates = [darkness(12.5, 12.5)];
    const g = sightGrid(m, m.tokens);
    expect(at(m, g, 6, 12)).toBe(3); // ordinary darkness: gray darkvision
    expect(at(m, g, 12, 12)).toBe(0); // inside the spell
    expect(at(m, g, 20, 12)).toBe(0); // behind it, along the same line
    expect(at(m, g, 20, 2)).toBe(3); // around it, the room is still seen
    const bat = tok({ name: "Bat", x: 9, y: 12, senses: { blindsight: 60 } });
    expect(at(m, sightGrid(m, [bat]), 12, 12)).toBe(2);
    const seer = tok({ name: "Seer", x: 9, y: 12, senses: { truesight: 30, darkvision: 60 } });
    expect(at(m, sightGrid(m, [seer]), 12, 12)).toBe(2);
    expect(at(m, sightGrid(m, [seer]), 15, 12)).toBe(2);
    expect(at(m, sightGrid(m, [seer]), 20, 12)).toBe(0); // beyond truesight: darkvision is blocked again
  });

  it("a creature inside can't see out; players never get what's inside; notes tell the AI DM", () => {
    const m = room(30, 9);
    m.tokens = [tok({ name: "Bram", x: 12, y: 4, ownerUserId: "u1", light: { bright: 20, dim: 20 } as any }), tok({ id: "gob", name: "Goblin", kind: "monster", x: 18, y: 4 })];
    m.templates = [darkness(12.5, 4.5)];
    const g = sightGrid(m, [m.tokens[0]]);
    expect(at(m, g, 18, 4)).toBe(0);
    expect(at(m, g, 20, 4)).toBe(0);
    m.fog.revealed = revealFromParty(m);
    const v = viewForPlayer(m, { userId: "u1" });
    expect(v.tokens.some((t) => t.id === "gob")).toBe(false);
    expect(v.fog.glow ?? []).not.toContain(expect.stringMatching(/[1-9]/));
    const notes = lightingNotes(m).join("\n");
    expect(notes).toMatch(/Magical darkness on the map \(Darkness\)/);
    expect(notes).toMatch(/Bram: in magical darkness/);
  });

  it("an explicit effect works without a spell slug (DM-drawn magical darkness)", () => {
    const m = room(30, 9, "daylight");
    m.templates = [darkness(5.5, 4.5, { spellSlug: null, effect: "darkness" })];
    expect(at(m, lightGrid(m), 5, 4)).toBe(0);
  });
});
