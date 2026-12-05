import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema.js";

export type Db = BetterSQLite3Database<typeof schema> & {
  $client: Database.Database;
};

export function createDb(dbPath: string): Db {
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema }) as Db;
  db.$client = sqlite;
  return db;
}

export function migrate(db: Db): void {
  const sql = db.$client;
  sql.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS catalogs (
      catalog_id TEXT PRIMARY KEY,
      system_id TEXT NOT NULL,
      edition_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      license_spdx TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      catalog_id TEXT NOT NULL REFERENCES catalogs(catalog_id),
      theme_id TEXT NOT NULL DEFAULT 'gilded-tome',
      dm_mode TEXT NOT NULL,
      map_mode TEXT NOT NULL DEFAULT 'theater',
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS campaign_members (
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      role TEXT NOT NULL DEFAULT 'player',
      joined_at TEXT NOT NULL,
      PRIMARY KEY (campaign_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS dm_docs (
      campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id),
      outline_markdown TEXT NOT NULL DEFAULT '',
      bible_markdown TEXT NOT NULL DEFAULT '',
      secrets_markdown TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      status TEXT NOT NULL DEFAULT 'active',
      scene_summary TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS characters (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      owner_user_id TEXT NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      catalog_id TEXT NOT NULL,
      sheet_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS join_codes (
      code TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS event_log (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      seq INTEGER NOT NULL,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS maps (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      name TEXT NOT NULL,
      source_kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  // One-time: the old default theme was parchment-candles, and we cannot tell
  // whether a campaign used it by choice. Move those rows to gilded-tome once.
  // Later picks of parchment-candles are left alone because the flag is set.
  const migrated = sql.prepare("SELECT value FROM app_meta WHERE key = ?").get("gilded_tome_theme_migrated") as { value: string } | undefined;
  if (!migrated) {
    const tables = sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'campaigns'").get() as { name: string } | undefined;
    if (tables) {
      sql.exec("UPDATE campaigns SET theme_id = 'gilded-tome' WHERE theme_id = 'parchment-candles'");
    }
    sql.prepare("INSERT INTO app_meta (key, value) VALUES (?, ?)").run("gilded_tome_theme_migrated", "1");
  }
}

export { schema };
