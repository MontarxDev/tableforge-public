import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CinematicOverlay, pushMoment, type Moment } from "../src/components/cinematic/CinematicOverlay";
import { SceneBackdrop } from "../src/components/cinematic/SceneBackdrop";

const m = (id: string, over: Partial<Moment> = {}): Moment => ({
  id,
  kind: "crit",
  title: "Critical Hit!",
  line: "Mira — Longsword attack",
  artUrl: "/api/art/moments/critical-hit.webp",
  insetUrl: "/api/art/portraits/elf-wizard.webp",
  characterId: "c1",
  ...over,
});

describe("cinematic moments UI", () => {
  it("renders an accessible, skippable card with art, title and line", () => {
    const html = renderToStaticMarkup(<CinematicOverlay moments={[m("a")]} onDone={() => {}} />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="assertive"');
    expect(html).toContain("Critical Hit!");
    expect(html).toContain("Mira — Longsword attack");
    expect(html).toContain("critical-hit.webp");
    expect(html).toContain("elf-wizard.webp");
    expect(html).toContain(">Skip</button>");
    expect(html).toContain("k-crit");
  });
  it("renders nothing with an empty queue; the queue dedupes and caps at 4", () => {
    expect(renderToStaticMarkup(<CinematicOverlay moments={[]} onDone={() => {}} />)).toBe("");
    let q: Moment[] = [];
    for (const id of ["1", "2", "2", "3", "4", "5"]) q = pushMoment(q, m(id));
    expect(q.map((x) => x.id)).toEqual(["2", "3", "4", "5"]);
  });
});

describe("scene backdrop", () => {
  const scene = { url: "/api/art/scenes/tavern.webp", title: "The Rusty Flagon", source: "preset" as const };
  it("table screen: full-bleed layer with Ken Burns class and caption", () => {
    const html = renderToStaticMarkup(<SceneBackdrop scene={scene} variant="tv" caption pending />);
    expect(html).toContain("scene-backdrop tv");
    expect(html).toMatch(/scene-layer kb-\d on/);
    expect(html).toContain("tavern.webp");
    expect(html).toContain("The Rusty Flagon");
    expect(html).toContain("painting the scene");
  });
  it("phone story: thumbnail with title", () => {
    const html = renderToStaticMarkup(<SceneBackdrop scene={scene} variant="thumb" />);
    expect(html).toContain('class="scene-thumb"');
    expect(html).toContain("The Rusty Flagon");
  });
  it("renders nothing without a scene", () => {
    expect(renderToStaticMarkup(<SceneBackdrop scene={null} variant="tv" />)).toBe("");
  });
});
