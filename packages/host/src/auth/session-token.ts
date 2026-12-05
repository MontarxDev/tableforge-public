import { createHmac, timingSafeEqual } from "node:crypto";

export function issueToken(userId: string, secret: string, ttlMs = 1000 * 60 * 60 * 24 * 30): string {
  const exp = Date.now() + ttlMs;
  const payload = Buffer.from(JSON.stringify({ userId, exp })).toString("base64url");
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyToken(token: string, secret: string): { userId: string } {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) throw new Error("Invalid token");
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error("Invalid token signature");
  const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
    userId: string;
    exp: number;
  };
  if (!data.userId || typeof data.exp !== "number" || Date.now() > data.exp) {
    throw new Error("Token expired");
  }
  return { userId: data.userId };
}
