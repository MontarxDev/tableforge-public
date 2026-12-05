import { describe, it, expect } from "vitest";
import {
  distance3dFt,
  hasLineOfSight,
  hasLineOfSight3d,
  sightGrid,
  lightGrid,
  type BattleMap,
  type MapToken,
} from "../src/index";
import { worldFromMap, ignite, tickFire, perceiveStimulus, fallDice, worldForPlayer, OBJECT_AC, OBJECT_HP, findProp, climbableNear, STIMULUS_FT, type Stimulus } from "../src/world";
import { ALERT_LABEL, mindFor, reactToStimulus, moraleCheck, moraleTriggers, planTurn, combatProfile, reachable } from "../src/minds";

function map(rows: string[], extra: Partial<BattleMap> = {}): BattleMap {
  return {
    id: "m",
    campaignId: "c",
    name: "t",
    biome: "city",
    cols: rows[0].length,
    rows: rows.length,
    tiles: rows,
    fog: { enabled: false, mode: "los", revealed: rows.map((r) => "1".repeat(r.length)) },
    lightFt: 0,
    lighting: "daylight",
    tokens: [],
    templates: [],
    version: 1,
    seed: 42,
    ...extra,
  };
}
const tok = (id: string, kind: MapToken["kind"], x: number, y: number, more: Partial<MapToken> = {}): MapToken => ({ id, name: id, kind, x, y, size: 1, hp: 10, maxHp: 10, ...more });

describe("elevation", () => {
  const rows = ["............", "....####....", "....####....", "....####....", "............"];
  it("someone on a roof sees over a one-storey building outdoors; on the ground they don't", () => {
    const m = map(rows);
    expect(hasLineOfSight(m, 2, 2, 10, 2)).toBe(false);
    // Up on the roof itself (standing on the building's squares).
    expect(hasLineOfSight3d(m, { x: 5, y: 2, z: 15 }, { x: 10, y: 2 })).toBe(true);
    expect(hasLineOfSight3d(m, { x: 5, y: 2, z: 15 }, { x: 1, y: 2 })).toBe(true);
    expect(hasLineOfSight3d(m, { x: 2, y: 2, z: 0 }, { x: 10, y: 2 })).toBe(false);
    // A 25-ft tree top 10 ft from the building looks over it, but a low ledge doesn't.
    expect(hasLineOfSight3d(m, { x: 2, y: 2, z: 25 }, { x: 11, y: 2 })).toBe(true);
    expect(hasLineOfSight3d(m, { x: 2, y: 2, z: 5 }, { x: 11, y: 2 })).toBe(false);
    // Indoors the walls reach the ceiling.
    expect(hasLineOfSight3d({ ...m, biome: "dungeon" }, { x: 5, y: 2, z: 15 }, { x: 10, y: 2 })).toBe(false);
    // The sight grid uses it for raised viewers.
    const up = { ...m, tokens: [tok("pc", "pc", 5, 2, { elevationFt: 15 })] };
    const g = sightGrid(up, up.tokens, lightGrid(up));
    expect(g[2 * m.cols + 10]).toBeGreaterThan(0);
    const down = { ...m, tokens: [tok("pc", "pc", 2, 2)] };
    expect(sightGrid(down, down.tokens, lightGrid(down))[2 * m.cols + 10]).toBe(0);
  });
  it("3D distance (reach) and SRD falling damage", () => {
    expect(distance3dFt({ x: 0, y: 0, z: 15 }, { x: 1, y: 0 })).toBe(15);
    expect(distance3dFt({ x: 0, y: 0 }, { x: 1, y: 1 })).toBe(5);
    expect(fallDice(9)).toBeNull();
    expect(fallDice(15)).toBe("1d6");
    expect(fallDice(30)).toBe("3d6");
    expect(fallDice(500)).toBe("20d6");
  });
  it("climbable surfaces: trees, walls to the roof, tall props", () => {
    const m = map(["..T..", ".....", "#####"], { decor: [{ k: "barrels-cluster", x: 0.5, y: 1.5 }] });
    const w = worldFromMap(m);
    expect(climbableNear(m, w, 2, 1)?.name).toMatch(/tree|wall/);
    expect(climbableNear(m, w, 0, 0)).toMatchObject({ name: "stack of barrels", heightFt: 5, climbDc: 10 });
  });
});

