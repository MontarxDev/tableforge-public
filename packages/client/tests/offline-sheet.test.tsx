import { describe, it, expect, beforeAll } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { offlineSheet as O } from "@tableforge/shared";
import { GameSheet } from "../src/components/offline/GameSheet";
import { Builder, LevelUp, OfflineCharacters, Sheet } from "../src/components/offline/OfflineCharacters";

beforeAll(() => {
  const m = new Map<string, string>();
  (globalThis as any).localStorage ??= { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) };
});
const walk = (cls: string, to: number) => { let c = O.suggestNewCharacter(cls, { name: "Test" }); for (let l = 2; l <= to; l++) c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, cls)); return c; };

describe("offline character UI", () => {
  it("list + builder render offline", () => {
    expect(renderToStaticMarkup(<OfflineCharacters />)).toContain("New character");
    const b = renderToStaticMarkup(<Builder onCancel={() => {}} onSaved={() => {}} />);
    expect(b).toContain("Point buy (27)");
    expect(b).toContain("Starting equipment");
  });
  it("sheet shows derived numbers + level up + check my numbers", () => {
    const c = walk("wizard", 5);
    const d = O.deriveSheet(c);
    const html = renderToStaticMarkup(<Sheet c={c} onBack={() => {}} onLevelUp={() => {}} onChange={() => {}} />);
    expect(html).toContain("Level up");
    expect(html).toContain("Initiative");
    expect(html).toContain(`${d.maxHp}<span>/${d.maxHp}</span>`);
    expect(html).toContain("Advantage");
    expect(html).toContain("Short rest");
    expect(html).toContain("Inventory");
  });
  it("level-up wizard shows HP choice, ASI at fighter 4 and slot change for a caster", () => {
    const f = renderToStaticMarkup(<LevelUp c={walk("fighter", 3)} onDone={() => {}} />);
    expect(f).toContain("Take the average: 6");
    expect(f).toContain("Ability Score Improvement or feat");
    const w = renderToStaticMarkup(<LevelUp c={walk("cleric", 2)} onDone={() => {}} />);
    expect(w).toContain("Spell slots 3 → <b>4/2</b>");
  });
});

describe("in-game sheet", () => {
  it("renders the synced phone sheet with host HP and loot", () => {
    const c = walk("fighter", 2);
    const html = renderToStaticMarkup(<GameSheet characterId="x" sheet={{ offlineSheet: c, currentHp: 4, conditions: [], inventory: [{ slug: "potion-of-healing", name: "Potion of Healing", qty: 1 }] }} onRoll={async () => null} onSheetChanged={() => {}} />);
    expect(html).toContain("Synced with the table");
    expect(html).toContain("4<span>/");
  });
});
