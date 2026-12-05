import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";
import { executeTool } from "../src/ai/tools";

describe("inventory gold conditions whisper", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("gives/takes items, gold, conditions; lists catalog; apply_condition tool", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const reg = (app as any).registry;

    const dm = await registerUser(app, { displayName: "DM" });
    const campaign = await createCampaign(app, dm.token);
    const chRes = await app.request(`/api/campaigns/${campaign.id}/characters`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Hero",
        classSlug: "fighter",
        level: 1,
        maxHp: 12,
        currentHp: 12,
        ac: 16,
        abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 11, cha: 8 },
      }),
    });
    expect(chRes.status).toBe(201);
    const hero = await chRes.json();
    expect(hero.sheet.inventory.length).toBeGreaterThan(0);

    const sess = await (
      await app.request(`/api/campaigns/${campaign.id}/sessions`, {
        method: "POST",
        headers: { authorization: `Bearer ${dm.token}` },
      })
    ).json();

    const give = await app.request(`/api/characters/${hero.id}/inventory`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        action: "give",
        slug: "longsword",
        qty: 1,
        sessionId: sess.id,
        secret: true,
      }),
    });
    expect(give.status).toBe(200);
    const afterGive = await give.json();
    expect(afterGive.inventory.some((i: any) => i.slug === "longsword")).toBe(true);

    const take = await app.request(`/api/characters/${hero.id}/inventory`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "take", slug: "longsword", qty: 1, sessionId: sess.id, secret: true }),
    });
    expect((await take.json()).inventory.some((i: any) => i.slug === "longsword")).toBe(false);

    const goldBefore = afterGive.gold ?? 0;
    const gold = await app.request(`/api/characters/${hero.id}/gold`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
      body: JSON.stringify({ delta: 25, sessionId: sess.id, secret: true }),
    });
    expect((await gold.json()).gold).toBe(goldBefore + 25);

    const cond = await app.request(`/api/characters/${hero.id}/conditions`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        action: "add",
        slug: "poisoned",
        rollExpr: "1d20",
        sessionId: sess.id,
      }),
    });
    const condBody = await cond.json();
    expect(condBody.sheet.conditions).toContain("poisoned");
    expect(condBody.roll.total).toBeGreaterThanOrEqual(1);

    const whisper = await app.request(`/api/sessions/${sess.id}/whisper`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
      body: JSON.stringify({ toUserId: hero.ownerUserId, text: "The blade was stolen." }),
    });
    expect(whisper.status).toBe(201);

    const evDm = await (
      await app.request(`/api/sessions/${sess.id}/events`, {
        headers: { authorization: `Bearer ${dm.token}` },
      })
    ).json();
    expect(evDm.events.some((e: any) => e.kind === "dm_secret_inventory")).toBe(true);
    expect(evDm.events.some((e: any) => e.kind === "dm_whisper")).toBe(true);

    const items = await (
      await app.request(`/api/catalogs/${campaign.catalogId}/entities?entityType=item`)
    ).json();
    expect(items.entities.length).toBeGreaterThan(20);

    const tool = await executeTool(
      "apply_condition",
      { slug: "prone", characterId: hero.id },
      {
        rng: () => 0.5,
        characterId: hero.id,
        userId: hero.ownerUserId,
        campaignId: campaign.id,
        sessionId: sess.id,
        db,
        registry: reg,
      },
    );
    expect(tool.ok).toBe(true);
    if (tool.ok) expect(tool.data.sheet.conditions).toContain("prone");
  });
});
