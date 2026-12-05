/**
 * Small at-rest secret box (AES-256-GCM). Key material is derived from the host session secret
 * with scrypt — never write plaintext API keys to disk. Ciphertexts are base64url blobs; never log them.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const PREFIX = "tf1.";

function derive(secret: string, salt: Buffer): Buffer {
  return scryptSync(secret, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

export function sealSecret(plaintext: string, sessionSecret: string): string {
  const salt = randomBytes(16);
  const key = derive(sessionSecret, salt);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([salt, iv, tag, enc]).toString("base64url");
}

export function openSecret(blob: string, sessionSecret: string): string | null {
  if (!blob.startsWith(PREFIX)) return null;
  try {
    const raw = Buffer.from(blob.slice(PREFIX.length), "base64url");
    if (raw.length < 16 + 12 + 16 + 1) return null;
    const salt = raw.subarray(0, 16);
    const iv = raw.subarray(16, 28);
    const tag = raw.subarray(28, 44);
    const enc = raw.subarray(44);
    const key = derive(sessionSecret, salt);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** Mask for the UI: show last 4 chars only. */
export function maskKey(key: string): string {
  const k = key.trim();
  if (k.length < 8) return "••••";
  return `${"•".repeat(Math.min(24, k.length - 4))}${k.slice(-4)}`;
}

export function keysEqual(a: string, b: string): boolean {
  const A = Buffer.from(a);
  const B = Buffer.from(b);
  if (A.length !== B.length) return false;
  return timingSafeEqual(A, B);
}
