import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const ALLOWED = new Map<string, string>([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
  ["image/gif", ".gif"],
]);

export const MAX_PORTRAIT_BYTES = 2 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Trust the file bytes, not the client-supplied Content-Type. */
export function sniffImageMime(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 6) {
    const sig = bytes.subarray(0, 6).toString("ascii");
    if (sig === "GIF87a" || sig === "GIF89a") return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export function ensureUploadDir(root: string) {
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export function resolveSafeUploadPath(root: string, filename: string): string | null {
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return null;
  const resolved = path.resolve(root, filename);
  const rootResolved = path.resolve(root);
  if (!resolved.startsWith(rootResolved + path.sep) && resolved !== rootResolved) return null;
  return resolved;
}

export function extensionForMime(mime: string): string | null {
  return ALLOWED.get(mime) ?? null;
}

export function saveUploadFile(
  root: string,
  prefix: string,
  bytes: Buffer,
  _mime: string,
  maxBytes = MAX_UPLOAD_BYTES,
): { filename: string; url: string } {
  if (bytes.length === 0) throw new Error("Empty file");
  if (bytes.length > maxBytes) throw new Error(`Image too large (max ${Math.round(maxBytes / (1024 * 1024))} MB)`);
  const sniffed = sniffImageMime(bytes);
  if (!sniffed) throw new Error("Unsupported image type (use JPEG, PNG, WebP, or GIF)");
  const ext = extensionForMime(sniffed);
  if (!ext) throw new Error("Unsupported image type (use JPEG, PNG, WebP, or GIF)");
  ensureUploadDir(root);
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 36) || "file";
  const filename = `${safePrefix}-${randomUUID().slice(0, 8)}${ext}`;
  const dest = path.join(root, filename);
  fs.writeFileSync(dest, bytes);
  return { filename, url: `/api/uploads/${filename}` };
}

export function savePortraitFile(
  root: string,
  characterId: string,
  bytes: Buffer,
  mime: string,
): { filename: string; url: string } {
  return saveUploadFile(root, characterId, bytes, mime, MAX_PORTRAIT_BYTES);
}

export function readUploadFile(root: string, filename: string): { path: string; mime: string } | null {
  const full = resolveSafeUploadPath(root, filename);
  if (!full || !fs.existsSync(full)) return null;
  const ext = path.extname(full).toLowerCase();
  const mime =
    ext === ".jpg" || ext === ".jpeg"
      ? "image/jpeg"
      : ext === ".png"
        ? "image/png"
        : ext === ".webp"
          ? "image/webp"
          : ext === ".gif"
            ? "image/gif"
            : "application/octet-stream";
  return { path: full, mime };
}

/* ---------------- who may load an upload ---------------- */
type SqlDb = { $client: { exec: (s: string) => unknown; prepare: (s: string) => { get: (...a: unknown[]) => unknown; run: (...a: unknown[]) => unknown } } };
const ownersReady = new WeakSet<object>();
function ensureOwners(db: SqlDb) {
  if (ownersReady.has(db.$client)) return;
  db.$client.exec(`CREATE TABLE IF NOT EXISTS upload_owners (filename TEXT PRIMARY KEY, campaign_id TEXT, user_id TEXT, created_at TEXT NOT NULL)`);
  ownersReady.add(db.$client);
}

/** Remember which campaign (and uploader) an /api/uploads file belongs to. */
export function recordUploadOwner(db: SqlDb, filename: string, owner: { campaignId?: string | null; userId?: string | null }) {
  ensureOwners(db);
  db.$client
    .prepare(`INSERT OR REPLACE INTO upload_owners (filename, campaign_id, user_id, created_at) VALUES (?, ?, ?, ?)`)
    .run(filename, owner.campaignId ?? null, owner.userId ?? null, new Date().toISOString());
}

export function uploadOwner(db: SqlDb, filename: string): { campaignId: string | null; userId: string | null } | null {
  ensureOwners(db);
  const r = db.$client.prepare(`SELECT campaign_id, user_id FROM upload_owners WHERE filename = ?`).get(filename) as { campaign_id: string | null; user_id: string | null } | undefined;
  return r ? { campaignId: r.campaign_id, userId: r.user_id } : null;
}
