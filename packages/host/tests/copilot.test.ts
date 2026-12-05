import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";

describe("copilot", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("stores scenes secrets and roll override", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const campaign = await createCampaign(app, token, { dmMode: "human_copilot" });
    const scenes = await app.request(`/api/campaigns/${campaign.id}/scenes`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ scenes: [{ title: "Gate", notes: "Guards", done: false }] }),
    });
    expect(scenes.status).toBe(200);
    const secrets = await app.request(`/api/campaigns/${campaign.id}/secrets`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ secrets: "Trap behind the altar" }),
    });
    expect((await secrets.json()).secrets).toContain("Trap");
    const ov = await app.request(`/api/campaigns/${campaign.id}/roll-overrides`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ expr: "1d20", forcedTotal: 20, reason: "story crit" }),
    });
    expect(ov.status).toBe(201);
  });
});
