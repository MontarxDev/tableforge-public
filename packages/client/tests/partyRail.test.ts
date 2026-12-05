import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { currentPartyIds, partyRailHp, type PartyRailMember } from "../src/components/hud/PartyRail";

const bar = readFileSync(new URL("../src/components/combat/TurnOrderBar.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/components/combat/turn-order.css", import.meta.url), "utf8");
const page = readFileSync(new URL("../src/pages/TablePage.tsx", import.meta.url), "utf8");

describe("Gilded Tome initiative ribbon and party rail", () => {
  it("shows readable hit-point numbers on the turn bar", () => {
    expect(bar).toContain('className="tob-hp-text"');
    expect(css).toMatch(/\.tob-hp-text\s*\{/);
    expect(css).toMatch(/font-variant-numeric:\s*tabular-nums/);
  });

  it("paints oval portraits and a gold current-turn halo on the stage ribbon", () => {
    expect(css).toMatch(/\.table-stage \.tob-art[\s\S]*border-radius:\s*50%\s*\/\s*42%/);
    expect(css).toMatch(/\.tob-tok\.is-current \.tob-art[\s\S]*--tf-c-gold/);
  });

  it("wires the left party rail into the stage", () => {
    expect(page).toContain("<PartyRail");
    expect(page).toContain("currentPartyIds(party, combat)");
  });

  it("reports hit points and bloodied or down tone for a rail medallion", () => {
    const member = (cur: number, max: number): PartyRailMember => ({
      id: "c1",
      name: "Mina",
      sheet: { currentHp: cur, maxHp: max },
    });
    expect(partyRailHp(member(18, 20))).toEqual({ text: "18/20", pct: 90, tone: "ok" });
    expect(partyRailHp(member(8, 20))?.tone).toBe("bloodied");
    expect(partyRailHp(member(0, 20))?.tone).toBe("down");
    expect(partyRailHp({ id: "c1", name: "Mina" })).toBeNull();
  });

  it("matches the current turn to a party member by id or name", () => {
    const party = [
      { id: "pc-1", name: "Mina" },
      { id: "pc-2", name: "Tor" },
    ];
    expect(currentPartyIds(party, { combatants: [{ id: "x", name: "Mina", current: true }] })).toEqual(["pc-1"]);
    expect(currentPartyIds(party, { combatants: [{ id: "pc-2", name: "Tor" }], turnIndex: 0 })).toEqual(["pc-2"]);
    expect(currentPartyIds(party, { combatants: [{ id: "gob", name: "Goblin", current: true }] })).toEqual([]);
  });
});
