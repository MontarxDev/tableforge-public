import { describe, it, expect } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadCatalogFromDisk, assertCampaignCatalog } from "../src/catalog/loader";
import { getEntity } from "@tableforge/shared";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "../../../data/catalogs");

describe("edition lock", () => {
  it("loads SRD seed and resolves fighter", () => {
    const { index, manifest } = loadCatalogFromDisk(root, "dnd.srd51.ccby.v1");
    expect(manifest.catalog_id).toBe("dnd.srd51.ccby.v1");
    expect(getEntity(index, "dnd.srd51.ccby.v1", "class", "fighter").slug).toBe("fighter");
  });
  it("assertCampaignCatalog throws on mismatch", () => {
    expect(() => assertCampaignCatalog("dnd.srd51.ccby.v1", "dnd.srd521.ccby.v1")).toThrow(/locked/i);
  });
});
