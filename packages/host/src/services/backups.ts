import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { Db } from "../db/client.js";
import { exportCampaignBundle, importCampaignBundle } from "./campaign-bundle.js";

/**
 * Automatic backups: SQLite online backup (consistent while the host runs) + a copy of the uploads,
 * one folder per backup with a manifest. Scheduled, before upgrades (app version change at boot),
 * on demand, with retention. Restoring one campaign works live (bundle export from the backup DB →
 * import); a full-instance restore is staged and applied at the next start, before the DB opens.
 */

export type BackupManifest = {
  id: string;
  createdAt: string;
  reason: "scheduled" | "manual" | "pre-upgrade" | "pre-restore" | "pre-import";
  appVersion: string;
  dbBytes: number;
  uploadFiles: number;
  uploadBytes: number;
  campaigns: Array<{ id: string; name: string }>;
};

export type BackupConfig = { root: string; uploadRoot: string; keep: number; keepPreUpgrade: number };

export function backupConfigFromEnv(dbPath: string, uploadRoot: string): BackupConfig {
  return {
    root: process.env.TF_BACKUP_DIR ?? path.join(path.dirname(path.resolve(dbPath)), "backups"),
    uploadRoot,
    keep: Math.max(1, Number(process.env.TF_BACKUP_KEEP ?? 14)),
    keepPreUpgrade: Math.max(1, Number(process.env.TF_BACKUP_KEEP_UPGRADE ?? 5)),
  };
}

const stamp = (d = new Date()) => d.toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
const ID_RE = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}-[a-z-]+(-\d+)?$/;

function copyDir(src: string, dst: string, skip: (rel: string) => boolean, rel = ""): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  if (!fs.existsSync(src)) return { files, bytes };
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (skip(r)) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) {
      const sub = copyDir(s, d, skip, r);
      files += sub.files;
      bytes += sub.bytes;
    } else if (e.isFile()) {
      // Hard-link when possible (uploads never change in place), copy otherwise.
      try {
        fs.linkSync(s, d);
      } catch {
        fs.copyFileSync(s, d);
      }
      files++;
      bytes += fs.statSync(s).size;
    }
  }
  return { files, bytes };
}

export function appVersion(repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../..")): string {
  let v = "0.0.0";
  try {
    v = JSON.parse(fs.readFileSync(path.join(repoRoot, "packages/host/package.json"), "utf8")).version ?? v;
  } catch {
    /* ignore */
  }
  try {
    const head = fs.readFileSync(path.join(repoRoot, ".git/HEAD"), "utf8").trim();
    const sha = head.startsWith("ref: ") ? fs.readFileSync(path.join(repoRoot, ".git", head.slice(5)), "utf8").trim() : head;
    if (/^[0-9a-f]{40}$/.test(sha)) v += `+${sha.slice(0, 7)}`;
  } catch {
    /* packed refs or no git: version only */
  }
  return v;
}

/** Back up a database (open handle or a closed file path) plus uploads. */
export async function createBackup(source: Database.Database | string, cfg: BackupConfig, reason: BackupManifest["reason"]): Promise<BackupManifest> {
  fs.mkdirSync(cfg.root, { recursive: true });
  let id = `${stamp()}-${reason}`;
  for (let i = 2; fs.existsSync(path.join(cfg.root, id)); i++) id = `${stamp()}-${reason}-${i}`;
  const dir = path.join(cfg.root, id);
  const tmp = `${dir}.partial`;
  fs.mkdirSync(tmp, { recursive: true });
  const own = typeof source === "string" ? new Database(source, { readonly: true, fileMustExist: true }) : null;
  const sql = own ?? (source as Database.Database);
  try {
    await sql.backup(path.join(tmp, "tableforge.db"));
    const campaigns = (sql.prepare("SELECT id, name FROM campaigns ORDER BY created_at").all() as any[]).map((c) => ({ id: c.id, name: c.name }));
    const backupRootRel = path.relative(path.resolve(cfg.uploadRoot), path.resolve(cfg.root));
    const up = copyDir(cfg.uploadRoot, path.join(tmp, "uploads"), (rel) => !backupRootRel.startsWith("..") && (rel === backupRootRel || rel.startsWith(`${backupRootRel}/`)));
    const m: BackupManifest = { id, createdAt: new Date().toISOString(), reason, appVersion: appVersion(), dbBytes: fs.statSync(path.join(tmp, "tableforge.db")).size, uploadFiles: up.files, uploadBytes: up.bytes, campaigns };
    fs.writeFileSync(path.join(tmp, "manifest.json"), JSON.stringify(m, null, 2));
    fs.renameSync(tmp, dir);
    pruneBackups(cfg);
    return m;
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  } finally {
    own?.close();
  }
}

export function listBackups(cfg: BackupConfig): BackupManifest[] {
  if (!fs.existsSync(cfg.root)) return [];
  return fs
    .readdirSync(cfg.root)
    .filter((n) => ID_RE.test(n))
    .map((n) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(cfg.root, n, "manifest.json"), "utf8")) as BackupManifest;
      } catch {
        return null;
      }
    })
    .filter((m): m is BackupManifest => Boolean(m))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getBackup(cfg: BackupConfig, id: string) {
  if (!ID_RE.test(id)) return null;
  return listBackups(cfg).find((m) => m.id === id) ?? null;
}

