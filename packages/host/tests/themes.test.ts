import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, cleanupDb } from "./helpers/app";

describe("themes", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("lists gilded tome, parchment, space, horror", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const res = await app.request("/api/themes");
    expect(res.status).toBe(200);
    const body = await res.json();
    const ids = body.themes.map((t: any) => t.theme_id).sort();
    expect(ids).toEqual(["cosmic-horror", "futuristic-space", "gilded-tome", "parchment-candles"]);
  });
});

describe("gilded tome default-theme migration", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("moves existing parchment-candles campaigns to gilded-tome once, then leaves later picks alone", async () => {
    const { createDb, migrate } = await import("../src/db/client");
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dbPath = path.join(os.tmpdir(), `tf-theme-mig-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);
    cleanups.push(() => {
      for (const p of [dbPath, dbPath + "-wal", dbPath + "-shm"]) {
        try { fs.unlinkSync(p); } catch { /* ignore */ }
      }
    });
    const db = createDb(dbPath);
    migrate(db);
    db.$client.exec(`
      INSERT INTO users (id, email, password_hash, display_name, created_at)
      VALUES ('u1', 'a@b.c', 'x', 'A', '2020-01-01T00:00:00.000Z');
      INSERT INTO catalogs (catalog_id, system_id, edition_id, display_name, license_spdx, content_hash, created_at)
      VALUES ('dnd.srd51.ccby.v1', 'dnd', '5e-2014', 'SRD 5.1', 'CC-BY-4.0', 'h', '2020-01-01T00:00:00.000Z');
      INSERT INTO campaigns (id, name, catalog_id, theme_id, dm_mode, map_mode, created_by, created_at)
      VALUES ('c-old', 'Old default', 'dnd.srd51.ccby.v1', 'parchment-candles', 'ai_alone', 'theater', 'u1', '2020-01-01T00:00:00.000Z');
    `);
    // The first migrate() already ran (and set the flag) on an empty campaigns table.
    // Clear the flag and re-run to simulate upgrading a pre-Gilded-Tome database.
    db.$client.exec("DELETE FROM app_meta WHERE key = 'gilded_tome_theme_migrated'");
    migrate(db);
    const after = db.$client.prepare("SELECT theme_id FROM campaigns WHERE id = 'c-old'").get() as { theme_id: string };
    expect(after.theme_id).toBe("gilded-tome");

    db.$client.exec(`
      INSERT INTO campaigns (id, name, catalog_id, theme_id, dm_mode, map_mode, created_by, created_at)
      VALUES ('c-picked', 'Picked parchment', 'dnd.srd51.ccby.v1', 'parchment-candles', 'ai_alone', 'theater', 'u1', '2020-01-02T00:00:00.000Z');
    `);
    migrate(db);
    const kept = db.$client.prepare("SELECT theme_id FROM campaigns WHERE id = 'c-picked'").get() as { theme_id: string };
    expect(kept.theme_id).toBe("parchment-candles");
    const still = db.$client.prepare("SELECT theme_id FROM campaigns WHERE id = 'c-old'").get() as { theme_id: string };
    expect(still.theme_id).toBe("gilded-tome");
    db.$client.close();
  });
});
