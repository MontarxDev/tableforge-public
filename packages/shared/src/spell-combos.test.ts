import { describe, expect, it } from "vitest";
import { SPELL_COMBOS, applyComboToHazards, findCombos, tagsForEffect, type ComboSource } from "./spell-combos.js";

const cell = (x: number, y: number) => ({ x, y });
const area = (x0: number, y0: number, n = 3) => {
  const out: { x: number; y: number }[] = [];
  for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) out.push({ x, y });
  return out;
};

function src(id: string, cells: { x: number; y: number }[]): ComboSource {
  return { id, tags: tagsForEffect(id), cells };
}

describe("spell combos", () => {
  it("has at least 8 combo rules", () => {
    expect(SPELL_COMBOS.length).toBeGreaterThanOrEqual(8);
  });

  it("Create Water + Fireball → steam on overlap", () => {
    const a = src("create-or-destroy-water", area(2, 2));
    const b = src("fireball", area(3, 3));
    const hits = findCombos([a, b]);
    expect(hits.some((h) => h.rule.id === "water-fire-steam")).toBe(true);
    expect(hits[0]!.cells.length).toBeGreaterThan(0);
    const applied = applyComboToHazards(hits, [{ id: "puddle", kind: "water", cells: a.cells }]);
    expect(applied.hazards.some((h) => h.kind === "steam")).toBe(true);
    expect(applied.log[0]).toMatch(/steam/i);
  });

  it("Grease + Fire Bolt → ignited grease", () => {
    const hits = findCombos([src("grease", area(0, 0)), src("fire-bolt", area(0, 0, 2))]);
    expect(hits.some((h) => h.rule.id === "grease-fire-ignite")).toBe(true);
  });

  it("Lightning Bolt + water hazard → shock", () => {
    const hits = findCombos([src("lightning-bolt", area(1, 1)), src("water", area(1, 1))]);
    expect(hits.some((h) => h.rule.id === "lightning-water-shock")).toBe(true);
  });

  it("Web + Burning Hands → burn away web", () => {
    const webCells = area(4, 4);
    const hits = findCombos([src("web", webCells), src("burning-hands", area(4, 4))]);
    expect(hits.some((h) => h.rule.id === "web-fire-burn")).toBe(true);
    const applied = applyComboToHazards(hits, [{ id: "w", kind: "web", cells: webCells }]);
    expect(applied.hazards.filter((h) => h.kind === "web").every((h) => h.cells.length === 0) || !applied.hazards.some((h) => h.kind === "web")).toBe(true);
  });

  it("Darkness + Daylight → contested", () => {
    const hits = findCombos([src("darkness", area(0, 0)), src("daylight", area(0, 0))]);
    expect(hits.some((h) => h.rule.id === "darkness-daylight-contested")).toBe(true);
  });

  it("Cone of Cold + water → ice", () => {
    const hits = findCombos([src("cone-of-cold", area(2, 2)), src("water", area(2, 2))]);
    expect(hits.some((h) => h.rule.id === "cold-water-ice")).toBe(true);
  });

  it("Acid Splash + Web → dissolve", () => {
    const hits = findCombos([src("acid-splash", area(1, 1)), src("web", area(1, 1))]);
    expect(hits.some((h) => h.rule.id === "acid-web-dissolve")).toBe(true);
  });

  it("Fireball + Entangle → burning undergrowth", () => {
    const hits = findCombos([src("fireball", area(5, 5)), src("entangle", area(5, 5))]);
    expect(hits.some((h) => h.rule.id === "fire-plant-burn")).toBe(true);
  });

  it("no bogus combo: fireball elsewhere does not touch distant water puddle", () => {
    const puddle = src("create-or-destroy-water", area(0, 0, 2));
    const ball = src("fireball", area(10, 10, 3));
    const hits = findCombos([puddle, ball]);
    expect(hits.filter((h) => h.rule.id === "water-fire-steam")).toHaveLength(0);
    const applied = applyComboToHazards(hits, [{ id: "puddle", kind: "water", cells: puddle.cells }]);
    expect(applied.hazards.some((h) => h.kind === "steam")).toBe(false);
    expect(applied.hazards.find((h) => h.id === "puddle")?.cells.length).toBe(puddle.cells.length);
  });

  it("single effect alone does not combo", () => {
    expect(findCombos([src("fireball", area(0, 0))])).toHaveLength(0);
  });
});
