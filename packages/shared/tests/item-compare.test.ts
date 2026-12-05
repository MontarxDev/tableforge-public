import { describe, expect, it } from "vitest";
import { compareEquip, equippedInSlot, gearSlot } from "../src/item-compare.js";
import type { SheetJson } from "../src/types.js";

const GEAR: Record<string, any> = {
  "chain-mail": { category: "armor", armorType: "heavy", baseAc: 16, dexBonus: false, properties: ["Stealth disadvantage"], stealthDisadvantage: true },
  "leather-armor": { category: "armor", armorType: "light", baseAc: 11, dexBonus: true },
  shield: { category: "armor", armorType: "shield", baseAc: 2 },
  longsword: { category: "weapon", damage: "1d8", damageType: "slashing", properties: ["Versatile (1d10)"], weaponRange: "melee", range: { normal: 5 } },
  rapier: { category: "weapon", damage: "1d8", damageType: "piercing", properties: ["Finesse"], weaponRange: "melee", range: { normal: 5 } },
};
const look = (s: string) => GEAR[s] ?? null;
const sheet = (inv: any[]): SheetJson =>
  ({
    catalogId: "dnd.srd51.ccby.v1",
    classSlug: "fighter",
    level: 1,
    maxHp: 12,
    currentHp: 12,
    ac: 13,
    abilities: { str: 16, dex: 16, con: 14, int: 10, wis: 10, cha: 8 },
    proficiencyBonus: 2,
    proficiencies: ["martial weapons", "simple weapons"],
    inventory: inv,
  }) as SheetJson;

describe("item compare", () => {
  it("classifies armor, shields and weapons", () => {
    expect(gearSlot(look("chain-mail"))).toBe("body");
    expect(gearSlot(look("shield"))).toBe("shield");
    expect(gearSlot(look("longsword"))).toBe("weapon");
  });

  it("shows AC, damage and properties when swapping leather for chain mail", () => {
    const s = sheet([
      { slug: "leather-armor", name: "Leather Armor", qty: 1, equipped: true },
      { slug: "chain-mail", name: "Chain Mail", qty: 1 },
    ]);
    expect(equippedInSlot(s, "body", look)?.slug).toBe("leather-armor");
    const view = compareEquip(s, "chain-mail", look)!;
    expect(view.currentName).toBe("Leather Armor");
    expect(view.nextName).toBe("Chain Mail");
    const ac = view.rows.find((r) => r.label === "AC")!;
    expect(ac.current).toBe("14");
    expect(ac.next).toBe("16");
    expect(ac.delta).toBe(2);
    const props = view.rows.find((r) => r.label === "Properties")!;
    expect(props.next).toMatch(/Stealth disadvantage/);
    expect(props.current).toBe("—");
  });

  it("compares a rapier against an equipped longsword", () => {
    const s = sheet([
      { slug: "longsword", name: "Longsword", qty: 1, equipped: true },
      { slug: "rapier", name: "Rapier", qty: 1 },
    ]);
    const view = compareEquip(s, "rapier", look)!;
    const dmg = view.rows.find((r) => r.label === "Damage")!;
    expect(dmg.current).toMatch(/1d8\+3 slashing/);
    expect(dmg.next).toMatch(/1d8\+3 piercing/);
    const props = view.rows.find((r) => r.label === "Properties")!;
    expect(props.current).toMatch(/Versatile/);
    expect(props.next).toMatch(/Finesse/);
  });

  it("compares first armor against unarmored when nothing is worn", () => {
    const s = sheet([{ slug: "chain-mail", name: "Chain Mail", qty: 1 }]);
    const view = compareEquip(s, "chain-mail", look)!;
    expect(view.currentName).toBe("Unarmored");
    expect(view.rows.find((r) => r.label === "AC")).toMatchObject({ current: "13", next: "16", delta: 3 });
  });
});
