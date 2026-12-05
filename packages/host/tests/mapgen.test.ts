import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";

describe("mapgen routes", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("generates and exports UVTT", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const campaign = await createCampaign(app, token);
    const gen = await app.request(`/api/campaigns/${campaign.id}/maps/generate`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ seed: 99, rooms: 4 }),
    });
    expect(gen.status).toBe(201);
    const body = await gen.json();
    const exp = await app.request(`/api/maps/${body.id}/export-uvtt`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(exp.status).toBe(200);
    const uvtt = await exp.json();
    expect(uvtt.tableforge.seed).toBe(99);
  });
});