describe("props", () => {
  it("SRD object AC by material and HP by size; doors from tiles; lookup by words", () => {
    const m = map(["..+..", "....."], { decor: [{ k: "table-round", x: 1.5, y: 1.5 }, { k: "shelf-bottles", x: 3.5, y: 1.5 }] });
    const w = worldFromMap(m);
    const table = findProp(w, "the table")!;
    expect(table).toMatchObject({ ac: OBJECT_AC.wood, hp: OBJECT_HP.medium.resilient, flammable: true, movable: true, cover: "half" });
    expect(findProp(w, "bottles")!).toMatchObject({ ac: 13, hp: OBJECT_HP.medium.fragile });
    expect(findProp(w, "door")!).toMatchObject({ kind: "door", state: "closed", door: { locked: false, forceDc: 15 } });
  });
});

describe("fire", () => {
  it("spreads over rounds to flammable neighbours (deterministic per seed), burns out, burns creatures", () => {
    const rows = [".......", ".......", "......."];
    const decor = Array.from({ length: 7 }, (_, i) => ({ k: "hay-bale", x: i + 0.5, y: 1.5 }));
    const m = map(rows, { biome: "plain", decor, tokens: [tok("gob", "monster", 2, 1)] });
    const w = worldFromMap(m);
    ignite(m, w, 0, 1);
    const seen: number[] = [];
    let burned = false;
    for (let r = 0; r < 8; r++) {
      w.round = r;
      const t = tickFire({ ...m, world: w }, w);
      if (t.creaturesBurning.some((c) => c.id === "gob")) burned = true;
      seen.push(Object.keys(w.fire).length);
    }
    expect(Math.max(...seen)).toBeGreaterThan(1);
    expect(burned).toBe(true);
    expect(w.props.some((p) => p.state === "burnt")).toBe(true);
    // Same seed → same fire.
    const w2 = worldFromMap(m);
    ignite(m, w2, 0, 1);
    const seen2: number[] = [];
    for (let r = 0; r < 8; r++) {
      w2.round = r;
      tickFire({ ...m, world: w2 }, w2);
      seen2.push(Object.keys(w2.fire).length);
    }
    expect(seen2).toEqual(seen);
  });
  it("doesn't cross stone or water", () => {
    const m = map(["...~...", "...~..."], { biome: "dungeon", decor: [{ k: "crate", x: 2.5, y: 0.5 }, { k: "crate", x: 4.5, y: 0.5 }] });
    const w = worldFromMap(m);
    ignite(m, w, 2, 0);
    for (let r = 0; r < 10; r++) (w.round = r), tickFire(m, w);
    expect(w.props.find((p) => p.x === 4)!.state).toBe("intact");
  });
});

