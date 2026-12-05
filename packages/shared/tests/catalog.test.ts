import { describe, it, expect } from "vitest";
import { buildCatalogIndex, getEntity } from "../src/catalog";
import type { Entity } from "../src/catalog";

const fighter: Entity = {
  catalogId: "dnd.srd51.ccby.v1",
  entityType: "class",
  slug: "fighter",
  name: "Fighter",
  data: { hitDie: 10 },
};

describe("getEntity", () => {
  it("returns entity for matching catalog", () => {
    const idx = buildCatalogIndex([fighter]);
    expect(getEntity(idx, "dnd.srd51.ccby.v1", "class", "fighter").name).toBe("Fighter");
  });
  it("rejects cross-catalog lookup", () => {
    const idx = buildCatalogIndex([fighter]);
    expect(() => getEntity(idx, "dnd.srd521.ccby.v1", "class", "fighter")).toThrow(/catalog/i);
  });
});
