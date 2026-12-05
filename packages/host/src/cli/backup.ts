/**
 * Backups from the terminal (run from packages/host, same env as the host):
 *   pnpm backup list
 *   pnpm backup create                 # works while the host runs (SQLite online backup)
 *   pnpm backup restore <backup-id>    # stages a full restore; applied on the next host start
 *   pnpm backup cancel                 # un-stage it
 */
import fs from "node:fs";
import { env } from "../env.js";
import { backupConfigFromEnv, cancelFullRestore, createBackup, listBackups, pendingRestore, stageFullRestore } from "../services/backups.js";

const cfg = backupConfigFromEnv(env.DB_PATH, env.UPLOAD_ROOT);
const [cmd, arg] = process.argv.slice(2);
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

if (cmd === "list" || !cmd) {
  const all = listBackups(cfg);
  console.log(`${all.length} backup(s) in ${cfg.root}`);
  for (const m of all) console.log(`  ${m.id.padEnd(36)} ${m.reason.padEnd(12)} db ${mb(m.dbBytes)}, ${m.uploadFiles} uploads, ${m.campaigns.length} campaign(s), v${m.appVersion}`);
  const p = pendingRestore(cfg);
  if (p) console.log(`Staged full restore: ${p.backupId} (applied on next start)`);
} else if (cmd === "create") {
  if (!fs.existsSync(env.DB_PATH)) throw new Error(`No database at ${env.DB_PATH}`);
  const m = await createBackup(env.DB_PATH, cfg, "manual");
  console.log(`Created ${m.id}`);
} else if (cmd === "restore" && arg) {
  stageFullRestore(cfg, arg);
  console.log(`Staged ${arg}. Restart Tableforge to restore the whole table (the current state is backed up first).`);
} else if (cmd === "cancel") {
  cancelFullRestore(cfg);
  console.log("No restore staged.");
} else {
  console.log("usage: backup list | create | restore <backup-id> | cancel");
  process.exitCode = 1;
}
