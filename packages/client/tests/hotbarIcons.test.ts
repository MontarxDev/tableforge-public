import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { generatedIconHref, lookupGeneratedIcon, slugifyIconId } from "../src/components/ui/generatedIconMap";

const dock = readFileSync(new URL("../src/components/battlemap/AimLayer.tsx", import.meta.url), "utf8");
const map = readFileSync(new URL("../src/components/battlemap/BattleMap.tsx", import.meta.url), "utf8");
const publicRoot = new URL("../public/", import.meta.url);

describe("Gilded Tome hotbar icons", () => {
  it("maps the locked action icons and End Turn to generated art", () => {
    for (const id of ["attack", "dash", "shove", "help", "end-turn", "Move", "Dash", "Shove", "Help", "End turn"]) {
      const icon = lookupGeneratedIcon(id);
      expect(icon, id).toBeTruthy();
      const href = generatedIconHref(id, 64);
      expect(href).toMatch(/^\/icons\/generated\/64\//);
      expect(existsSync(new URL(href!.slice(1), publicRoot))).toBe(true);
    }
  });

  it("wires common spells and still falls back for unknown actions", () => {
    const fire = lookupGeneratedIcon("Fire Bolt");
    expect(fire?.slug).toBe("fire-bolt");
    expect(fire?.category).toBe("spells");
    expect(generatedIconHref("Fire Bolt", 64)).toBe("/icons/generated/64/spells/fire-bolt.png");
    expect(existsSync(new URL("icons/generated/64/spells/fire-bolt.png", publicRoot))).toBe(true);
    expect(generatedIconHref("an-icon-that-does-not-exist")).toBeNull();
    expect(slugifyIconId("Off-Hand Attack")).toBe("off-hand-attack");
  });

  it("puts generated icons on the action dock and the End Turn button", () => {
    expect(dock).toContain("<HotbarIcon id=\"dash\" label=\"Dash\" />");
    expect(dock).toContain("<HotbarIcon id={p.label} label={p.label} />");
    expect(dock).toContain("bm-dock tf-hotbar");
    expect(map).toContain("<HotbarIcon id=\"end-turn\" label=\"End turn\" />");
  });
});
