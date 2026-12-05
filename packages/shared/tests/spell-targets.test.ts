import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spellTargetError, spellTargeting, type SpellEntity } from "../src";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs/dnd.srd521.ccby.v1/entities/spell.json");
const SPELLS: SpellEntity[] = JSON.parse(readFileSync(root, "utf8"));
const spell = (slug: string) => SPELLS.find((s) => s.slug === slug)!;

describe("spell target limits", () => {
  it("reads choose-N, upcast, volleys, and areas from the spell text", () => {
    expect(spellTargeting(spell("bless"), 1).limit).toBe(3);
    expect(spellTargeting(spell("bless"), 2).limit).toBe(4);
    expect(spellTargeting(spell("bane"), 1).limit).toBe(3);
    expect(spellTargeting(spell("bane"), 3).limit).toBe(5);
    expect(spellTargeting(spell("aid"), 2).limit).toBe(3);
    expect(spellTargeting(spell("heroism"), 1).limit).toBe(1);
    expect(spellTargeting(spell("heroism"), 2).limit).toBe(2);
    expect(spellTargeting(spell("shield-of-faith"), 1).limit).toBe(1);
    expect(spellTargeting(spell("protection-from-evil-and-good"), 1).limit).toBe(1);
    expect(spellTargeting(spell("protection-from-evil-and-good"), 1).willing).toBe(true);
    expect(spellTargeting(spell("mass-healing-word"), 3).limit).toBe(6);
    expect(spellTargeting(spell("haste"), 3).limit).toBe(1);
    expect(spellTargeting(spell("haste"), 3).see).toBe(true);
    expect(spellTargeting(spell("hold-person"), 2).limit).toBe(1);
    expect(spellTargeting(spell("hold-person"), 3).limit).toBe(2);
    expect(spellTargeting(spell("magic-missile"), 1).volley).toEqual({ count: 3, noun: "dart" });
    expect(spellTargeting(spell("magic-missile"), 2).volley?.count).toBe(4);
    expect(spellTargeting(spell("scorching-ray"), 2).volley).toEqual({ count: 3, noun: "ray" });
    expect(spellTargeting(spell("scorching-ray"), 3).volley?.count).toBe(4);
    expect(spellTargeting(spell("eldritch-blast"), 0, 1).volley?.count).toBe(1);
    expect(spellTargeting(spell("eldritch-blast"), 0, 5).volley?.count).toBe(2);
    expect(spellTargeting(spell("eldritch-blast"), 0, 17).volley?.count).toBe(4);
    expect(spellTargeting(spell("fireball"), 3).limit).toBeNull();
    expect(spellTargeting(spell("fireball"), 3).area).toBe(true);
    expect(spellTargeting(spell("mass-heal"), 9).limit).toBeNull();
    expect(spellTargeting(spell("shield"), 1).selfOnly).toBe(true);
  });

  it("rejects an over-long list and does not require the caster", () => {
    const bless = spellTargeting(spell("bless"), 1);
    expect(spellTargetError("Bless", bless, ["a", "b", "c", "d"])).toMatch(/up to 3/);
    expect(spellTargetError("Bless", bless, ["a", "b", "c"])).toBeNull();
    const missile = spellTargeting(spell("magic-missile"), 1);
    expect(spellTargetError("Magic Missile", missile, ["a", "b", "c", "d"])).toMatch(/over the limit/);
    expect(spellTargetError("Magic Missile", missile, ["a", "a", "b"])).toBeNull();
    expect(spellTargetError("Shield", spellTargeting(spell("shield"), 1), ["other"], "caster")).toMatch(/only affects the caster/);
  });
});
