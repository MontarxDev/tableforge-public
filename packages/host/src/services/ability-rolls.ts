import type { Db } from "../db/client.js";

/** Server-rolled ability scores (4d6 drop lowest ×6), one set per player per campaign until used or reset by the DM. */
export function ensureRolls(db: Db) {
  db.$client.exec(`CREATE TABLE IF NOT EXISTS ability_rolls (campaign_id TEXT NOT NULL, user_id TEXT NOT NULL, rolls_json TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (campaign_id, user_id))`);
}
export function getAbilityRolls(db: Db, campaignId: string, userId: string): Array<{ dice: number[]; dropped: number; total: number }> | null {
  ensureRolls(db);
  const row = db.$client.prepare("SELECT rolls_json FROM ability_rolls WHERE campaign_id = ? AND user_id = ?").get(campaignId, userId) as { rolls_json: string } | undefined;
  return row ? JSON.parse(row.rolls_json) : null;
}
export function clearAbilityRolls(db: Db, campaignId: string, userId: string) {
  ensureRolls(db);
  db.$client.prepare("DELETE FROM ability_rolls WHERE campaign_id = ? AND user_id = ?").run(campaignId, userId);
}