describe("fire needs fuel", () => {
  const room = (floor: string | null, biome: BattleMap["biome"] = "dungeon") => {
    const rows = Array.from({ length: 9 }, () => ".........");
    return map(rows, { biome, ...(floor ? { style: { floor, wall: "stone", ambient: "indoor" } as any } : {}) });
  };
  const burnFor = (m: BattleMap, rounds: number) => {
    const w = worldFromMap(m);
    const lit = ignite(m, w, 4, 4);
    let most = 0;
    let total = new Set<string>();
    for (let r = 0; r < rounds; r++) {
      w.round = r;
      tickFire(m, w);
      most = Math.max(most, Object.keys(w.fire).length);
      for (const k of Object.keys(w.fire)) total.add(k);
    }
    return { lit, most, burned: total.size, w };
  };

  it("a torch on a bare stone or earth floor finds nothing to burn", () => {
    for (const floor of ["flagstone", "cave", "cobbles", "dirt", "grass", "sand"]) {
      const m = room(floor);
      const w = worldFromMap(m);
      expect(ignite(m, w, 4, 4)).toBe(false);
      expect(Object.keys(w.fire)).toEqual([]);
    }
    // Open plains and forest floors are bare ground now (dry undergrowth "," and trees still burn).
    expect(ignite(room(null, "plain"), worldFromMap(room(null, "plain")), 4, 4)).toBe(false);
    const brush = map(Array.from({ length: 3 }, () => ",,,"), { biome: "plain" });
    expect(ignite(brush, worldFromMap(brush), 1, 1)).toBe(true);
  });

  it("magical / alchemical fire flares for a round on stone, then dies without spreading", () => {
    const m = room("flagstone");
    const w = worldFromMap(m);
    expect(ignite(m, w, 4, 4, { force: true })).toBe(true);
    tickFire(m, w);
    expect(Object.keys(w.fire)).toEqual(["4,4"]);
    tickFire(m, w);
    expect(Object.keys(w.fire)).toEqual([]);
    expect(w.burnt).toEqual([]); // nothing was consumed
  });

  it("plank floors burn and spread slowly; straw goes up fast", () => {
    const wood = burnFor(room("wood"), 6);
    const straw = burnFor(room("straw"), 6);
    const stone = burnFor(room("flagstone"), 6);
    expect(wood.lit).toBe(true);
    expect(straw.lit).toBe(true);
    expect(stone.lit).toBe(false);
    expect(stone.burned).toBe(0);
    expect(wood.burned).toBeGreaterThan(1);
    expect(straw.burned).toBeGreaterThan(wood.burned);
    // A tavern with no style is a plank floor; so are city building interiors (drawn as planks).
    expect(burnFor(room(null, "tavern"), 3).lit).toBe(true);
    expect(burnFor(room("cobbles", "city"), 3).lit).toBe(true);
  });

  it("wooden doors burn anywhere; spilled oil / grease burns on stone and is used up", () => {
    const m = map([".....", "..+..", "....."], { biome: "dungeon" });
    expect(ignite(m, worldFromMap(m), 2, 1)).toBe(true);
    const s2 = room("flagstone");
    const w = worldFromMap(s2);
    w.hazards.push({ id: "oil", kind: "grease", cells: [{ x: 4, y: 4 }, { x: 5, y: 4 }], roundsLeft: null, text: "spilled lamp oil" });
    expect(ignite(s2, w, 4, 4)).toBe(true);
    for (let r = 0; r < 6; r++) (w.round = r), tickFire(s2, w);
    expect(Object.keys(w.fire)).toEqual([]);
    expect(w.hazards.find((h) => h.kind === "grease")).toBeUndefined(); // both squares burned away
    expect(w.burnt).toEqual(expect.arrayContaining(["4,4", "5,4"]));
  });
});

