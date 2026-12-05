import { describe, it, expect } from "vitest";
import { resolveDraftDamage, resolutionLine } from "../src/services/copilot-proposals";

const seq = (...v: number[]) => { let i = 0; return () => v[i++ % v.length]; };
// rng value r -> 1 + floor(r*sides)
const d20 = (n: number) => (n - 1) / 20 + 0.001;
const lookup = (name: string) => (name.toLowerCase() === "goblin" ? { name: "Goblin", ac: 15, saveMods: { dex: 2 } } : name === "Ghost" ? { name: "Ghost", ac: null } : null);

describe("co-pilot damage needs an engine roll", () => {
  it("rejects bare damage numbers with no attack or save", () => {
    const out = resolveDraftDamage([{ target: "Goblin", amount: 7 }, { target: "Goblin", dice: "1d6+2" }], lookup);
    expect(out.damage).toHaveLength(0);
    expect(out.rejected.map((r) => r.reason)).toEqual([expect.stringMatching(/no damage dice/), expect.stringMatching(/no attack roll or saving throw/)]);
  });
  it("rolls attack vs AC: miss deals 0, hit rolls dice, model amount ignored", () => {
    const miss = resolveDraftDamage([{ target: "goblin", dice: "1d8+3", attackBonus: 5, amount: 99 }], lookup, seq(d20(9)));
    expect(miss.damage[0]).toMatchObject({ target: "Goblin", amount: 0, resolution: { kind: "attack", total: 14, vsAc: 15, hit: false } });
    const hit = resolveDraftDamage([{ target: "Goblin", dice: "1d8+3", attackBonus: 5, amount: 99 }], lookup, seq(d20(10), 0.5));
    expect(hit.damage[0].resolution).toMatchObject({ hit: true, crit: false, rolls: [5] });
    expect(hit.damage[0].amount).toBe(8);
    expect(resolutionLine(hit.damage[0])).toContain("vs AC 15");
  });
  it("nat 20 crits double the dice; nat 1 always misses", () => {
    const crit = resolveDraftDamage([{ target: "Goblin", dice: "1d8+3", attackBonus: -5 }], lookup, seq(d20(20), 0.5, 0.5));
    expect(crit.damage[0].resolution).toMatchObject({ crit: true, hit: true });
    expect(crit.damage[0].amount).toBe(13);
    const fumble = resolveDraftDamage([{ target: "Goblin", dice: "1d8", attackBonus: 20 }], lookup, seq(d20(1)));
    expect(fumble.damage[0].amount).toBe(0);
  });
  it("saves: failure full, success half", () => {
    const fail = resolveDraftDamage([{ target: "Goblin", dice: "8d6", save: { ability: "dex", dc: 15 } }], lookup, seq(d20(5), ...Array(8).fill(0.5)));
    expect(fail.damage[0].resolution).toMatchObject({ kind: "save", saved: false, mod: 2 });
    expect(fail.damage[0].amount).toBe(32);
    const ok = resolveDraftDamage([{ target: "Goblin", dice: "8d6", save: { ability: "dex", dc: 15 } }], lookup, seq(d20(15), ...Array(8).fill(0.5)));
    expect(ok.damage[0].amount).toBe(16);
  });
  it("rejects unknown targets and attacks on unknown AC", () => {
    const out = resolveDraftDamage([{ target: "Dragon", dice: "1d6", attackBonus: 3 }, { target: "Ghost", dice: "1d6", attackBonus: 3 }], lookup);
    expect(out.rejected.map((r) => r.reason)).toEqual(["unknown target", "target AC unknown"]);
  });
});
