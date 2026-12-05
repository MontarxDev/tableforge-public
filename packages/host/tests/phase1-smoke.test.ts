import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, cleanupDb } from "./helpers/app";

describe("phase1 smoke", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("register → campaign → join → character → chat → HP → export", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app, { displayName: "Smoke" });
    const created = await app.request("/api/campaigns", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Smoke Mine",
        catalogId: "dnd.srd51.ccby.v1",
        dmMode: "human_bible",
        bibleMarkdown: "Mayor secret",
        outlineMarkdown: "1. Gate",
      }),
    });
    expect(created.status).toBe(201);
    const campaign = await created.json();

    const jc = await app.request(`/api/campaigns/${campaign.id}/join-code`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(jc.status).toBe(201);

    const ch = await app.request(`/api/campaigns/${campaign.id}/characters`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Smoke Fighter",
        classSlug: "fighter",
        level: 1,
        maxHp: 10,
        currentHp: 10,
        ac: 15,
        abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 },
      }),
    });
    expect(ch.status).toBe(201);
    const character = await ch.json();

    const sess = await app.request(`/api/campaigns/${campaign.id}/sessions`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    const session = await sess.json();
    const chat = await app.request(`/api/sessions/${session.id}/chat`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ message: "I open the gate" }),
    });
    expect(chat.status).toBe(200);

    const hp = await app.request(`/api/characters/${character.id}/hp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ delta: -3 }),
    });
    const sheet = await hp.json();
    expect(sheet.currentHp).toBe(7);

    const exp = await app.request(`/api/campaigns/${campaign.id}/export`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(exp.status).toBe(200);
    const bundle = await exp.json();
    expect(bundle.events.length).toBeGreaterThan(0);
    expect(bundle.characters).toHaveLength(1);
  });
});
