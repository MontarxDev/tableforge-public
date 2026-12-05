import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/components/table/table.css", import.meta.url), "utf8");
const audio = readFileSync(new URL("../src/components/audio/audio.css", import.meta.url), "utf8");
const src = readFileSync(new URL("../src/components/table/TableScreen.tsx", import.meta.url), "utf8");

describe("Gilded Tome TV cinematic", () => {
  it("marks a full-bleed map layout and keeps initiative and the party", () => {
    expect(src).toMatch(/has-map/);
    expect(src).toMatch(/aria-label="Initiative"/);
    expect(src).toMatch(/aria-label="Party"/);
    expect(src).toMatch(/tv-narration/);
  });

  it("uses 22–28px parchment narration, a framed QR plaque, and a high-contrast audio gate", () => {
    expect(css).toMatch(/clamp\(22px, 1\.8vw, 28px\)/);
    expect(css).toMatch(/--tf-surface-parchment/);
    expect(css).toMatch(/tv-root\.has-map \.tv-narr-wrap/);
    expect(css).toMatch(/tv-root\.has-map \.tv-init/);
    expect(css).toMatch(/tv-root\.has-map \.tv-party/);
    expect(audio).toMatch(/button\.au-gate/);
    expect(audio).toMatch(/color: #0B0907/);
    expect(audio).toMatch(/background: #d4af5a/);
  });
});
