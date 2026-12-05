import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

/**
 * Campaign bundles: one campaign's rows from every table + the upload files they reference, as gzipped
 * JSON (.tfcampaign). Schema-agnostic on purpose (feature tables are created on demand), so new
 * features are included without touching this file:
 *  - rows of tables with a campaign_id column;
 *  - rows of other tables whose *_id columns point at an exported row id (events by session,
 *    haggles by shop, …), repeated until nothing new is found.
 */

type Sql = Database.Database;
export type CampaignBundle = {
  format: "tableforge-campaign";
  version: 1;
  exportedAt: string;
  campaign: { id: string; name: string };
  tables: Record<string, Record<string, unknown>[]>;
  files: Array<{ path: string; base64: string }>;
};

/** Never exported: identities, global catalogs, transient join codes. */
const SKIP = new Set(["users", "catalogs", "join_codes", "sqlite_sequence"]);
const CAMPAIGN_DIRS = ["scenes", "npcs"];
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;
const USER_COLS = new Set(["user_id", "owner_user_id", "created_by", "mood_by", "by_user_id"]);

export class BundleError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

function tables(sql: Sql) {
  return (sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>)
    .map((t) => t.name)
    .filter((t) => !SKIP.has(t) && !t.startsWith("_"));
}
const columns = (sql: Sql, t: string) => (sql.prepare(`PRAGMA table_info("${t}")`).all() as Array<{ name: string; pk: number }>).map((c) => c.name);

export function exportCampaignBundle(sql: Sql, uploadRoot: string, campaignId: string): CampaignBundle {
  const camp = sql.prepare("SELECT id, name FROM campaigns WHERE id = ?").get(campaignId) as { id: string; name: string } | undefined;
  if (!camp) throw new BundleError("Campaign not found", 404);
  const out: Record<string, Record<string, unknown>[]> = {};
  const ids = new Set<string>([campaignId]);
  const all = tables(sql);
  const cols = Object.fromEntries(all.map((t) => [t, columns(sql, t)]));
  for (const t of all) {
    if (!cols[t].includes("campaign_id")) continue;
    out[t] = sql.prepare(`SELECT * FROM "${t}" WHERE campaign_id = ?`).all(campaignId) as any[];
    if (cols[t].includes("id")) for (const r of out[t]) ids.add(String(r.id));
  }
  // Second-level rows (event_log by session, shop_haggles by shop, …) until stable.
  for (let pass = 0; pass < 4; pass++) {
    let grew = false;
    for (const t of all) {
      if (cols[t].includes("campaign_id")) continue;
      const refCols = cols[t].filter((c) => c.endsWith("_id") && !USER_COLS.has(c));
      if (!refCols.length) continue;
      const rows = (sql.prepare(`SELECT * FROM "${t}"`).all() as any[]).filter((r) => refCols.some((c) => r[c] != null && ids.has(String(r[c]))));
      const before = out[t]?.length ?? 0;
      if (rows.length !== before) {
        out[t] = rows;
        grew = true;
        if (cols[t].includes("id")) for (const r of rows) ids.add(String(r.id));
      }
    }
    if (!grew) break;
  }
  delete out.campaigns;
  out.campaigns = [sql.prepare("SELECT * FROM campaigns WHERE id = ?").get(campaignId) as any];
  return { format: "tableforge-campaign", version: 1, exportedAt: new Date().toISOString(), campaign: camp, tables: out, files: collectFiles(uploadRoot, out, campaignId) };
}

/** Upload files referenced anywhere in the exported rows (portraits, private map images, handout images, …). */
function collectFiles(uploadRoot: string, data: Record<string, unknown[]>, campaignId: string) {
  const text = JSON.stringify(data);
  const rel = new Set<string>();
  for (const m of text.matchAll(/\/api\/uploads\/(private\/)?([A-Za-z0-9._-]+)/g)) rel.add(`${m[1] ?? ""}${m[2]}`);
  for (const m of text.matchAll(/\b(handout-[0-9a-f-]{36}\.(?:png|jpe?g|webp|gif))\b/g)) rel.add(`private/handouts/${m[1]}`);
  // Per-campaign caches: living scene art and NPC portraits.
  for (const dir of CAMPAIGN_DIRS) {
    const d = path.join(uploadRoot, dir, campaignId);
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) if (SAFE_NAME.test(f)) rel.add(`${dir}/${campaignId}/${f}`);
  }
  const files: CampaignBundle["files"] = [];
  for (const r of rel) {
    const p = path.join(uploadRoot, r);
    if (!p.startsWith(path.resolve(uploadRoot)) || !fs.existsSync(p) || !fs.statSync(p).isFile()) continue;
    files.push({ path: r, base64: fs.readFileSync(p).toString("base64") });
  }
  return files;
}