describe("stimuli", () => {
  const rows = ["....................", "..........#.........", "..........#.........", "..........#.........", "...................."];
  const pp = () => 10;
  it("noise reaches by loudness; walls halve it; passive Perception vs the loudness DC", () => {
    const m = map(rows, { tokens: [tok("near", "monster", 5, 2), tok("behind", "monster", 14, 2), tok("deaf", "monster", 6, 2)] });
    const s = { kind: "noise", loudness: "normal", radiusFt: STIMULUS_FT.noise.normal, x: 2, y: 2 } as const;
    const out = perceiveStimulus(m, s, (t) => (t.id === "deaf" ? 4 : 10));
    expect(out.find((p) => p.tokenId === "near")!.perceived).toBe(true);
    // 60 ft noise, 60 ft away behind one wall → halved to 30 → not heard.
    const behind = out.find((p) => p.tokenId === "behind")!;
    expect(behind.walls).toBe(1);
    expect(behind.perceived).toBe(false);
    expect(out.find((p) => p.tokenId === "deaf")!.perceived).toBe(false);
    // Within half its reach a normal noise is DC 5: passive 8 hears it at 20 ft, not at 45 ft.
    const close = perceiveStimulus(map(rows, { tokens: [tok("a", "monster", 6, 2), tok("b", "monster", 11, 2)] }), s, () => 8);
    expect(close.map((p) => [p.tokenId, p.perceived, p.dc])).toEqual([["a", true, 5], ["b", false, 10]]);
    // Loud carries further.
    expect(perceiveStimulus(m, { ...s, loudness: "loud", radiusFt: 150 }, pp).find((p) => p.tokenId === "behind")!.perceived).toBe(true);
  });
  it("smells don't pass walls; lights need line of sight (from height too)", () => {
    const m = map(rows, { tokens: [tok("behind", "monster", 12, 2)] });
    expect(perceiveStimulus(m, { kind: "smell", loudness: "very_loud", radiusFt: 120, x: 8, y: 2 }, pp)[0].perceived).toBe(false);
    expect(perceiveStimulus(m, { kind: "sight", loudness: "normal", radiusFt: 60, x: 8, y: 2 }, pp)[0].perceived).toBe(false);
    expect(perceiveStimulus(m, { kind: "sight", loudness: "normal", radiusFt: 60, x: 8, y: 2, z: 25 }, pp)[0].perceived).toBe(true);
  });
  it("player view: only perceived stimuli, source only when in sight, else a direction", () => {
    const m = map(rows, { tokens: [tok("pc", "pc", 2, 2, { ownerUserId: "u" }), tok("gob", "monster", 14, 2)] });
    const w = worldFromMap(m);
    const st = (id: string, perceivedBy: string[], x: number): Stimulus => ({ id, kind: "noise", loudness: "loud", radiusFt: 150, x, y: 2, text: id, round: 0, perceivedBy });
    w.stimuli = [st("heard", ["pc"], 15), st("unheard", ["gob"], 15), st("visible", ["pc"], 4)];
    const pv = worldForPlayer(w, m, [m.tokens[0]], (x) => x < 10, () => true)!;
    expect(pv.stimuli.map((s) => s.id).sort()).toEqual(["heard", "visible"]);
    expect(pv.stimuli.find((s) => s.id === "heard")).toMatchObject({ dir: "east" });
    expect(pv.stimuli.find((s) => s.id === "heard")!.at).toBeUndefined();
    expect(pv.stimuli.find((s) => s.id === "visible")!.at).toEqual({ x: 4, y: 2 });
  });
  it("player view: a locked door looks closed; enemy minds, object HP and the log never leave the DM", () => {
    const m = map(["#######", "#..+..#", "#######"], { tokens: [tok("pc", "pc", 1, 1, { ownerUserId: "u" })] });
    const w = worldFromMap(m);
    const door = w.props.find((p) => p.kind === "door")!;
    door.state = "locked";
    w.log = [{ round: 0, text: "the goblins hear you" }];
    const pv = worldForPlayer(w, m, [m.tokens[0]], () => true, () => true)! as any;
    expect(pv.props.find((p: any) => p.id === door.id).state).toBe("closed");
    expect(pv.minds).toBeUndefined();
    expect(pv.log).toBeUndefined();
    expect(JSON.stringify(pv)).not.toMatch(/"hp"|lockDc|forceDc|"ac"/);
  });
});

