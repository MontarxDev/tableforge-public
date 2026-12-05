import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { Icon, ICON_HREF } from "../src/components/ui/Icon";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../..");
const publicIcons = join(here, "../public/icons");

describe("Gilded Tome Icon component", () => {
  it("ships a mask file for every catalog entry and vendors the game-icons sources", () => {
    expect(Object.keys(ICON_HREF).length).toBeGreaterThanOrEqual(29);
    for (const [name, href] of Object.entries(ICON_HREF)) {
      const file = join(publicIcons, href.replace("/icons/", ""));
      expect(existsSync(file), `${name} → ${file}`).toBe(true);
      const svg = readFileSync(file, "utf8");
      expect(svg).toMatch(/<svg/);
      expect(svg).not.toMatch(/M0 0h512v512H0z/);
    }
    const vendor = join(repo, "../data/art/icon-sources");
    const gameIcons = readdirSync(publicIcons).filter((n) => n.includes("__") && n.endsWith(".svg"));
    expect(gameIcons.length).toBeGreaterThanOrEqual(29);
    for (const name of gameIcons) {
      expect(existsSync(join(vendor, name)), name).toBe(true);
    }
  });

  it("renders a mask span and keeps icon-only usage accessible via title", () => {
    const html = renderToStaticMarkup(<Icon name="attack" title="Attack" />);
    expect(html).toContain("tf-icon");
    expect(html).toMatch(/lorc__broadsword\.svg/);
    expect(html).toContain('aria-label="Attack"');
  });
});
