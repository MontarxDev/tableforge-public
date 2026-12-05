import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { GENERATED_ICONS, GENERATED_ICON_IDS } from "../src/components/ui/generatedIconMap";

const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const handouts = readFileSync(new URL("../src/components/handouts/handouts.css", import.meta.url), "utf8");

describe("Gilded Tome cleanup and spell icons", () => {
  it("wires generated icons for common spells", () => {
    expect(GENERATED_ICONS["fire-bolt"]?.category).toBe("spells");
    expect(GENERATED_ICONS["fireball"]?.category).toBe("spells");
    expect(GENERATED_ICON_IDS["Fire Bolt"]).toBe("fire-bolt");
    expect(GENERATED_ICON_IDS["Magic Missile"]).toBe("magic-missile");
    expect(existsSync(new URL("../public/icons/generated/64/spells/fire-bolt.png", import.meta.url))).toBe(true);
    expect(existsSync(new URL("../public/icons/generated/128/spells/fireball.png", import.meta.url))).toBe(true);
    expect(Object.values(GENERATED_ICONS).filter((i) => i.category === "spells").length).toBeGreaterThanOrEqual(100);
  });

  it("drops Source Sans, Cormorant and Caveat from stylesheets", () => {
    expect(styles).not.toMatch(/Source Sans/);
    expect(styles).not.toMatch(/Cormorant/);
    expect(handouts).not.toMatch(/Caveat/);
    expect(styles).toMatch(/Alegreya/);
  });
});
