import { randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { joinCodes } from "../db/schema.js";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateJoinCode(): string {
  let code = "";
  for (let i = 0; i < 6; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

export function issueJoinCode(db: Db, campaignId: string, ttlHours = 24) {
  const code = generateJoinCode();
  const now = new Date();
  const expires = new Date(now.getTime() + ttlHours * 60 * 60 * 1000);
  db.insert(joinCodes)
    .values({
      code,
      campaignId,
      createdAt: now.toISOString(),
      expiresAt: expires.toISOString(),
    })
    .run();
  return { code, expiresAt: expires.toISOString() };
}

export function findValidJoinCode(db: Db, code: string) {
  const row = db.select().from(joinCodes).where(eq(joinCodes.code, code.toUpperCase())).get();
  if (!row) return null;
  if (new Date(row.expiresAt).getTime() < Date.now()) return null;
  return row;
}
