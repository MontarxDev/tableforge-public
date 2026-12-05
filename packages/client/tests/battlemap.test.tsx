import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { generateBattleMap, emptyFog, type BattleMap } from "@tableforge/shared";
import { BattleMapView, MapEditor } from "../src/components/battlemap/BattleMap";
import { BattleMapPanel } from "../src/components/battlemap/BattleMapPanel";

const g = generateBattleMap({ biome: "tavern", seed: 5 });
const map: BattleMap = {
  id: "m1",
  campaignId: "c1",
  ...g,
  fog: { enabled: true, mode: "dm", revealed: emptyFog(g.cols, g.rows, "1") },
  tokens: [{ id: "t1", name: "Mira", kind: "pc", x: g.starts.party.x, y: g.starts.party.y, size: 1, ownerUserId: "u1", speedFt: 30, movedFt: 10 }],
  templates: [],
  activeTokenId: "t1",
  version: 3,
} as BattleMap;

describe("battle map UI", () => {
  it("table screen variant is display-only", () => {
    const html = renderToStaticMarkup(<BattleMapView map={map} isDm={false} meUserId={null} variant="tv" onMap={() => {}} />);
    expect(html).toContain("bm-canvas");
    expect(html).not.toContain('role="toolbar"');
  });
  it("phone: move / ruler / area tools, my-turn banner, no DM tools", () => {
    const html = renderToStaticMarkup(<BattleMapView map={map} isDm={false} meUserId="u1" variant="phone" inCombat onMap={() => {}} />);
    expect(html).toContain("Move");
    expect(html).toContain("Ruler");
    expect(html).toContain("Area");
    expect(html).toContain("Your turn — 20 ft of movement left");
    expect(html).not.toContain("Reveal");
    expect(html).not.toContain("Paint");
  });
  it("DM full view adds fog, paint and token tools plus the map editor", () => {
    const html = renderToStaticMarkup(
      <BattleMapPanel campaignId="c1" catalogId="dnd.srd521.ccby.v1" map={map} isDm meUserId="dm" inCombat={false} combat={null} sceneUrl="/api/art/scenes/tavern.webp" onMap={() => {}} />,
    );
    // Phase 4.2: with a map up, the editor starts tucked behind "Map tools"; the in-map tools stay.
    for (const s of ["Reveal", "Hide", "Paint", "Token", "Map tools"]) expect(html).toContain(s);
    expect(html).not.toContain("Fog of war");
    const ed = renderToStaticMarkup(<MapEditor campaignId="c1" map={map} sceneUrl="/api/art/scenes/tavern.webp" onMap={() => {}} />);
    for (const s of ["Generate map", "Upload battlemap", "Use scene art", "Fog of war", "Line of sight"]) expect(ed).toContain(s);
  });
  it("players without a map see the fallback; the DM sees the generator", () => {
    expect(renderToStaticMarkup(<BattleMapPanel campaignId="c1" catalogId="x" map={null} isDm={false} meUserId="u1" inCombat={false} combat={null} onMap={() => {}} fallback={<p>theater</p>} />)).toBe("<p>theater</p>");
    const dm = renderToStaticMarkup(<MapEditor campaignId="c1" map={null} onMap={() => {}} />);
    expect(dm).toContain("Generate map");
    expect(dm).not.toContain("Fog of war");
  });
});
