import { describe, expect, it } from "vitest";
import { formatOverrideText, isOverrideAction, isOverrideKind, jumpDistance } from "./index.js";
import { derivePlay, setAttuned } from "./offline-play.js";
import { validateCharacter } from "./offline-sheet.js";

describe("DM override helpers", () => {
  it("recognizes kinds and actions", () => {
    expect(isOverrideKind("rest")).toBe(true);
    expect(isOverrideKind("nope")).toBe(false);
    expect(isOverrideAction("rest", "force_long")).toBe(true);
    expect(isOverrideAction("rest", "teleport")).toBe(false);
  });

  it("writes recap text with a reason", () => {
    const t = formatOverrideText({ kind: "rest", action: "force_long", characterName: "Mira", reason: "the story needs a dawn", actor: "dm" });
    expect(t).toMatch(/The DM/);
    expect(t).toMatch(/Mira/);
    expect(t).toMatch(/Long Rest/);
    expect(t).toMatch(/dawn/);
  });

  it("AI actor is labeled as the DM (AI)", () => {
    const t = formatOverrideText({ kind: "spell", action: "grant_slot", actor: "ai_dm", characterName: "Mira", detail: "level 2 ×1" });
    expect(t).toMatch(/The DM \(AI\)/);
  });

  it("describes range and line-of-sight overrides", () => {
    expect(isOverrideKind("range")).toBe(true);
    expect(isOverrideKind("line_of_sight")).toBe(true);
    expect(isOverrideAction("range", "allow")).toBe(true);
    expect(isOverrideAction("line_of_sight", "allow")).toBe(true);
    expect(formatOverrideText({ kind: "range", action: "allow", characterName: "Wren", reason: "the shot is legendary" })).toMatch(/beyond its usual range/);
    expect(formatOverrideText({ kind: "line_of_sight", action: "allow", characterName: "Wren", reason: "the arrow finds a crack" })).toMatch(/without line of sight/);
  });

  it("jumpDistance honors an override distance", () => {
    expect(jumpDistance(10, { running: true }).longFt).toBe(10);
    expect(jumpDistance(10, { running: true, overrideFt: 30 }).longFt).toBe(30);
    expect(jumpDistance(10, { running: true, overrideFt: 30 }).overridden).toBe(true);
  });
});

describe("sheet flags the DM override sets", () => {
  const base: any = {
    v: 1, id: "c1", name: "Mira", race: "human", background: "acolyte", abilityMethod: "standard",
    base: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    classes: [{ slug: "fighter", level: 1, skills: ["Athletics", "Survival"] }],
    hp: [], asi: [], equipment: [],
    inventory: [
      { id: "a", name: "Ring A", qty: 1, weight: 0, attuned: true, requiresAttunement: true },
      { id: "b", name: "Ring B", qty: 1, weight: 0, attuned: true, requiresAttunement: true },
      { id: "c", name: "Ring C", qty: 1, weight: 0, attuned: true, requiresAttunement: true },
      { id: "d", name: "Ring D", qty: 1, weight: 0, attuned: false, requiresAttunement: true },
    ],
  };

  it("attunement cap is waived when the DM allows extra", () => {
    const blocked = setAttuned(base, "d", true);
    expect(blocked.errors[0]).toMatch(/at most 3/);
    const allowed = setAttuned({ ...base, dmAllowExtraAttunement: true }, "d", true);
    expect(allowed.errors).toEqual([]);
    expect(allowed.c.inventory!.filter((i: any) => i.attuned)).toHaveLength(4);
    expect(validateCharacter({ ...allowed.c, dmAllowExtraAttunement: true } as any).some((e: string) => /attuned to at most 3/.test(e))).toBe(false);
  });

  it("encumbrance speed penalty is waived when the DM ignores it", () => {
    const heavy = {
      ...base,
      inventory: [{ id: "rock", name: "Boulder", qty: 1, weight: 400 }],
    };
    const over = derivePlay(heavy);
    expect(over.weight.status).toBe("over");
    expect(over.effectiveSpeed).toBe(5);
    const waived = derivePlay({ ...heavy, dmIgnoreEncumbrance: true } as any);
    expect(waived.weight.status).toBe("ok");
    expect(waived.effectiveSpeed).toBeGreaterThan(5);
  });
});
