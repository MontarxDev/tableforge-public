import { describe, expect, it } from "vitest";
import { bestArtMatch, formatArtCatalogForDm, scoreArtMatch, toArtCatalogRows, type ArtLibraryEntry } from "./art-library.js";

function entry(partial: Partial<ArtLibraryEntry> & Pick<ArtLibraryEntry, "id" | "kind" | "name">): ArtLibraryEntry {
  return {
    aliases: [],
    tags: [],
    brief: "",
    briefHash: "",
    whenToUse: "",
    source: "upload",
    url: `/api/art-library/${partial.id}.webp`,
    links: {},
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...partial,
  };
}

describe("art library labeling", () => {
  const varrow = entry({
    id: "npc-varrow",
    kind: "npc",
    name: "Lord Varrow",
    aliases: ["the evil lord", "Varrow"],
    tags: ["villain", "noble"],
    whenToUse: "When Lord Varrow appears",
    brief: "Gaunt pale noble in black velvet",
    briefHash: "abc",
    links: { npcId: "npc-1" },
  });
  const manor = entry({
    id: "loc-manor",
    kind: "location",
    name: "Varrow Manor",
    aliases: ["the evil lord's manor", "Varrow's estate"],
    tags: ["manor", "villain", "landmark"],
    whenToUse: "When the party arrives at Lord Varrow's estate",
    brief: "Storm-lashed gothic manor on a cliff",
    briefHash: "def",
    links: { locationId: "plan-1" },
  });
  const tavern = entry({
    id: "loc-tavern",
    kind: "location",
    name: "The Crooked Lantern",
    aliases: ["the inn", "tavern"],
    tags: ["tavern", "pub"],
    whenToUse: "When the party enters the Crooked Lantern",
    brief: "Low beams, hearth, sawdust",
    briefHash: "ghi",
  });

  it("binds Lord Varrow to his portrait, not the tavern", () => {
    const hit = bestArtMatch([varrow, manor, tavern], { kind: "npc", name: "Lord Varrow" });
    expect(hit?.entry.id).toBe("npc-varrow");
    expect(hit!.score).toBeGreaterThanOrEqual(70);
    const byAlias = bestArtMatch([varrow, manor, tavern], { kind: "npc", name: "the evil lord" });
    expect(byAlias?.entry.id).toBe("npc-varrow");
  });

  it("binds Varrow Manor to the manor backdrop, not a generic tavern", () => {
    const hit = bestArtMatch([varrow, manor, tavern], { kind: "location", name: "Varrow Manor" });
    expect(hit?.entry.id).toBe("loc-manor");
    const byAlias = bestArtMatch([varrow, manor, tavern], { name: "the evil lord's manor" });
    expect(byAlias?.entry.id).toBe("loc-manor");
    const tavernHit = bestArtMatch([varrow, manor, tavern], { kind: "location", name: "The Crooked Lantern" });
    expect(tavernHit?.entry.id).toBe("loc-tavern");
  });

  it("formats a compact DM catalog without leaking briefs as required fields", () => {
    const rows = toArtCatalogRows([varrow, manor]);
    const text = formatArtCatalogForDm(rows);
    expect(text).toContain("Lord Varrow");
    expect(text).toContain("Varrow Manor");
    expect(text).toContain("ART LIBRARY");
    expect(text).toContain("id:npc-varrow");
  });

  it("scores link ids highest after briefHash", () => {
    expect(scoreArtMatch(varrow, { npcId: "npc-1" })).toBeGreaterThanOrEqual(95);
    expect(scoreArtMatch(manor, { locationId: "plan-1" })).toBeGreaterThanOrEqual(95);
  });
});
