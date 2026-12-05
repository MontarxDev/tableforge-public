import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CombatantArt } from "../src/components/CombatPanel";

describe("tracker portraits", () => {
  it("shows the token art, then initials, and '?' only with nothing to go on", () => {
    expect(renderToStaticMarkup(<CombatantArt url="/api/art/monsters/goblin-warrior.webp" name="Goblin 1" />)).toContain('src="/api/art/monsters/goblin-warrior.webp"');
    expect(renderToStaticMarkup(<CombatantArt url={null} name="Old Tom" />)).toContain(">OT<");
    expect(renderToStaticMarkup(<CombatantArt url={null} isPc name="Bram" />)).toContain('class="combatant-art-fallback pc">B<');
    expect(renderToStaticMarkup(<CombatantArt url={null} name="" />)).toContain(">?<");
  });
});
