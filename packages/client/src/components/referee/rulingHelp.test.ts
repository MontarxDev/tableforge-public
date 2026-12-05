import { describe, it, expect } from "vitest";
import { explainRuling } from "./rulingHelp";
import type { RulingView } from "./useRulings";

const base = (over: Omit<Partial<RulingView>, "ruling"> & { ruling?: object } = {}): RulingView => {
  const { ruling, ...rest } = over;
  return {
    id: "r1",
    characterId: "c1",
    characterName: "Bram",
    userId: "u1",
    action: "I climb onto the roof",
    status: "pending",
    createdAt: new Date().toISOString(),
    line: "Bram: climb onto the roof",
    result: null,
    bonus: 5,
    ...rest,
    ruling: {
      verdict: "check",
      summary: "climb onto the roof",
      reason: "Slick.",
      check: { type: "skill", ability: "str", skill: "Athletics", dc: 12, difficulty: "Medium" },
      mode: "normal",
      time: { cost: "action" },
      onSuccess: "Up.",
      onFailure: "Down.",
      ...(ruling as object),
    } as any,
  };
};

describe("explainRuling", () => {
  it("explains a skill check, the odds, the action cost, and the player's choices", () => {
    const tips = explainRuling(base(), { mine: true });
    const text = tips.map((t) => `${t.title}. ${t.text}`).join(" ");
    expect(text).toMatch(/Athletics check/);
    expect(text).toMatch(/Strength/);
    expect(text).toMatch(/need 12 or higher \(Medium\)/);
    expect(text).toMatch(/about \d+%/);
    expect(text).toMatch(/Action/);
    expect(text).toMatch(/Roll makes the check/);
    expect(text).toMatch(/Never mind/);
    expect(tips.some((t) => t.title === "Advantage")).toBe(false);
  });

  it("explains advantage, a used-up action, and a saving throw", () => {
    const adv = explainRuling(base({ ruling: { mode: "advantage", modeReason: "Help from a friend" }, math: { parts: [], line: "+5", mode: "advantage", modeReasons: ["Help from a friend"] } as any }), { mine: true });
    expect(adv.some((t) => t.title === "Advantage" && /two d20s/.test(t.text) && /help from a friend/.test(t.text))).toBe(true);
    const blocked = explainRuling(base({ economy: { slot: "action", ok: false, reason: "already acted" } }), { mine: true });
    expect(blocked.some((t) => t.title === "Used up" && /already used your action/.test(t.text) && /DM can still allow/.test(t.text))).toBe(true);
    const save = explainRuling(base({ bonus: 2, ruling: { verdict: "check", summary: "hold your breath", reason: "", check: { type: "save", ability: "con", dc: 15, difficulty: "Hard" }, mode: "normal", time: { cost: "action" }, onSuccess: "Ok.", onFailure: "Gasp." } }), { mine: true });
    expect(save[0].text).toMatch(/Constitution/);
    expect(save[0].text).toMatch(/saving throw/);
    expect(save[0].text).toMatch(/15 or higher/);
  });

  it("explains an attack roll and a hit or miss once the die is in", () => {
    const pending = explainRuling(base({ ruling: { attack: { weapon: "longsword", targetName: "the goblin", damage: "1d8+3", ability: "str", proficient: true, attackBonus: 5 }, check: { type: "ability", ability: "str", dc: 15, difficulty: "" } } }), { mine: true });
    expect(pending[0].text).toMatch(/attack roll with longsword against the goblin/);
    expect(pending[0].text).toMatch(/Armor Class is 15/);
    const hit = explainRuling(base({ status: "resolved", result: { outcome: "success", total: 18, dc: 15, text: "Hit." }, ruling: { attack: { weapon: "longsword", targetName: "the goblin", damage: "1d8+3", ability: "str", proficient: true, attackBonus: 5 }, check: { type: "ability", ability: "str", dc: 15, difficulty: "" } } }), { mine: true });
    expect(hit[0].text).toMatch(/total of 18/);
    expect(hit[0].text).toMatch(/hits/);
    const miss = explainRuling(base({ status: "resolved", result: { outcome: "failure", total: 9, dc: 15, text: "Miss." }, ruling: { attack: { weapon: "longsword", targetName: "the goblin", damage: "1d8+3", ability: "str", proficient: true, attackBonus: 5 } } }), { mine: true });
    expect(miss[0].text).toMatch(/misses/);
    const fail5 = explainRuling(base({ status: "resolved", result: { outcome: "fail_by_5", total: 6, dc: 12, text: "Fall." } }), { mine: true });
    expect(fail5[0].text).toMatch(/at least 5 short/);
  });
});