export const encodeBundle = (b: CampaignBundle) => zlib.gzipSync(Buffer.from(JSON.stringify(b)));
export function decodeBundle(buf: Buffer): CampaignBundle {
  let text: string;
  try {
    text = (buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf).toString("utf8");
  } catch {
    throw new BundleError("Not a Tableforge campaign file");
  }
  let b: any;
  try {
    b = JSON.parse(text);
  } catch {
    throw new BundleError("Not a Tableforge campaign file");
  }
  if (b?.format !== "tableforge-campaign" || b.version !== 1 || !b.campaign?.id || typeof b.tables !== "object" || !Array.isArray(b.tables.campaigns)) throw new BundleError("Not a Tableforge campaign file (or a newer version)");
  return b as CampaignBundle;
}

/**
 * Import a bundle. Same campaign id already here → replace it (only if `replace`), otherwise insert.
 * Users who don't exist on this instance are mapped to the importing DM (characters become theirs).
 */
export function importCampaignBundle(sql: Sql, uploadRoot: string, b: CampaignBundle, opts: { userId: string; replace?: boolean; copy?: boolean; canReplace?: (campaignId: string) => boolean }) {
  const id = b.campaign.id;
  const camp = b.tables.campaigns.find((r) => r.id === id);
  if (!camp || b.tables.campaigns.length !== 1) throw new BundleError("Campaign file is damaged (no campaign row)");
  if (camp.catalog_id && !sql.prepare("SELECT 1 FROM catalogs WHERE catalog_id = ?").get(camp.catalog_id))
    throw new BundleError(`This campaign needs the rules catalog "${camp.catalog_id}", which isn't installed here`);
  const exists = Boolean(sql.prepare("SELECT 1 FROM campaigns WHERE id = ?").get(id));
  if (exists && !opts.replace) throw new BundleError("This campaign already exists here. Choose replace to overwrite it.", 409);
  if (exists && opts.canReplace && !opts.canReplace(id)) throw new BundleError("Only this campaign's DM can replace it", 403);
  const here = new Set(tables(sql));
  // A copy belongs to the importer alone: nobody else is carried over as a member or owner.
  const users = new Set(opts.copy ? [opts.userId] : (sql.prepare("SELECT id FROM users").all() as any[]).map((u) => u.id));
  const mapUser = (v: unknown) => (typeof v === "string" && !users.has(v) ? opts.userId : v);
  // Ids owned by this bundle: rows that carry this campaign's id. Rows of other tables must point at one.
  const owned = new Set<string>([id]);
  for (const rows of Object.values(b.tables)) for (const r of rows) if (r.campaign_id === id && r.id != null) owned.add(String(r.id));
  const stats = { rows: 0, tables: 0, files: 0, created: [] as string[] };
  sql.pragma("foreign_keys = OFF");
  try {
    sql.transaction(() => {
      if (exists) deleteCampaignRows(sql, id);
      const order = ["campaigns", ...Object.keys(b.tables).filter((t) => t !== "campaigns")];
      for (const t of order) {
        const rows = b.tables[t] ?? [];
        if (SKIP.has(t) || !/^[a-z_][a-z0-9_]*$/.test(t) || !Array.isArray(rows)) continue;
        if (!here.has(t)) {
          // Feature table not created yet on this instance: create it from the row shape so nothing is lost.
          if (!rows.length) continue;
          const keys = Object.keys(rows[0]).filter((k) => /^[a-z_][a-z0-9_]*$/.test(k));
          sql.exec(`CREATE TABLE IF NOT EXISTS "${t}" (${keys.map((k) => `"${k}"`).join(", ")})`);
          here.add(t);
          stats.created.push(t);
        }
        const cols = new Set(columns(sql, t));
        let n = 0;
        for (const r of rows) {
          if (t === "campaigns" ? r.id !== id : cols.has("campaign_id") ? r.campaign_id !== id : !Object.entries(r).some(([k, v]) => k.endsWith("_id") && !USER_COLS.has(k) && owned.has(String(v))))
            throw new BundleError(`Campaign file is damaged (a ${t} row belongs to another campaign)`);
          if (t === "campaign_members" && (!users.has(r.user_id as string) || r.user_id === opts.userId)) continue; // unknown players dropped; importer re-added as DM
          const row: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(r)) if (cols.has(k)) row[k] = USER_COLS.has(k) ? mapUser(v) : v;
          const keys = Object.keys(row);
          if (!keys.length) continue;
          // Plain INSERT: a row id that already exists elsewhere aborts the whole import (never overwrites).
          try {
            sql.prepare(`INSERT INTO "${t}" (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(...keys.map((k) => row[k] as any));
          } catch (e: any) {
            if (/UNIQUE|PRIMARY KEY/i.test(e?.message ?? "")) throw new BundleError(`Campaign file clashes with existing ${t} data on this table`, 409);
            throw e;
          }
          n++;
        }
        stats.rows += n;
        stats.tables++;
      }
      // The importer always DMs the imported campaign.
      sql.prepare("INSERT OR REPLACE INTO campaign_members (campaign_id, user_id, role, joined_at) VALUES (?, ?, 'dm', ?)").run(id, opts.userId, new Date().toISOString());
    })();
  } finally {
    sql.pragma("foreign_keys = ON");
  }
  for (const f of b.files ?? []) {
    if (typeof f?.path !== "string" || f.path.includes("..")) continue;
    const parts = f.path.split("/");
    const name = parts.pop()!;
    const dir = parts.join("/");
    const own = parts.length === 2 && CAMPAIGN_DIRS.includes(parts[0]) && parts[1] === id;
    if (!SAFE_NAME.test(name) || !(own || ["", "private", "private/handouts"].includes(dir))) continue;
    const p = path.join(uploadRoot, f.path);
    // Shared upload folders: never overwrite (names are unique ids, so an existing file is the same one).
    // The campaign's own scene/NPC caches are replaced so they match the restored rows.
    if (fs.existsSync(p) && !own) continue;
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, Buffer.from(f.base64, "base64"));
    stats.files++;
  }
  return { campaignId: id, name: b.campaign.name, replaced: exists, ...stats };
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * A copy of the bundle with fresh ids everywhere (campaign, sessions, characters, events, …), so the
 * same campaign can live twice on one table. References inside JSON columns follow along.
 */
export function remapBundle(b: CampaignBundle, name = `${b.campaign.name} (copy)`): CampaignBundle {
  const map = new Map<string, string>();
  map.set(b.campaign.id, randomUUID());
  for (const rows of Object.values(b.tables)) for (const r of rows) if (typeof r.id === "string" && !map.has(r.id)) map.set(r.id, randomUUID());
  const swap = (v: string) => (map.has(v) ? map.get(v)! : v.replace(UUID_RE, (m) => map.get(m) ?? m));
  const tables: CampaignBundle["tables"] = {};
  for (const [t, rows] of Object.entries(b.tables)) tables[t] = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "string" ? swap(v) : v])));
  const id = map.get(b.campaign.id)!;
  tables.campaigns[0].name = name;
  const files = b.files.map((f) => ({
    path: swap(f.path),
    base64: f.path.endsWith(".json") ? Buffer.from(swap(Buffer.from(f.base64, "base64").toString("utf8"))).toString("base64") : f.base64,
  }));
  return { ...b, campaign: { id, name }, tables, files };
}

/** Remove every row that belongs to a campaign (the export's row set). */
export function deleteCampaignRows(sql: Sql, campaignId: string) {
  const b = exportCampaignBundle(sql, "/nonexistent", campaignId);
  for (const [t, rows] of Object.entries(b.tables)) {
    const cols = columns(sql, t);
    if (cols.includes("campaign_id")) sql.prepare(`DELETE FROM "${t}" WHERE campaign_id = ?`).run(campaignId);
    else if (cols.includes("id")) for (const r of rows) sql.prepare(`DELETE FROM "${t}" WHERE id = ?`).run(r.id as any);
    else {
      const ref = cols.filter((c) => c.endsWith("_id") && !USER_COLS.has(c));
      for (const r of rows) sql.prepare(`DELETE FROM "${t}" WHERE ${ref.map((c) => `"${c}" IS ?`).join(" AND ")}`).run(...ref.map((c) => r[c] as any));
    }
  }
  if (tables(sql).length && (sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='join_codes'").get())) sql.prepare("DELETE FROM join_codes WHERE campaign_id = ?").run(campaignId);
  sql.prepare("DELETE FROM campaigns WHERE id = ?").run(campaignId);
}
