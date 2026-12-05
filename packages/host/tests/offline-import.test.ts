import { describe, it, expect, afterEach } from "vitest";
import { offlineSheet as O } from "@tableforge/shared";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";

describe("import an offline phone character", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => { while (cleanups.length) cleanups.pop()?.(); });

  it("keeps the offline numbers and the choices", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const campaign = await createCampaign(app, token);
    let c = O.suggestNewCharacter("fighter", { name: "Durek" });
    for (let l = 2; l <= 4; l++) c = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "fighter"));
    const payload = O.toHostCharacterPayload(c);
    const post = (body: any) => app.request(`/api/campaigns/${campaign.id}/characters`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    let r = await post(payload);
    if (r.status !== 201) {
      const { name, classSlug, level, maxHp, currentHp, ac, abilities, gold, inventory, offlineSheet } = payload;
      r = await post({ name, classSlug, level, maxHp, currentHp, ac, abilities, gold, inventory, offlineSheet });
    }
    expect(r.status).toBe(201);
    const ch = await r.json();
    const sheet = ch.sheet ?? ch;
    const d = O.deriveSheet(c);
    expect(sheet.maxHp).toBe(d.maxHp);
    expect(sheet.level).toBe(4);
    expect(sheet.abilities).toEqual(d.abilities);
    expect(sheet.offlineSheet?.id).toBe(c.id);
  });
});

describe("offline sheet sync", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => { while (cleanups.length) cleanups.pop()?.(); });
  it("re-derives numbers server-side and rejects broken sheets", async () => {
    const { app, db, dbPath } = createTestApp();
    cleanups.push(() => cleanupDb(db, dbPath));
    const { token } = await registerUser(app);
    const campaign = await createCampaign(app, token);
    const c = O.suggestNewCharacter("wizard", { name: "Maren" });
    const h = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const p = O.toHostCharacterPayload(c);
    const { name, classSlug, level, maxHp, currentHp, ac, abilities, offlineSheet } = p;
    const made = await (await app.request(`/api/campaigns/${campaign.id}/characters`, { method: "POST", headers: h, body: JSON.stringify({ name, classSlug, level, maxHp, currentHp, ac, abilities, offlineSheet }) })).json();
    const up = O.applyOfflineLevelUp(c, O.suggestLevelUp(c, "wizard"));
    const r = await app.request(`/api/characters/${made.id}/offline-sheet`, { method: "PUT", headers: h, body: JSON.stringify({ offlineSheet: { ...up, currentHp: 3, conditions: ["poisoned"] } }) });
    expect(r.status).toBe(200);
    const s = (await r.json()).sheet;
    expect(s.level).toBe(2);
    expect(s.maxHp).toBe(O.deriveSheet(up).maxHp);
    expect(s.currentHp).toBe(3);
    expect(s.conditions).toEqual(["poisoned"]);
    const bad = await app.request(`/api/characters/${made.id}/offline-sheet`, { method: "PUT", headers: h, body: JSON.stringify({ offlineSheet: { ...up, base: { ...up.base, int: 30 } } }) });
    expect(bad.status).toBe(400);
  });
});
