import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assignDollSlots, slotForItem } from "../src/components/hud/PaperDoll";

const play = readFileSync(new URL("../src/components/offline/PlaySheet.tsx", import.meta.url), "utf8");
const sheet = readFileSync(new URL("../src/components/CharacterSheet.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/components/hud/sheet-gilded.css", import.meta.url), "utf8");

describe("Gilded Tome character sheet and paper doll", () => {
  it("places equipped armor, weapons, shields and rings in the right wells", () => {
    expect(slotForItem({ name: "Chain Mail", ref: { kind: "armor" } })).toBe("armor");
    expect(slotForItem({ name: "Longsword", ref: { kind: "weapon" } })).toBe("main");
    expect(slotForItem({ name: "Shield" })).toBe("off");
    expect(slotForItem({ name: "Longbow" })).toBe("ranged");
    const map = assignDollSlots([
      { name: "Leather Armor", equipped: true, ref: { kind: "armor" } },
      { name: "Dagger", equipped: true, ref: { kind: "weapon" } },
      { name: "Ring of Protection", equipped: true },
      { name: "Ring of Jumping", equipped: true },
      { name: "Stowed cloak", equipped: false },
    ]);
    expect(map.armor?.name).toBe("Leather Armor");
    expect(map.main?.name).toBe("Dagger");
    expect(map["ring-l"]?.name).toBe("Ring of Protection");
    expect(map["ring-r"]?.name).toBe("Ring of Jumping");
    expect(map.cloak).toBeUndefined();
  });

  it("uses a 3-column desktop layout with a framed paper doll", () => {
    expect(play).toContain('className="layout oc oc-sheet oc-gilded"');
    expect(play).toContain("<PaperDoll");
    expect(play).toContain("oc-columns");
    expect(sheet).toContain("cs-gilded cs-columns");
    expect(sheet).toContain("<PaperDoll");
    expect(css).toMatch(/grid-template-columns:\s*minmax\(16rem, 1fr\) 20rem minmax\(16rem, 1fr\)/);
    expect(css).toContain(".paper-doll");
  });
});
