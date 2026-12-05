import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";

describe("combat tracker", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("starts combat, advances, undoes", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const campaign = await createCampaign(app, token);
    const sess = await app.request(`/api/campaigns/${campaign.id}/sessions`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    const session = await sess.json();
    const started = await app.request(`/api/sessions/${session.id}/combat`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        combatants: [
          { id: "pc1", name: "Hero", initiative: 18, hp: 12, maxHp: 12, isPc: true },
          { id: "m1", name: "Goblin", initiative: 10, hp: 7, maxHp: 7, isPc: false },
        ],
      }),
    });
    expect(started.status).toBe(201);
    const combat = await started.json();
    expect(combat.combatants[0].name).toBe("Hero");
    const next = await app.request(`/api/combat/${combat.id}/next`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    const after = await next.json();
    expect(after.turnIndex).toBe(1);
    const undone = await app.request(`/api/combat/${combat.id}/undo`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    expect((await undone.json()).turnIndex).toBe(0);
  });
});
