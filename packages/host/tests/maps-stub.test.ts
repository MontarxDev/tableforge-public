import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";

describe("maps stub", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("imports UVTT summary", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const campaign = await createCampaign(app, token);
    const res = await app.request(`/api/campaigns/${campaign.id}/maps/import-uvtt`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        format: 0.3,
        resolution: { pixels_per_grid: 70, map_size: { x: 10, y: 10 } },
        line_of_sight: [[[0, 0], [10, 0]], [[10, 0], [10, 10]]],
        portals: [{ closed: true }],
        image: "",
      }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.summary.wallCount).toBe(2);
    expect(body.summary.portalCount).toBe(1);
  });
});
