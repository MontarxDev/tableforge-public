import { describe, it, expect } from "vitest";
import {
  attackOdds,
  coverBetween,
  formatChancePct,
  formatSaveOddsSummary,
  rollModeFromSources,
  saveFailOdds,
  successChance,
} from "../src/chance";
import type { BattleMap, MapToken } from "../src/battlemap";

const tok = (over: Partial<MapToken> = {}): MapToken =>
  ({ id: "a", name: "A", kind: "pc", x: 0, y: 0, size: 1, ...over }) as MapToken;

const map = (tokens: MapToken[], props: { x: number; y: number; cover: "half" | "three_quarters" | "total"; state?: string }[] = []): BattleMap =>
  ({
    id: "m",
    campaignId: "c",
    tokens,
    world: {
      props: props.map((p, i) => ({
        id: `p${i}`,
        name: "Crate",
        kind: "crate",
        x: p.x,
        y: p.y,
        cells: [{ x: p.x, y: p.y }],
        cover: p.cover,
        state: p.state ?? "intact",
      })),
    },
  }) as BattleMap;

describe("successChance", () => {
  it("is the same d20 math the ruling card uses (DC 15, +5 → 55%)", () => {
    expect(successChance(15, 5)).toBe(0.55);
    expect(formatChancePct(0.55)).toBe("55%");
    expect(successChance(15, 5, "advantage")).toBeCloseTo(1 - 0.45 * 0.45);
    expect(successChance(15, 5, "disadvantage")).toBeCloseTo(0.55 * 0.55);
    expect(successChance(1, 20)).toBe(1);
    expect(successChance(30, 0)).toBe(0);
  });
  it("cancels Advantage against Disadvantage", () => {
    expect(rollModeFromSources([{ label: "Prone", kind: "adv" }, { label: "Long range", kind: "dis" }])).toEqual({ mode: "normal", cancelled: true });
    expect(rollModeFromSources([{ label: "Prone", kind: "adv" }]).mode).toBe("advantage");
  });
});

describe("attack and save odds", () => {
  it("applies cover as an AC bonus and labels the chance", () => {
    const hit = attackOdds({ attackBonus: 5, ac: 15 });
    expect(hit).toMatchObject({ chance: 0.55, label: "55% to hit", mode: "normal" });
    const half = attackOdds({ attackBonus: 5, ac: 15, cover: "half" });
    expect(half).toMatchObject({ chance: 0.45, effectiveAc: 17, label: "45% to hit (half cover)" });
    const three = attackOdds({ attackBonus: 5, ac: 15, cover: "three_quarters" });
    expect(three?.chance).toBe(0.3);
    expect(three?.label).toMatch(/30% to hit \(three-quarters cover\)/);
    expect(attackOdds({ attackBonus: 5, ac: 15, cover: "total" })?.label).toBe("0% to hit (total cover)");
  });
  it("includes Advantage / Disadvantage in the label", () => {
    expect(attackOdds({ attackBonus: 5, ac: 15, sources: [{ label: "Prone", kind: "adv" }] })?.label).toBe("80% to hit (Advantage)");
    expect(attackOdds({ attackBonus: 5, ac: 15, cover: "half", sources: [{ label: "Long range", kind: "dis" }] })?.label).toBe(
      "20% to hit (Disadvantage, half cover)",
    );
  });
  it("omits the percentage when AC or the attack bonus is unknown", () => {
    expect(attackOdds({ attackBonus: 5, ac: null })).toBeNull();
    expect(attackOdds({ attackBonus: undefined, ac: 15 })).toBeNull();
  });
  it("gives the chance each target fails a save, and omits it when the bonus is unknown", () => {
    const gob = saveFailOdds({ dc: 14, saveBonus: 2, name: "Goblin" });
    expect(gob).toMatchObject({ chance: 0.55, label: "Goblin 55% fail DC 14" });
    const restrained = saveFailOdds({ dc: 14, saveBonus: 2, name: "Goblin", sources: [{ label: "Restrained", kind: "dis" }] });
    expect(restrained?.label).toMatch(/Disadvantage/);
    expect(saveFailOdds({ dc: 14, saveBonus: null, name: "Goblin" })).toBeNull();
    expect(formatSaveOddsSummary([gob!, saveFailOdds({ dc: 14, saveBonus: -1, name: "Ogre" })!])).toBe("55–70% fail");
    expect(formatSaveOddsSummary([gob!, gob!])).toBe("55% fail");
  });
});

describe("coverBetween", () => {
  const a = tok({ id: "a", x: 0, y: 0 });
  const b = tok({ id: "b", kind: "monster", x: 4, y: 0 });
  it("reads cover from a prop on the line, and treats an intervening creature as half cover", () => {
    expect(coverBetween(map([a, b]), a, b)).toBe("none");
    expect(coverBetween(map([a, b], [{ x: 2, y: 0, cover: "half" }]), a, b)).toBe("half");
    expect(coverBetween(map([a, b], [{ x: 2, y: 0, cover: "three_quarters" }]), a, b)).toBe("three_quarters");
    expect(coverBetween(map([a, b], [{ x: 2, y: 0, cover: "half", state: "broken" }]), a, b)).toBe("none");
    const mid = tok({ id: "mid", kind: "monster", name: "Cover", x: 2, y: 0 });
    expect(coverBetween(map([a, mid, b]), a, b)).toBe("half");
    const down = tok({ id: "mid", kind: "monster", name: "Down", x: 2, y: 0, status: "down", hp: 0, maxHp: 10 });
    expect(coverBetween(map([a, down, b]), a, b)).toBe("none");
  });
});