describe("minds", () => {
  const rows = ["....................", "....................", "....................", "....................", "...................."];
  const gob = (id: string, x: number, y: number, more: Partial<MapToken> = {}) => tok(id, "monster", x, y, { name: id, monsterSlug: "goblin-warrior", ...more });
  const GOBLIN = { abilities: { int: 10, wis: 8 }, type: "fey", actions: [{ name: "Scimitar", desc: "Melee Attack Roll: +4, reach 5 ft." }, { name: "Shortbow", desc: "Ranged Attack Roll: +4, range 80/320 ft." }], speed: { walk: "30 ft." } };

  it("investigates a noise; a trick gets Insight, and once seen through it never works again", () => {
    const m = map(rows, { tokens: [gob("g", 15, 2)] });
    const w = worldFromMap(m);
    w.minds.g = mindFor(m.tokens[0], GOBLIN);
    const s: Stimulus = { id: "s", kind: "noise", loudness: "normal", radiusFt: 60, x: 5, y: 2, text: "giggling from the roof", round: 0, perceivedBy: ["g"], trickDc: 12 };
    const low = reactToStimulus(m, w, m.tokens[0], s, () => 0.0); // d20 = 1 → fooled
    expect(low.reaction).toBe("investigate");
    expect(low.insight!.success).toBe(false);
    expect(low.moveTo).toEqual({ x: 5, y: 2 });
    const second = reactToStimulus(m, w, m.tokens[0], s, () => 0.99); // advantage now; 20 - 1 = 19 ≥ 12
    expect(second.insight!.advantage).toBe(true);
    expect(second.reaction).toBe("see_through");
    const third = reactToStimulus(m, w, m.tokens[0], s, () => 0.0);
    expect(third.reaction).toBe("see_through");
  });
  it("the reaction line leads with the same word as the DM's map chip (a fooled goblin is Distracted, not 'investigating')", () => {
    const m = map(rows, { tokens: [gob("g", 15, 2), gob("h", 16, 2), gob("k", 17, 4, { name: "k" })] });
    const w = worldFromMap(m);
    w.minds.g = mindFor(m.tokens[0], GOBLIN);
    w.minds.k = mindFor(m.tokens[2], { ...GOBLIN });
    w.minds.k.goal = "patrol" as any;
    const trick: Stimulus = { id: "s", kind: "noise", loudness: "normal", radiusFt: 60, x: 5, y: 2, text: "a pebble clatters", round: 0, perceivedBy: ["g"], trickDc: 12 };
    const fooled = reactToStimulus(m, w, m.tokens[0], trick, () => 0.0);
    expect(w.minds.g.alert).toBe("distracted");
    expect(fooled.text).toBe("g is distracted: it turns toward the sound and goes to look, away from you.");
    expect(fooled.text).not.toMatch(/investigat/);
    const seen = reactToStimulus(m, w, m.tokens[0], trick, () => 0.99);
    expect(w.minds.g.alert).toBe("suspicious");
    expect(seen.text).toMatch(/^g is suspicious: it /);
    const real = reactToStimulus(m, w, m.tokens[2], { ...trick, id: "t", trickDc: undefined, text: "footsteps" }, () => 0.5);
    expect(w.minds.k.alert).toBe("investigating");
    expect(real.text).toBe("k is investigating: it goes to check out the noise.");
    // Every state's line uses the label the map draws.
    for (const [id, r] of [["g", seen], ["k", real]] as const) expect(r.text.toLowerCase()).toContain(`is ${ALERT_LABEL[w.minds[id].alert].toLowerCase()}:`);
  });
  it("takes food bait, recoils from a stench, raises the alarm on loud noise with friends", () => {
    const m = map(rows, { tokens: [gob("g", 15, 2), gob("h", 16, 2)] });
    const w = worldFromMap(m);
    const bait = reactToStimulus(m, w, m.tokens[0], { id: "p", kind: "smell", loudness: "normal", radiusFt: 30, x: 10, y: 2, text: "the smell of warm meat pie", round: 0, perceivedBy: [] }, () => 0.5);
    expect(bait.reaction).toBe("take_bait");
    const stink = reactToStimulus(m, w, m.tokens[1], { id: "q", kind: "smell", loudness: "normal", radiusFt: 30, x: 14, y: 2, text: "an awful stench of rot", round: 0, perceivedBy: [] }, () => 0.5);
    expect(stink.reaction).toBe("avoid");
    const w2 = worldFromMap(m);
    expect(reactToStimulus(m, w2, m.tokens[0], { id: "r", kind: "noise", loudness: "loud", radiusFt: 150, x: 2, y: 2, text: "a door crashing in", round: 0, perceivedBy: [] }, () => 0.5).reaction).toBe("alarm");
  });
  it("morale: triggers lower nerve; a failed Wisdom save breaks the creature (flee, or surrender when cornered)", () => {
    const m = map(rows, { tokens: [gob("g", 10, 2, { hp: 3 }), gob("dead", 11, 2, { hp: 0 }), tok("a", "pc", 5, 2), tok("b", "pc", 5, 3)] });
    const w = worldFromMap(m);
    w.minds.g = mindFor(m.tokens[0], GOBLIN);
    const tr = moraleTriggers(m, m.tokens[0], { downed: ["dead"] });
    expect(tr).toEqual(expect.arrayContaining(["bloodied", "ally_down", "outnumbered", "half_down"]));
    const r = moraleCheck(m, w, m.tokens[0], tr, () => 0.0);
    expect(r.morale).toBeLessThan(35);
    expect(r.save!.success).toBe(false);
    expect(["flee", "parley"]).toContain(r.outcome);
    // Undead never break.
    const z = tok("z", "monster", 3, 3);
    w.minds.z = mindFor(z, { type: "undead", abilities: { int: 3 } });
    expect(moraleCheck(m, w, z, ["bloodied", "ally_down"], () => 0).outcome).toBe("fearless");
    // Cornered: walls all around → surrender.
    const box = map(["#####", "#...#", "#.#.#", "#####"], { tokens: [gob("c", 1, 1, { hp: 2 }), tok("p", "pc", 2, 1), tok("q", "pc", 3, 1)] });
    const wb = worldFromMap(box);
    wb.minds.c = { ...mindFor(box.tokens[0], GOBLIN), morale: 10, parleyOffered: true };
    expect(moraleCheck(box, wb, box.tokens[0], [], () => 0).outcome).toBe("surrender");
  });
  it("planner: focus fire on the wounded, flank with an ally, keep out of reach of a raised foe, flee when broken — deterministic", () => {
    const m = map(rows, { tokens: [gob("g1", 12, 2), gob("g2", 7, 2), tok("bram", "pc", 8, 2, { hp: 20, maxHp: 20 }), tok("mira", "pc", 9, 4, { hp: 4, maxHp: 20 })] });
    const w = worldFromMap(m);
    const profile = (t: MapToken) => combatProfile(t, t.kind === "monster" ? { ...GOBLIN, actions: [GOBLIN.actions[0]] } : {});
    const p = planTurn(m, w, "g1", { profile, seed: 1 });
    expect(p.intent).toBe("attack");
    expect(p.target!.name).toBe("mira");
    expect(p.reasons.join(" ")).toMatch(/bloodied/);
    expect(planTurn(m, w, "g1", { profile, seed: 1 })).toEqual(p);
    // Flanking: g2 is west of bram; g1 should prefer the east side of bram when bram is the only target.
    const m2 = map(rows, { tokens: [gob("g1", 12, 2), gob("g2", 7, 2), tok("bram", "pc", 8, 2, { hp: 5, maxHp: 20 })] });
    const p2 = planTurn(m2, worldFromMap(m2), "g1", { profile, seed: 3 });
    expect(p2.moveTo).toEqual({ x: 9, y: 2 });
    expect(p2.reasons.join(" ")).toMatch(/flank/);
    // A foe 15 ft up a roof is out of a 5-ft reach: take cover instead.
    const m3 = map(rows, { tokens: [gob("g1", 12, 2), tok("bram", "pc", 8, 2, { elevationFt: 15 })] });
    expect(planTurn(m3, worldFromMap(m3), "g1", { profile, seed: 1 }).intent).toBe("take_cover");
    // Ranged goblin keeps distance.
    const p4 = planTurn(m3, worldFromMap(m3), "g1", { profile: (t) => combatProfile(t, GOBLIN), seed: 1 });
    expect(p4.intent).toBe("ranged");
    // Broken morale → flee away from the party.
    const p5 = planTurn(m, w, "g1", { profile, morale: "flee", seed: 1 });
    expect(p5.intent).toBe("flee");
    expect(p5.moveTo.x).toBeGreaterThan(12);
    expect(planTurn(m, w, "g1", { profile, morale: "surrender" }).intent).toBe("surrender");
  });
  it("reachable respects walls, enemies and fire", () => {
    const m = map(["#####", "#...#", "#####"], { tokens: [tok("a", "monster", 1, 1)] });
    const r = reachable(m, m.tokens[0], 30);
    expect(r.size).toBe(3);
    const w = worldFromMap(m);
    w.fire = { "2,1": 0 };
    expect(reachable({ ...m, world: w }, m.tokens[0], 30).size).toBe(1);
  });
});
