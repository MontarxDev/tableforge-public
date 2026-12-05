import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SurpriseScreen } from "../src/components/combat/SurpriseScreen";
import { surfaceChipText, heightMark } from "../src/components/battlemap/world-layer";

describe("surprise screen + map overlays", () => {
  it("lists each creature with its label", () => {
    const html = renderToStaticMarkup(<SurpriseScreen combat={{ id: "c", round: 1, combatants: [{ id: "a", name: "Goblin", label: "Goblin A", conditions: [] }, { id: "b", name: "Ava", conditions: [] }] }} />);
    expect(html).toContain("Goblin A");
    expect(html).toContain("Stealth totals");
    expect(html).toContain('data-testid="surprise-apply"');
  });
  it("surface chips and high ground marks", () => {
    expect(surfaceChipText("grease")).toBe("Grease · DEX 10 or prone");
    expect(surfaceChipText("water")).toMatch(/difficult/);
    expect(surfaceChipText("smoke")).toBeNull();
    expect(heightMark(0, 10)).toBe("high");
    expect(heightMark(10, 0)).toBe("low");
    expect(heightMark(0, 5)).toBeNull();
  });
});
