import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, cleanupDb } from "./helpers/app";

describe("campaigns", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("creates campaign locked to SRD 5.1 with dm docs", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const res = await app.request("/api/campaigns", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Lost Mine",
        catalogId: "dnd.srd51.ccby.v1",
        dmMode: "human_bible",
        bibleMarkdown: "# Secrets\nThe mayor is a doppelganger.",
        outlineMarkdown: "1. Arrival\n2. Clue",
      }),
    });
    expect(res.status).toBe(201);
    const c = await res.json();
    expect(c.catalogId).toBe("dnd.srd51.ccby.v1");
    expect(c.dmDocs.bibleMarkdown).toContain("doppelganger");
  });

  it("issues join code", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const created = await app.request("/api/campaigns", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "T", catalogId: "dnd.srd51.ccby.v1", dmMode: "ai_alone" }),
    });
    const { id } = await created.json();
    const jc = await app.request(`/api/campaigns/${id}/join-code`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(jc.status).toBe(201);
    const { code } = await jc.json();
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
  });

  it("rejects catalogId patch", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const created = await app.request("/api/campaigns", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "T", catalogId: "dnd.srd51.ccby.v1", dmMode: "ai_alone" }),
    });
    const { id } = await created.json();
    const patch = await app.request(`/api/campaigns/${id}`, {
      method: "PATCH",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ catalogId: "other" }),
    });
    expect(patch.status).toBe(400);
  });
});
