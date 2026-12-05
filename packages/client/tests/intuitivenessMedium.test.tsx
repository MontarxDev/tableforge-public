import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { coachFor } from "../src/components/tutorial/TutorialCard";

describe("tutorial + stuck copy (UX #16, TF-008)", () => {
  const src = readFileSync(new URL("../src/pages/TablePage.tsx", import.meta.url), "utf8");
  const card = readFileSync(new URL("../src/components/tutorial/TutorialCard.tsx", import.meta.url), "utf8");
  const coach = readFileSync(new URL("../src/components/tutorial/CoachMark.tsx", import.meta.url), "utf8");
  it("labels the tutorial as using 2024 rules", () => {
    expect(src).toMatch(/Guided tutorial \(scripted\) · uses 2024 rules/);
  });
  it("uses short coach tips, not the card's full goal, and skips TV coach marks", () => {
    expect(card).toMatch(/COACH_TIPS/);
    expect(card).toMatch(/Type to Hesk in the box below/);
    expect(card).toMatch(/Open Spells/);
    expect(card).not.toMatch(/tipId=\{`tv:/);
    expect(coach).toMatch(/overlapsComposer/);
  });
  it("collapses the phone tutorial card to a one-line step", () => {
    expect(card).toMatch(/data-testid="tut-compact"/);
    expect(card).toMatch(/Step \{idx\}\/\{total\}/);
  });
  it("starts the phone tutorial card expanded so the step CTA is visible, and re-opens on step change", () => {
    expect(card).toMatch(/useState\(true\)/);
    expect(card).toMatch(/setPhoneOpen\(true\)/);
    expect(card).toMatch(/\[step\]/);
  });
  it("keeps the coach mark visible even if the card is collapsed", () => {
    expect(card).toMatch(/<\/section>\s*\{coach && <CoachMark/);
  });
  it("returns a short tip for the talk step", () => {
    const tip = coachFor(
      { state: { step: "talk" }, steps: [{ id: "talk", title: "Talk to Hesk", goal: "Say something to Hesk in the Story box, like “What happened here?”", coach: ["chat-input"] }] } as any,
      { caster: false },
    );
    expect(tip?.text).toBe("Type to Hesk in the box below.");
    expect(tip?.text).not.toMatch(/Say something to Hesk/);
  });
});

describe("guest reclaim and phone story (UX #17, TF-006)", () => {
  const join = readFileSync(new URL("../src/pages/JoinPage.tsx", import.meta.url), "utf8");
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const phone = readFileSync(new URL("../src/components/phone/PlayerScreen.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/components/phone/phone.css", import.meta.url), "utf8");
  const party = readFileSync(new URL("../src/components/DmPartyPanel.tsx", import.meta.url), "utf8");
  it("offers Is this you? seat reclaim and warns guests before sign-out", () => {
    expect(join).toMatch(/Sit back down as/);
    expect(join).toMatch(/reclaimCharacterId/);
    expect(app).toMatch(/signing out loses this seat/);
  });
  it("lets the DM reassign a seat", () => {
    expect(party).toMatch(/data-testid="reassign-seat"/);
    expect(party).toMatch(/characters\/\$\{selected\.id\}\/reassign/);
  });
  it("collapses scene art to a 64px banner and puts combat above the scene", () => {
    expect(phone).toMatch(/ps-combat-hud[\s\S]{0,200}ps-scene/);
    expect(css).toMatch(/\.ps-scene\.collapsed\s*\{[^}]*height:\s*64px/);
  });
});

describe("spellbook Cast buttons (tutorial spell step)", () => {
  it("names cantrip and leveled Cast buttons after the spell so Cast Light is findable", () => {
    const src = readFileSync(new URL("../src/components/spellbook/SpellbookPanel.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/aria-label=\{`Cast \$\{s\.name\}`\}/);
  });
});

describe("reaction prompt (tutorial fight)", () => {
  it("shows a decision timer, sits above the player nav, and auto-skips when time runs out", () => {
    const prompt = readFileSync(new URL("../src/components/combat/TacticalCards.tsx", import.meta.url), "utf8");
    const css = readFileSync(new URL("../src/components/combat/tactical-cards.css", import.meta.url), "utf8");
    const table = readFileSync(new URL("../src/pages/TablePage.tsx", import.meta.url), "utf8");
    expect(prompt).toMatch(/s to decide/);
    expect(css).toMatch(/html\[data-view="player"\] \.tactical-react-dock/);
    expect(table).toMatch(/reactionAsk\.expiresAt - Date\.now/);
  });
});

describe("treasure dialog", () => {
  it("closes with Escape and a Close treasure button", () => {
    const src = readFileSync(new URL("../src/components/economy/EconomyHub.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/aria-label="Close treasure"/);
    expect(src).toMatch(/e\.key === "Escape"/);
  });
});
