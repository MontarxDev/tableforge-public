import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CharacterSheet } from "../src/components/CharacterSheet";

describe("character portraits", () => {
  it("lets the owner upload or generate a portrait", () => {
    const html = renderToStaticMarkup(
      <CharacterSheet
        character={{
          id: "c1",
          name: "Lira",
          sheet: { portraitUrl: null, speciesSlug: "elf", classSlug: "wizard", level: 1, ac: 12, currentHp: 6, maxHp: 6, abilities: {} },
        }}
      />,
    );
    expect(html).toContain("Upload portrait");
    expect(html).toContain('data-testid="generate-portrait"');
    expect(html).toContain("Generate portrait");
  });
});
