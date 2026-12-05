import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/components/phone/PlayerScreen.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/components/phone/phone.css", import.meta.url), "utf8");

describe("Gilded Tome phone sheet and nav", () => {
  it("labels the map tab Battle and uses masked nav icons", () => {
    expect(src).toMatch(/label: "Battle"/);
    expect(src).toMatch(/label: "Story"/);
    expect(src).toMatch(/label: "Sheet"/);
    expect(src).toMatch(/label: "Dice"/);
    expect(src).toMatch(/label: "Journal"/);
    expect(src).toMatch(/<Icon name="combat"/);
    expect(src).toMatch(/initialTab \?\? "story"/);
  });

  it("uses a 6-column compact hotbar and a leather-gilt bottom nav", () => {
    expect(css).toMatch(/grid-template-columns: repeat\(6, minmax\(0, 1fr\)\)/);
    expect(css).toMatch(/--tf-surface-leather/);
    expect(css).toMatch(/ps-nav-icon/);
  });
});
