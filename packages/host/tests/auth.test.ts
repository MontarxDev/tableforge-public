import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, cleanupDb } from "./helpers/app";

describe("auth", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("registers and logs in", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const reg = await app.request("/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "a@b.co", password: "password123", displayName: "Ada" }),
    });
    expect(reg.status).toBe(201);
    const body = await reg.json();
    expect(body.token).toBeTruthy();
    const login = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "a@b.co", password: "password123" }),
    });
    expect(login.status).toBe(200);
  });
});
