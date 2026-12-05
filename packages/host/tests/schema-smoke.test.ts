import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDb, migrate } from "../src/db/client";
import { catalogs } from "../src/db/schema";

describe("schema", () => {
  let dbPath: string;
  beforeEach(() => {
    dbPath = path.join(os.tmpdir(), `tf-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);
  });
  afterEach(() => {
    try { fs.unlinkSync(dbPath); } catch { /* ignore */ }
    try { fs.unlinkSync(dbPath + "-wal"); } catch { /* ignore */ }
    try { fs.unlinkSync(dbPath + "-shm"); } catch { /* ignore */ }
  });
  it("migrates and inserts a catalog row", () => {
    const db = createDb(dbPath);
    migrate(db);
    db.insert(catalogs).values({
      catalogId: "dnd.srd51.ccby.v1",
      systemId: "dnd",
      editionId: "5e-2014",
      displayName: "SRD 5.1",
      licenseSpdx: "CC-BY-4.0",
      contentHash: "phase1-seed",
      createdAt: new Date().toISOString(),
    }).run();
    const rows = db.select().from(catalogs).all();
    expect(rows).toHaveLength(1);
    db.$client.close();
  });
});
