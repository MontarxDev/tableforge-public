import { describe, it, expect, afterEach } from "vitest";
import { DM_MODES } from "@tableforge/shared";
import { createTestApp, registerUser, cleanupDb } from "./helpers/app";

describe("dm modes", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("accepts all four DmMode values", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    for (const dmMode of DM_MODES) {
      const res = await app.request("/api/campaigns", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ name: dmMode, catalogId: "dnd.srd51.ccby.v1", dmMode }),
      });
      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body.dmMode).toBe(dmMode);
    }
  });

  it("rejects invalid mode", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const res = await app.request("/api/campaigns", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "X", catalogId: "dnd.srd51.ccby.v1", dmMode: "chaos" }),
    });
    expect(res.status).toBe(400);
  });
});
