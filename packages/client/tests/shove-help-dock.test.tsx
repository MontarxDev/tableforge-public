import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { helpAimProfile, shoveAimProfile, type BattleMap, type MapToken } from "@tableforge/shared";
import { ActionDock } from "../src/components/battlemap/AimLayer";

const token = { id: "t1", name: "Mira", kind: "pc", x: 2, y: 2, size: 1, speedFt: 30 } as MapToken;
const map = { id: "m", campaignId: "c", cols: 10, rows: 10, tiles: Array.from({ length: 10 }, () => ".".repeat(10)), tokens: [token], templates: [], fog: { enabled: false, revealed: [] }, version: 1 } as unknown as BattleMap;
const resources = { speedFt: 30, leftFt: 30, dashFt: 0, movedFt: 0, action: { left: 1, max: 1 }, bonus: { left: 1, max: 1 }, reaction: { left: 1, max: 1 }, slots: [], ac: 16, jump: { runLongFt: 16, standLongFt: 8, runHighFt: 5, standHighFt: 2 } };
const actions = { characterId: "c1", name: "Mira", tokenId: "t1", weapons: [], spells: [], utilities: [shoveAimProfile({ edition: "2024", saveDc: 14 }), helpAimProfile()], resources, mode: "classic" as const, edition: "2024" as const };

describe("Shove and Help on the action dock", () => {
  it("shows Shove and Help next to Dash and Jump", () => {
    const html = renderToStaticMarkup(
      <ActionDock map={map} token={token} actions={actions as any} aim={null} setAim={() => {}} planning={false} onConfirm={() => {}} onDash={() => {}} busy={false} />,
    );
    expect(html).toMatch(/data-testid="dock-shove"/);
    expect(html).toMatch(/data-testid="dock-help"/);
    expect(html).toMatch(/data-testid="dock-jump"/);
  });
  it("lets you pick push or prone while aiming a shove, and shows the 2024 save DC", () => {
    const html = renderToStaticMarkup(
      <ActionDock map={map} token={token} actions={actions as any} aim={{ profile: shoveAimProfile({ edition: "2024", saveDc: 14 }), point: { x: 3.5, y: 2.5 } }} setAim={() => {}} planning={false} onConfirm={() => {}} onDash={() => {}} busy={false} />,
    );
    expect(html).toMatch(/data-testid="shove-note"/);
    expect(html).toMatch(/DC 14/);
    expect(html).toMatch(/data-testid="shove-push"/);
    expect(html).toMatch(/data-testid="shove-prone"/);
  });
});
