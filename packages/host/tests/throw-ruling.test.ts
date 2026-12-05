import { describe, it, expect, vi } from "vitest";
import { getActiveMap, saveMap } from "../src/services/battlemap";
import { setup, townMap } from "./helpers/referee";

// The model's typical answer: generic "goblin" targets (which used to land on the nearest goblin).
const MODEL = JSON.stringify({
  verdict: "check",
  summary: "hurl the goblin into another goblin",
  reason: "You need a grip first and real strength.",
  check: { type: "skill", ability: "str", skill: "Athletics", dc: 15, difficulty: "Medium" },
  mode: "normal",
  time: { cost: "action" },
  onSuccess: "It flies into its friend.",
  onFailure: "It squirms free.",
  onFailBy5: "You stumble.",
  effects: {
    always: [{ type: "stimulus", kind: "noise", loudness: "loud", text: "a crash" }],
    success: [
      { type: "damage", target: { token: "goblin" }, dice: "1d4", damageType: "bludgeoning" },
      { type: "condition", target: { token: "goblin" }, condition: "prone" },
    ],
    failure: [],
    failBy5: [],
  },
});

async function arena() {
  const s = await setup(() => MODEL);
  const m = townMap(s, false);
  // Bram (Str 16) at (7,8): Goblin 1 next to him, Goblin 2 the nearest other goblin (10 ft), the archer 15 ft off, Goblin 4 at 40 ft.
  saveMap(s.db, {
    ...m,
    tokens: [
      ...m.tokens.filter((t) => t.kind === "pc"),
      { id: "g1", name: "Goblin 1", kind: "monster", x: 8, y: 8, size: 1, monsterSlug: "goblin-warrior", hp: 10, maxHp: 10 },
      { id: "g2", name: "Goblin 2", kind: "monster", x: 7, y: 10, size: 1, monsterSlug: "goblin-warrior", hp: 10, maxHp: 10 },
      { id: "g3", name: "Goblin Archer", kind: "monster", x: 4, y: 8, size: 1, monsterSlug: "goblin-warrior", hp: 10, maxHp: 10 },
      { id: "g4", name: "Goblin 4", kind: "monster", x: 7, y: 0, size: 1, monsterSlug: "goblin-warrior", hp: 10, maxHp: 10 },
    ],
  });
  return s;
}

describe("throwing a creature uses the chosen target", () => {
  it("the card names both creatures and the roll hits the one the player picked", async () => {
    const s = await arena();
    const chat = await s.req("POST", `/sessions/${s.session.id}/chat`, s.player.token, { message: "I try to hurl the goblin into the goblin archer" });
    const card = chat.body.ruling;
    expect(card.ruling.summary).toBe("hurl Goblin 1 into Goblin Archer");
    expect(card.ruling.reason).toMatch(/Goblin Archer is 15 ft away; you can throw it about 15 ft/);
    // The DM sees the pinned effects.
    const dmView = (await s.req("GET", `/rulings/${card.id}`, s.dm.token)).body.ruling;
    expect(dmView.dm.effects.success.map((e: any) => `${e.type}:${e.target.token}`)).toEqual(["move:g1", "damage:g1", "damage:g3", "condition:g1", "condition:g3"]);
    vi.spyOn(Math, "random").mockReturnValue(0.99); // natural 20
    const roll = await s.req("POST", `/rulings/${card.id}/roll`, s.player.token, {});
    expect(roll.status).toBe(200);
    expect(roll.body.ruling.result.outcome).toBe("success");
    const after = getActiveMap(s.db, s.campaign.id)!;
    const by = (id: string) => after.tokens.find((t) => t.id === id)!;
    expect(by("g3").conditions).toContain("prone");
    expect(by("g3").hp).toBeLessThan(10);
    expect(by("g1").conditions).toContain("prone");
    expect(Math.max(Math.abs(by("g1").x - by("g3").x), Math.abs(by("g1").y - by("g3").y))).toBe(1); // landed beside the archer
    expect(by("g2").conditions ?? []).not.toContain("prone"); // the nearest goblin is untouched
    expect(by("g2").hp).toBe(10);
  });

  it("a target out of range is refused on the card, before any roll", async () => {
    const s = await arena();
    const chat = await s.req("POST", `/sessions/${s.session.id}/chat`, s.player.token, { message: "I try to throw Goblin 1 at Goblin 4" });
    const card = chat.body.ruling;
    expect(card.ruling.verdict).toBe("impossible");
    expect(card.ruling.reason).toMatch(/Goblin 4 is 40 ft away\. You can hurl a small creature about 15 ft/);
    expect(getActiveMap(s.db, s.campaign.id)!.tokens.find((t) => t.id === "g1")!.x).toBe(8); // nothing happened
  });
});
