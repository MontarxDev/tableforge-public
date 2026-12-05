import { normalizeTableSettings, type TableSettings } from "@tableforge/shared";
import type { Db } from "../db/client.js";

/** campaign_settings: one JSON row per campaign (created on demand like the codex tables). */
function ensure(db: Db) {
  db.$client.exec(`CREATE TABLE IF NOT EXISTS campaign_settings (campaign_id TEXT PRIMARY KEY, settings_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
}

export function getTableSettings(db: Db, campaignId: string): TableSettings {
  ensure(db);
  const row = db.$client.prepare("SELECT settings_json FROM campaign_settings WHERE campaign_id = ?").get(campaignId) as { settings_json: string } | undefined;
  return normalizeTableSettings(row ? JSON.parse(row.settings_json) : {});
}

export function updateTableSettings(db: Db, campaignId: string, patch: Partial<TableSettings>): TableSettings {
  const next = normalizeTableSettings({ ...getTableSettings(db, campaignId), ...patch });
  db.$client
    .prepare("INSERT INTO campaign_settings (campaign_id, settings_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(campaign_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at")
    .run(campaignId, JSON.stringify(next), new Date().toISOString());
  return next;
}
