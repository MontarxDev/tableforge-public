import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, cleanupDb } from "./helpers/app";

describe("catalog list", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("includes multi-system stubs", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const res = await app.request("/api/catalogs");
    const body = await res.json();
    const ids = body.catalogs.map((c: any) => c.catalogId);
    expect(ids).toContain("dnd.srd51.ccby.v1");
    expect(ids).toContain("cepheus.srd.v1");
    expect(ids).toContain("fate.core.oGL.v1");
    expect(ids).toContain("cairn.v1");
    expect(ids).toContain("fitd.srd.v1");
  });
});
