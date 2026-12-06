import { describe, it, expect } from "vitest";
import { buildCatalogIndex, editionForCatalog, getEntity, SRD_2014_CATALOG_ID, SRD_2024_CATALOG_ID } from "../src/catalog";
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

describe("editionForCatalog", () => {
  it("recognizes SRD 5.1 (2014) and SRD 5.2.1 (2024)", () => {
    expect(editionForCatalog(SRD_2014_CATALOG_ID)).toBe("2014");
    expect(editionForCatalog(SRD_2024_CATALOG_ID)).toBe("2024");
    expect(editionForCatalog("5e-2024")).toBe("2024");
    expect(editionForCatalog("user.books.2024")).toBe("2024");
  });

  it("defaults to 5e 2014 RAW when unset or custom", () => {
    expect(editionForCatalog(undefined)).toBe("2014");
    expect(editionForCatalog(null)).toBe("2014");
    expect(editionForCatalog("")).toBe("2014");
    expect(editionForCatalog("user.books.2014")).toBe("2014");
    expect(editionForCatalog("custom.homebrew.v1")).toBe("2014");
  });
});
