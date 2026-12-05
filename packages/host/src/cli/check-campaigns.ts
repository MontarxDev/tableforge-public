/**
 * Post-upgrade smoke check: open every campaign as its DM against a throwaway COPY of the
 * database (the live DB is only read, via SQLite's online backup) and report any endpoint that
 * fails. Run after an upgrade: `pnpm --filter @tableforge/host exec tsx src/cli/check-campaigns.ts`
 * (honours TF_DB_PATH / TF_CATALOG_ROOT / TF_UPLOAD_ROOT). Exit code 1 when anything failed.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import Database from "better-sqlite3";
import { createDb } from "../db/client.js";
import { createApp } from "../app.js";
import { issueToken } from "../auth/session-token.js";

const src = path.resolve(process.env.TF_DB_PATH ?? "tableforge.db");
if (!fs.existsSync(src)) {
  console.error(`No database at ${src}`);
  process.exit(2);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-check-"));
const copy = path.join(dir, "check.db");
const live = new Database(src, { readonly: true, fileMustExist: true });
await live.backup(copy);
live.close();

const secret = randomBytes(32).toString("hex"); // tokens only valid for this throwaway app
const db = createDb(copy);
const uploads = path.join(dir, "uploads");
const app = createApp({ db, sessionSecret: secret, catalogRoot: process.env.TF_CATALOG_ROOT, uploadRoot: uploads, backups: { root: path.join(dir, "backups"), keep: 1, keepPreUpgrade: 1 } as any });
const rows = db.$client.prepare(`SELECT id, name, created_by AS owner FROM campaigns ORDER BY created_at`).all() as Array<{ id: string; name: string; owner: string }>;
let failed = 0;
for (const c of rows) {
  const token = issueToken(c.owner, secret, 60_000);
  const get = async (p: string) => {
    const r = await app.request(p, { headers: { authorization: `Bearer ${token}` } });
    return r.status;
  };
  const checks: Record<string, number> = {
    campaign: await get(`/api/campaigns/${c.id}`),
    table: await get(`/api/campaigns/${c.id}/table-state`),
    map: await get(`/api/campaigns/${c.id}/battlemap`),
    loot: await get(`/api/campaigns/${c.id}/loot`),
    handouts: await get(`/api/campaigns/${c.id}/handouts`),
    adventure: await get(`/api/campaigns/${c.id}/adventure`),
  };
  const chars = db.$client.prepare(`SELECT id FROM characters WHERE campaign_id = ?`).all(c.id) as Array<{ id: string }>;
  for (const ch of chars) {
    const s = await get(`/api/characters/${ch.id}`);
    if (s !== 200) checks[`character ${ch.id.slice(0, 8)}`] = s;
  }
  const bad = Object.entries(checks).filter(([, s]) => s >= 400);
  if (bad.length) failed++;
  console.log(`${bad.length ? "FAIL" : "ok  "} ${c.name.slice(0, 40).padEnd(40)} ${chars.length} character(s)${bad.length ? `  ${bad.map(([k, s]) => `${k}=${s}`).join(" ")}` : ""}`);
}
console.log(`${rows.length - failed}/${rows.length} campaigns load (checked on a copy: ${copy})`);
(app as any).tutorial?.stop?.();
db.$client.close();
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
