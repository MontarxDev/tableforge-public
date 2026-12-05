import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const clientRoot = join(here, "..");
const repoRoot = join(clientRoot, "../..");

describe("Gilded Tome tokens and fonts (offline)", () => {
  const tokensPath = join(clientRoot, "src/theme/tokens.css");
  const tokens = readFileSync(tokensPath, "utf8");
  const publicRoot = join(clientRoot, "public");

  it("does not load fonts or images from the network", () => {
    expect(tokens).not.toMatch(/https?:\/\//);
    expect(tokens).not.toMatch(/fonts\.(google|gstatic)/i);
  });

  it("ships every @font-face file and an OFL.txt beside it", () => {
    const urls = [...tokens.matchAll(/url\("(\/fonts\/[^"]+)"\)/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThanOrEqual(13);
    for (const url of urls) {
      const file = join(publicRoot, url.slice(1));
      expect(existsSync(file), file).toBe(true);
      const familyDir = dirname(file);
      expect(existsSync(join(familyDir, "OFL.txt")), `${familyDir}/OFL.txt`).toBe(true);
      const ofl = readFileSync(join(familyDir, "OFL.txt"), "utf8");
      expect(ofl).toMatch(/SIL Open Font License/i);
    }
  });

  it("ships the gilt frames at root-absolute /ui paths", () => {
    expect(existsSync(join(publicRoot, "ui/frame-gilt.svg"))).toBe(true);
    expect(existsSync(join(publicRoot, "ui/frame-thin.svg"))).toBe(true);
    expect(tokens).toContain('url("/ui/frame-gilt.svg")');
    expect(tokens).toContain('url("/ui/frame-thin.svg")');
  });

  it("is the default theme in the client and host", () => {
    const provider = readFileSync(join(clientRoot, "src/components/ThemeProvider.tsx"), "utf8");
    expect(provider).toMatch(/initialThemeId = "gilded-tome"/);
    expect(provider).toMatch(/FALLBACK\["gilded-tome"\]/);
    const app = readFileSync(join(clientRoot, "src/App.tsx"), "utf8");
    expect(app).toContain('campaign?.themeId ?? "gilded-tome"');
    const create = readFileSync(join(clientRoot, "src/pages/CampaignCreatePage.tsx"), "utf8");
    expect(create).toContain('themeId || "gilded-tome"');
    const schema = readFileSync(join(repoRoot, "packages/host/src/db/schema.ts"), "utf8");
    expect(schema).toContain('.default("gilded-tome")');
  });

  it("keeps the other three themes selectable", () => {
    const ids = readdirSync(join(repoRoot, "data/themes")).sort();
    expect(ids).toEqual(["cosmic-horror", "futuristic-space", "gilded-tome", "parchment-candles"]);
  });
});