/** Keep the newest `keep` regular backups and the newest `keepPreUpgrade` pre-upgrade/restore ones. */
export function pruneBackups(cfg: BackupConfig) {
  const all = listBackups(cfg);
  const special = (m: BackupManifest) => m.reason === "pre-upgrade" || m.reason === "pre-restore";
  const drop = [...all.filter((m) => !special(m)).slice(cfg.keep), ...all.filter(special).slice(cfg.keepPreUpgrade)];
  for (const m of drop) fs.rmSync(path.join(cfg.root, m.id), { recursive: true, force: true });
  // Leftovers from a crash mid-backup.
  for (const n of fs.readdirSync(cfg.root)) if (n.endsWith(".partial")) fs.rmSync(path.join(cfg.root, n), { recursive: true, force: true });
  return drop.map((m) => m.id);
}

/** Restore ONE campaign from a backup into the live DB (replaces it; a safety backup is taken first). */
export async function restoreCampaignFromBackup(db: Db, cfg: BackupConfig, backupId: string, campaignId: string, userId: string) {
  const m = getBackup(cfg, backupId);
  if (!m) throw new Error("Backup not found");
  if (!m.campaigns.some((c) => c.id === campaignId)) throw new Error("That campaign isn't in this backup");
  const src = new Database(path.join(cfg.root, m.id, "tableforge.db"), { readonly: true, fileMustExist: true });
  let bundle;
  try {
    bundle = exportCampaignBundle(src, path.join(cfg.root, m.id, "uploads"), campaignId);
  } finally {
    src.close();
  }
  const safety = await createBackup(db.$client, cfg, "pre-restore");
  const out = importCampaignBundle(db.$client, cfg.uploadRoot, bundle, { userId, replace: true });
  return { ...out, safetyBackup: safety.id };
}

// ---------------------------------------------------------------- full restore (staged) + boot hooks
const PENDING = "restore-pending.json";
export function stageFullRestore(cfg: BackupConfig, backupId: string) {
  if (!getBackup(cfg, backupId)) throw new Error("Backup not found");
  fs.writeFileSync(path.join(cfg.root, PENDING), JSON.stringify({ backupId, stagedAt: new Date().toISOString() }));
}
export function pendingRestore(cfg: BackupConfig): { backupId: string; stagedAt: string } | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(cfg.root, PENDING), "utf8"));
  } catch {
    return null;
  }
}
export function cancelFullRestore(cfg: BackupConfig) {
  fs.rmSync(path.join(cfg.root, PENDING), { force: true });
}

/**
 * Call at boot BEFORE the DB is opened: applies a staged full restore (after a pre-restore backup of
 * the current state) and takes a pre-upgrade backup when the app version changed.
 */
export async function bootBackups(dbPath: string, cfg: BackupConfig, log: (m: string) => void = console.log) {
  fs.mkdirSync(cfg.root, { recursive: true });
  const exists = fs.existsSync(dbPath);
  const p = pendingRestore(cfg);
  if (p) {
    const m = getBackup(cfg, p.backupId);
    cancelFullRestore(cfg);
    if (m) {
      if (exists) await createBackup(dbPath, cfg, "pre-restore");
      for (const ext of ["", "-wal", "-shm"]) fs.rmSync(dbPath + ext, { force: true });
      fs.copyFileSync(path.join(cfg.root, m.id, "tableforge.db"), dbPath);
      const up = path.join(cfg.root, m.id, "uploads");
      if (fs.existsSync(up)) copyDir(up, cfg.uploadRoot, () => false);
      log(`Backups: restored the whole table from ${m.id}`);
    }
  }
  const versionFile = path.join(cfg.root, "last-version.txt");
  const now = appVersion();
  const last = fs.existsSync(versionFile) ? fs.readFileSync(versionFile, "utf8").trim() : null;
  if (exists && last !== null && last !== now) {
    const m = await createBackup(dbPath, cfg, "pre-upgrade");
    log(`Backups: pre-upgrade backup ${m.id} (${last} → ${now})`);
  }
  fs.writeFileSync(versionFile, now);
}

/** Scheduled backups: one at start if the newest is older than the interval, then every interval. */
export function startBackupSchedule(db: Db, cfg: BackupConfig, hours: number, log: (m: string) => void = console.log) {
  if (!(hours > 0)) return () => {};
  const ms = hours * 3600_000;
  const run = async () => {
    try {
      const m = await createBackup(db.$client, cfg, "scheduled");
      log(`Backups: ${m.id} (${(m.dbBytes / 1e6).toFixed(1)} MB db, ${m.uploadFiles} uploads)`);
    } catch (e: any) {
      log(`Backups: failed (${e?.message ?? e})`);
    }
  };
  const newest = listBackups(cfg).find((m) => m.reason === "scheduled");
  const age = newest ? Date.now() - Date.parse(newest.createdAt) : Infinity;
  let every: ReturnType<typeof setInterval> | null = null;
  const first = setTimeout(() => {
    void run();
    every = setInterval(run, ms);
    every.unref?.();
  }, age >= ms ? 15_000 : ms - age);
  first.unref?.();
  return () => {
    clearTimeout(first);
    if (every) clearInterval(every);
  };
}
