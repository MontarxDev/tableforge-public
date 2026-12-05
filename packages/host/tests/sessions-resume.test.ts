import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";

describe("session resume", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("returns prior events after recreate app", async () => {
    const { app, db, dbPath } = createTestApp();
    // keep db file; close handle then reopen
    const { token } = await registerUser(app);
    const campaign = await createCampaign(app, token);
    const s = await app.request(`/api/campaigns/${campaign.id}/sessions`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    const session = await s.json();
    await app.request(`/api/sessions/${session.id}/chat`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ message: "Look around" }),
    });
    db.$client.close();

    const { app: app2, db: db2, dbPath: path2 } = createTestApp({ dbPath });
    cleanups.push(() => cleanupDb(db2, path2));
    const got = await app2.request(`/api/sessions/${session.id}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(got.status).toBe(200);
    const body = await got.json();
    expect(body.events.length).toBeGreaterThan(0);
  });
});
