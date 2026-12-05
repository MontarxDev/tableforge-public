import { Hono } from "hono";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { users } from "../db/schema.js";
import { hashPassword, verifyPassword } from "../auth/password.js";
import { issueToken, verifyToken } from "../auth/session-token.js";
import type { env as EnvType } from "../env.js";

export type AuthVars = { userId: string };

export function createAuthRoutes(db: Db, sessionSecret: string) {
  const app = new Hono<{ Variables: AuthVars }>();

  app.post("/register", async (c) => {
    const body = await c.req.json<{ email?: string; password?: string; displayName?: string }>();
    const email = (body.email ?? "").trim().toLowerCase();
    const password = body.password ?? "";
    const displayName = (body.displayName ?? "").trim();
    if (!email || !password || password.length < 8 || !displayName) {
      return c.json({ error: "Invalid registration payload" }, 400);
    }
    const existing = db.select().from(users).where(eq(users.email, email)).get();
    if (existing) return c.json({ error: "Email already registered" }, 409);
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    db.insert(users)
      .values({
        id,
        email,
        passwordHash: hashPassword(password),
        displayName,
        createdAt,
      })
      .run();
    const token = issueToken(id, sessionSecret);
    return c.json({ token, user: { id, email, displayName } }, 201);
  });

  app.post("/login", async (c) => {
    const body = await c.req.json<{ email?: string; password?: string }>();
    const email = (body.email ?? "").trim().toLowerCase();
    const password = body.password ?? "";
    const user = db.select().from(users).where(eq(users.email, email)).get();
    if (!user || !verifyPassword(password, user.passwordHash)) {
      return c.json({ error: "Invalid credentials" }, 401);
    }
    const token = issueToken(user.id, sessionSecret);
    return c.json({
      token,
      user: { id: user.id, email: user.email, displayName: user.displayName },
    });
  });

  return app;
}

export function requireAuth(sessionSecret: string) {
  return async (c: any, next: () => Promise<void>) => {
    const header = c.req.header("authorization") ?? "";
    const m = header.match(/^Bearer\s+(.+)$/i);
    if (!m) return c.json({ error: "Unauthorized" }, 401);
    try {
      const { userId } = verifyToken(m[1], sessionSecret);
      c.set("userId", userId);
      await next();
    } catch {
      return c.json({ error: "Unauthorized" }, 401);
    }
  };
}

export type { EnvType };
