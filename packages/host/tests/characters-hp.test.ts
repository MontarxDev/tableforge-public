import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";

describe("HP update", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("applies damage and clamps at zero", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const campaign = await createCampaign(app, token);
    const ch = await app.request(`/api/campaigns/${campaign.id}/characters`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Grok",
        classSlug: "fighter",
        level: 1,
        maxHp: 12,
        currentHp: 12,
        ac: 16,
        abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 11, cha: 8 },
      }),
    });
    expect(ch.status).toBe(201);
    const { id } = await ch.json();
    const dmg = await app.request(`/api/characters/${id}/hp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ delta: -30 }),
    });
    const sheet = await dmg.json();
    expect(sheet.currentHp).toBe(0);
  });
});
