import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";

describe("import round-trip", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("exports then imports preserving catalogId", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const campaign = await createCampaign(app, token);
    const exp = await app.request(`/api/campaigns/${campaign.id}/export`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const bundle = await exp.json();
    const imp = await app.request(`/api/campaigns/import`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(bundle),
    });
    expect(imp.status).toBe(201);
    const body = await imp.json();
    expect(body.campaign.catalogId).toBe("dnd.srd51.ccby.v1");
  });
});
