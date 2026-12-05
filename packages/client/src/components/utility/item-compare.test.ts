import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { CharacterTools, ItemCompareCard } from "./CharacterTools";
import { compareEquip } from "@tableforge/shared";

const catalogItems = [
  { slug: "leather-armor", name: "Leather Armor", data: { category: "armor", armorType: "light", baseAc: 11, dexBonus: true } },
  { slug: "chain-mail", name: "Chain Mail", data: { category: "armor", armorType: "heavy", baseAc: 16, dexBonus: false, stealthDisadvantage: true, properties: ["Stealth disadvantage"] } },
];

const character = {
  id: "c1",
  name: "Aelar",
  sheet: {
    catalogId: "dnd.srd51.ccby.v1",
    classSlug: "fighter",
    level: 1,
    ac: 14,
    maxHp: 12,
    currentHp: 12,
    abilities: { str: 16, dex: 16, con: 14, int: 10, wis: 10, cha: 8 },
    inventory: [
      { slug: "leather-armor", name: "Leather Armor", qty: 1, equipped: true, category: "armor" },
      { slug: "chain-mail", name: "Chain Mail", qty: 1, category: "armor" },
    ],
  },
};

describe("item compare on Wear", () => {
  it("lists Wear buttons for armor in the bag", () => {
    const html = renderToStaticMarkup(createElement(CharacterTools, { character, catalogItems, onSheet: () => {} }));
    expect(html).toContain("data-testid=\"char-tools\"");
    expect(html).toContain("equip-chain-mail");
    expect(html).toContain("Wear Chain Mail");
    expect(html).not.toContain("data-testid=\"item-compare\"");
  });

  it("shows a side-by-side AC, damage and properties comparison", () => {
    const view = compareEquip(character.sheet as any, "chain-mail", (slug) => catalogItems.find((i) => i.slug === slug)?.data ?? null)!;
    const html = renderToStaticMarkup(createElement(ItemCompareCard, { view, onConfirm: () => {}, onCancel: () => {} }));
    expect(html).toContain("data-testid=\"item-compare\"");
    expect(html).toContain("Leather Armor");
    expect(html).toContain("Chain Mail");
    expect(html).toContain("item-compare-delta");
    expect(html).toContain("+2");
    expect(html).toContain("Stealth disadvantage");
    expect(html).toContain("item-compare-confirm");
  });

  it("shows the new item beside the equipped item", () => {
    const view = compareEquip(character.sheet as any, "chain-mail", (slug) => catalogItems.find((i) => i.slug === slug)?.data ?? null)!;
    const html = renderToStaticMarkup(createElement(ItemCompareCard, { view, onConfirm: () => {}, onCancel: () => {} }));
    expect(html).toContain("item-compare--tips");
    expect(html).toContain("Equipped");
    expect(html).toContain("is-next");
    expect(html).toContain("is-current");
  });

});
