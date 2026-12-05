import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { spendEconomy, restoreEconomy, spendMovement, type CombatState } from "@tableforge/shared";
import { RulingCard } from "../src/components/referee/RulingCard";
import { EconomyPips } from "../src/components/combat/EconomyPips";
import type { RulingView } from "../src/components/referee/useRulings";

const card = (over: Partial<RulingView> = {}): RulingView => ({
  id: "r1",
  characterId: "c1",
  characterName: "Bram",
  userId: "u1",
  action: "I kick the barrel at it",
  status: "pending",
  createdAt: new Date().toISOString(),
  line: "Bram: kick the barrel",
  ruling: {
    verdict: "check",
    summary: "kick the barrel",
    reason: "Uncertain.",
    check: { type: "skill", ability: "str", skill: "Athletics", dc: 12, difficulty: "Medium" },
    mode: "normal",
    time: { cost: "action" },
    onSuccess: "It rolls into the goblin.",
    onFailure: "It wobbles.",
  } as any,
  result: null,
  bonus: 5,
  economy: { slot: "action", ok: false, reason: "Bram has already used their action this turn" },
  ...over,
});
const noop = () => {};

describe("ruling card: action economy", () => {
  it("a player with no action left sees why, and can't roll until the DM allows it", () => {
    const html = renderToStaticMarkup(<RulingCard r={card()} mine isDm={false} onGone={noop} onChanged={noop} />);
    expect(html).toContain("No action left");
    expect(html).toContain("Bram has already used their action this turn");
    expect(html).toContain("The DM can still allow it");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="ruling-roll"/);
    expect(html).toContain("Waiting on the DM");
  });
  it("the DM gets an Allow anyway button", () => {
    const html = renderToStaticMarkup(<RulingCard r={card()} mine={false} isDm onGone={noop} onChanged={noop} />);
    expect(html).toContain("Allow anyway · Roll for Bram");
    expect(html).toContain("You can allow it anyway");
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-testid="ruling-roll"/);
  });
  it("with the slot available the card is the normal roll", () => {
    const html = renderToStaticMarkup(<RulingCard r={card({ economy: { slot: "action", ok: true } })} mine isDm={false} onGone={noop} onChanged={noop} />);
    expect(html).not.toContain("No action left");
    expect(html).toContain("Roll Athletics");
  });
  it("a waiting no-roll action shows what happens (no fake failure branch)", () => {
    const r = card({ ruling: { ...card().ruling, verdict: "feasible", check: undefined, time: { cost: "bonus_action" } } as any, economy: { slot: "bonus", ok: false, reason: "Bram has already used their bonus action this turn" } });
    const html = renderToStaticMarkup(<RulingCard r={r} mine={false} isDm onGone={noop} onChanged={noop} />);
    expect(html).toContain("No bonus action left");
    expect(html).toContain("What happens");
    expect(html).not.toContain("It wobbles");
    expect(html).toContain("Allow anyway");
  });
});

const fight = (): CombatState => ({
  id: "f1",
  sessionId: "s1",
  round: 1,
  turnIndex: 0,
  status: "active",
  combatants: [
    { id: "c1", name: "Bram", initiative: 18, hp: 20, maxHp: 20, conditions: [], isPc: true },
    { id: "g1", name: "Goblin", initiative: 10, hp: 7, maxHp: 7, conditions: [], isPc: false },
  ],
});

describe("tracker pips", () => {
  it("show what's left on the turn, the reaction off-turn, and movement left", () => {
    const st = spendEconomy(fight(), "c1", "action", "Attack");
    const html = renderToStaticMarkup(<EconomyPips state={st} combatantId="c1" canEdit={false} movement={{ movedFt: 20, speedFt: 30 }} />);
    expect(html).toContain('aria-label="Action: used"');
    expect(html).toContain('aria-label="Bonus action: available"');
    expect(html).toContain('aria-label="Reaction: available"');
    expect(html).toContain("10 ft");
    expect(html).toContain("Used: Attack");
    expect(html).not.toContain("<button"); // players: read-only
    const gob = renderToStaticMarkup(<EconomyPips state={st} combatantId="g1" canEdit={false} />);
    expect(gob).toContain("Action: on their turn");
    expect(gob).toContain("Reaction: available");
  });
  it("the DM gets tappable pips and a grant button; a granted action shows a second pip", () => {
    const st = restoreEconomy(spendEconomy(fight(), "c1", "action"), "c1", "action", { extra: true });
    const html = renderToStaticMarkup(<EconomyPips state={st} combatantId="c1" canEdit />);
    expect(html).toContain("Action 1: available");
    expect(html).toContain("Action 2: used");
    expect(html).toContain("Grant an extra action this turn");
  });
  it("without a map, movement comes from speed and the DM spends it by hand; on a map the token rules", () => {
    const st = spendMovement({ ...fight(), combatants: fight().combatants.map((c) => (c.id === "c1" ? { ...c, speedFt: 25 } : c)) }, "c1", 10);
    const dm = renderToStaticMarkup(<EconomyPips state={st} combatantId="c1" canEdit />);
    expect(dm).toContain("15 ft");
    expect(dm).toContain("Bram moves 5 ft");
    expect(dm).toContain("Give Bram 5 ft back");
    expect(dm).toContain("Bram Dashes");
    const player = renderToStaticMarkup(<EconomyPips state={st} combatantId="c1" canEdit={false} />);
    expect(player).toContain("15 ft");
    expect(player).not.toContain("moves 5 ft");
    const onMap = renderToStaticMarkup(<EconomyPips state={st} combatantId="c1" canEdit movement={{ movedFt: 5, speedFt: 30 }} />);
    expect(onMap).toContain("25 ft");
    expect(onMap).not.toContain("moves 5 ft"); // measured on the map, not by hand
    const gob = renderToStaticMarkup(<EconomyPips state={st} combatantId="g1" canEdit />);
    expect(gob).not.toContain(" ft<"); // not its turn
  });
});
