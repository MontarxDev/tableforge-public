import { describe, it, expect } from "vitest";
import { constrainThrow, parseThrow, planThrow, throwRangeFt, type BattleMap, type MapToken, type Ruling } from "../src/index";

const tok = (id: string, name: string, kind: MapToken["kind"], x: number, y: number, more: Partial<MapToken> = {}): MapToken => ({ id, name, kind, x, y, size: 1, hp: 10, maxHp: 10, ...more });
const field = (tokens: MapToken[]): BattleMap =>
  ({
    id: "m", campaignId: "c", name: "t", biome: "dungeon", cols: 20, rows: 10,
    tiles: Array.from({ length: 10 }, () => ".".repeat(20)),
    fog: { enabled: false, mode: "los", revealed: [] }, lightFt: 0, lighting: "daylight", tokens, templates: [], version: 1, seed: 1,
  }) as BattleMap;
// Bram at (5,5); Goblin 1 in his grip next to him; Goblin 2 is the nearest other goblin (10 ft),
// Goblin 3 the archer 15 ft away, Goblin 4 far off (40 ft).
const tokens = () => [
  tok("bram", "Bram", "pc", 5, 5),
  tok("g1", "Goblin 1", "monster", 6, 5, { monsterSlug: "goblin", conditions: ["grappled"] }),
  tok("g2", "Goblin 2", "monster", 5, 7, { monsterSlug: "goblin" }),
  tok("g3", "Goblin Archer", "monster", 8, 5, { monsterSlug: "goblin" }),
  tok("g4", "Goblin 4", "monster", 13, 5, { monsterSlug: "goblin" }),
  tok("ogre", "Ogre", "monster", 5, 4, { monsterSlug: "ogre", size: 2 }),
];
const ctx = (over: Partial<Parameters<typeof planThrow>[1]> = {}) => ({
  map: field(tokens()),
  actorTokenId: "bram",
  str: 16, // +3 → a Small creature flies 15 ft
  sizeOf: (t: MapToken) => (t.monsterSlug === "ogre" ? "large" : "small"),
  ...over,
});
const base: Ruling = {
  verdict: "check",
  summary: "hurl one goblin into another",
  reason: "You need a grip first.",
  check: { type: "skill", ability: "str", skill: "Athletics", dc: 15, difficulty: "Medium" },
  mode: "normal",
  time: { cost: "action" },
  onSuccess: "The goblin flies into its friend.",
  onFailure: "It squirms free.",
  onFailBy5: "It squirms free and you stumble.",
  effects: {
    always: [{ type: "stimulus", kind: "noise", loudness: "loud", text: "a crash" }],
    success: [{ type: "damage", target: { token: "goblin" }, dice: "1d4", damageType: "bludgeoning" }, { type: "condition", target: { token: "goblin" }, condition: "prone" }],
    failure: [],
    failBy5: [{ type: "condition", target: { self: true }, condition: "prone" }],
  },
};

describe("throwing a creature at a chosen target", () => {
  it("parses who is thrown and at whom; daggers and rocks aren't this rule", () => {
    expect(parseThrow("I hurl Goblin 1 into the goblin archer!")).toEqual({ thrown: "Goblin 1", target: "the goblin archer" });
    expect(parseThrow("I grab him and throw him at Goblin 4")).toEqual({ thrown: "him", target: "Goblin 4" });
    expect(parseThrow("I fling the goblin across the room")).toEqual({ thrown: "the goblin", target: null });
    expect(planThrow("I throw a dagger at the goblin", ctx())).toBeNull();
    expect(planThrow("I toss a rock past them to distract the goblins", ctx())).toBeNull();
  });

  it("range: 5 ft × Strength modifier for Small, half for Medium, none for Large", () => {
    expect(throwRangeFt(16, "small")).toBe(15);
    expect(throwRangeFt(20, "tiny")).toBe(25);
    expect(throwRangeFt(16, "medium")).toBe(5);
    expect(throwRangeFt(20, "medium")).toBe(10);
    expect(throwRangeFt(8, "small")).toBe(5);
    expect(throwRangeFt(30, "large")).toBe(0);
  });

  it("the named target is used, not the nearest goblin", () => {
    const plan = planThrow("I hurl the goblin into the goblin archer", ctx());
    expect(plan).toEqual({ thrownId: "g1", targetId: "g3", distanceFt: 15, rangeFt: 15 });
    const out = constrainThrow(base, "I hurl the goblin into the goblin archer", ctx());
    expect(out.ruling.summary).toBe("hurl Goblin 1 into Goblin Archer");
    expect(out.ruling.reason).toMatch(/Goblin Archer is 15 ft away; you can throw it about 15 ft/);
    const ids = out.ruling.effects.success.map((e: any) => `${e.type}:${e.target.token}`);
    expect(ids).toEqual(["move:g1", "damage:g1", "damage:g3", "condition:g1", "condition:g3"]);
    expect(ids.some((x) => x.endsWith("g2"))).toBe(false); // the nearest other goblin is untouched
    expect(out.ruling.effects.always).toEqual(base.effects.always); // the noise stays
  });

  it("'another one' picks the nearest other goblin in range", () => {
    expect(planThrow("I hurl one goblin into another", ctx())).toMatchObject({ thrownId: "g1", targetId: "g2", distanceFt: 10 });
  });

  it("a target out of range, or a creature not in your grip, makes it impossible with the reason", () => {
    const far = constrainThrow(base, "I throw him at Goblin 4", ctx());
    expect(far.ruling.verdict).toBe("impossible");
    expect(far.ruling.reason).toMatch(/Goblin 4 is 40 ft away\. You can hurl a small creature about 15 ft/);
    expect(far.ruling.effects.success).toEqual([]);
    const notHeld = constrainThrow(base, "I hurl Goblin 4 into the archer", ctx());
    expect(notHeld.ruling.verdict).toBe("impossible");
    expect(notHeld.ruling.reason).toMatch(/Goblin 4 is 40 ft away\. You need it in your grip/);
    const big = constrainThrow(base, "I throw the ogre at the archer", ctx());
    expect(big.ruling.reason).toMatch(/Ogre is large: far too big to throw/);
  });

  it("unseen creatures can't be chosen (and aren't named back)", () => {
    const hidden = ctx({ canSee: (t) => t.id !== "g3" });
    const out = constrainThrow(base, "I hurl the goblin into the goblin archer", hidden);
    expect(out.ruling.verdict).toBe("impossible");
    expect(out.ruling.reason).toMatch(/can't see that target/);
    expect(out.ruling.reason).not.toMatch(/Archer/);
  });

  it("no creature target: the model's effects stand, but a generic 'goblin' means the one thrown", () => {
    const out = constrainThrow(base, "I fling the goblin across the room", ctx());
    expect(out.ruling.summary).toBe(base.summary);
    expect(out.ruling.effects.success.map((e: any) => e.target.token)).toEqual(["g1", "g1"]);
  });
});
