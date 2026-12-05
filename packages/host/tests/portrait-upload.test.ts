import fs from "node:fs";
import { describe, it, expect, afterEach } from "vitest";
import path from "node:path";
import os from "node:os";
import { createTestApp, registerUser, createCampaign, cleanupDb } from "./helpers/app";
import { createImageSettingsStore } from "../src/services/image-settings.js";

/** Minimal valid 1x1 PNG */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("character portrait upload", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("uploads portrait, serves file, stores URL on sheet", async () => {
    const { app, db, dbPath, uploadRoot } = createTestApp();
    cleanups.push(() => {
      cleanupDb(db, dbPath);
      try {
        fs.rmSync(uploadRoot, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    });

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
        abilities: { str: 16 },
      }),
    });
    expect(chRes.status).toBe(201);
    const hero = await chRes.json();
    expect(hero.sheet.portraitUrl).toBeNull();

    const form = new FormData();
    form.append("file", new File([PNG_1X1], "face.png", { type: "image/png" }));
    const up = await app.request(`/api/characters/${hero.id}/portrait`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}` },
      body: form,
    });
    expect(up.status).toBe(200);
    const body = await up.json();
    expect(body.portraitUrl).toMatch(/^\/api\/uploads\//);
    expect(body.sheet.portraitUrl).toBe(body.portraitUrl);

    const filename = body.portraitUrl.replace("/api/uploads/", "");
    expect(fs.existsSync(`${uploadRoot}/${filename}`)).toBe(true);

    // Member-only: no credential → 401, a stranger → 403, a member's media cookie → 200.
    expect((await app.request(body.portraitUrl)).status).toBe(401);
    const stranger = await registerUser(app, { displayName: "Stranger" });
    expect((await app.request(body.portraitUrl, { headers: { authorization: `Bearer ${stranger.token}` } })).status).toBe(403);
    const ms = await app.request(`/api/media-session`, { method: "POST", headers: { authorization: `Bearer ${dm.token}` } });
    const cookie = (ms.headers.get("set-cookie") ?? "").split(";")[0];
    expect(cookie).toMatch(/^tf_media=/);
    const get = await app.request(body.portraitUrl, { headers: { cookie } });
    expect(get.status).toBe(200);
    expect(get.headers.get("cache-control")).toContain("private");
    expect(get.headers.get("content-type")).toContain("image/png");
    const bytes = Buffer.from(await get.arrayBuffer());
    expect(bytes.equals(PNG_1X1)).toBe(true);

    const listed = await (
      await app.request(`/api/campaigns/${campaign.id}/characters`, {
        headers: { authorization: `Bearer ${dm.token}` },
      })
    ).json();
    expect(listed.characters[0].sheet.portraitUrl).toBe(body.portraitUrl);
  });

  it("rejects non-image uploads", async () => {
    const { app, db, dbPath, uploadRoot } = createTestApp();
    cleanups.push(() => {
      cleanupDb(db, dbPath);
      try {
        fs.rmSync(uploadRoot, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    });
    const dm = await registerUser(app);
    const campaign = await createCampaign(app, dm.token);
    const hero = await (
      await app.request(`/api/campaigns/${campaign.id}/characters`, {
        method: "POST",
        headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
        body: JSON.stringify({
          name: "Hero",
          classSlug: "fighter",
          level: 1,
          maxHp: 10,
          currentHp: 10,
          ac: 14,
          abilities: {},
        }),
      })
    ).json();

    const form = new FormData();
    form.append("file", new File([Buffer.from("not-an-image")], "x.txt", { type: "text/plain" }));
    const up = await app.request(`/api/characters/${hero.id}/portrait`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}` },
      body: form,
    });
    expect(up.status).toBe(400);
  });

  it("players may upload only their own character portrait (403 otherwise)", async () => {
    const { app, cleanup } = createTestApp();
    cleanups.push(cleanup);
    const dm = await registerUser(app, { displayName: "DM" });
    const player = await registerUser(app, { displayName: "Player" });
    const other = await registerUser(app, { displayName: "Other" });
    const campaign = await createCampaign(app, dm.token);
    const { code } = await (await app.request(`/api/campaigns/${campaign.id}/join-code/current`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}` },
    })).json();
    for (const u of [player, other]) {
      expect((await app.request(`/api/join`, { method: "POST", headers: { authorization: `Bearer ${u.token}`, "content-type": "application/json" }, body: JSON.stringify({ code }) })).status).toBe(200);
    }

    const makeHero = async (token: string, name: string) =>
      (
        await (
          await app.request(`/api/campaigns/${campaign.id}/characters`, {
            method: "POST",
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            body: JSON.stringify({ name, classSlug: "fighter", level: 1, maxHp: 10, currentHp: 10, ac: 14, abilities: {} }),
          })
        ).json()
      );

    const mine = await makeHero(player.token, "Mine");
    const theirs = await makeHero(other.token, "Theirs");

    const okForm = new FormData();
    okForm.append("file", new File([PNG_1X1], "face.png", { type: "image/png" }));
    expect((await app.request(`/api/characters/${mine.id}/portrait`, { method: "POST", headers: { authorization: `Bearer ${player.token}` }, body: okForm })).status).toBe(200);

    const badForm = new FormData();
    badForm.append("file", new File([PNG_1X1], "face.png", { type: "image/png" }));
    expect((await app.request(`/api/characters/${theirs.id}/portrait`, { method: "POST", headers: { authorization: `Bearer ${player.token}` }, body: badForm })).status).toBe(403);
  });

  it("rejects a file that claims to be an image but is not", async () => {
    const { app, cleanup } = createTestApp();
    cleanups.push(cleanup);
    const dm = await registerUser(app);
    const campaign = await createCampaign(app, dm.token);
    const hero = await (
      await app.request(`/api/campaigns/${campaign.id}/characters`, {
        method: "POST",
        headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
        body: JSON.stringify({ name: "Hero", classSlug: "fighter", level: 1, maxHp: 10, currentHp: 10, ac: 14, abilities: {} }),
      })
    ).json();
    const form = new FormData();
    form.append("file", new File([Buffer.from("not-an-image")], "x.png", { type: "image/png" }));
    const up = await app.request(`/api/characters/${hero.id}/portrait`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}` },
      body: form,
    });
    expect(up.status).toBe(400);
  });

  it("generates a character portrait through Pollinations when the DM has it on, and fails soft when the service is down", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-img-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));

    const okStore = createImageSettingsStore({
      filePath: path.join(dir, "ok.json"),
      sessionSecret: "test-secret",
      fetchImpl: (async () => new Response(PNG_1X1, { headers: { "content-type": "image/png" } })) as typeof fetch,
    });
    okStore.update({ enabled: true, provider: "pollinations" });
    const ok = createTestApp({ imageSettings: okStore });
    cleanups.push(ok.cleanup);
    const dm = await registerUser(ok.app, { displayName: "DM" });
    const campaign = await createCampaign(ok.app, dm.token);
    const hero = await (
      await ok.app.request(`/api/campaigns/${campaign.id}/characters`, {
        method: "POST",
        headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
        body: JSON.stringify({ name: "Lira", speciesSlug: "elf", classSlug: "wizard", level: 1, maxHp: 6, currentHp: 6, ac: 12, abilities: {} }),
      })
    ).json();
    const gen = await ok.app.request(`/api/characters/${hero.id}/portrait/generate`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
      body: "{}",
    });
    expect(gen.status).toBe(200);
    const body = await gen.json();
    expect(body.portraitUrl).toMatch(/^\/api\/uploads\//);
    expect(body.sheet.portraitUrl).toBe(body.portraitUrl);

    const downStore = createImageSettingsStore({
      filePath: path.join(dir, "down.json"),
      sessionSecret: "test-secret",
      fetchImpl: (async () => new Response("nope", { status: 503 })) as typeof fetch,
    });
    downStore.update({ enabled: true, provider: "pollinations" });
    const down = createTestApp({ imageSettings: downStore });
    cleanups.push(down.cleanup);
    const dm2 = await registerUser(down.app, { displayName: "DM2" });
    const camp2 = await createCampaign(down.app, dm2.token);
    const hero2 = await (
      await down.app.request(`/api/campaigns/${camp2.id}/characters`, {
        method: "POST",
        headers: { authorization: `Bearer ${dm2.token}`, "content-type": "application/json" },
        body: JSON.stringify({ name: "Lira", classSlug: "wizard", level: 1, maxHp: 6, currentHp: 6, ac: 12, abilities: {} }),
      })
    ).json();
    const fail = await down.app.request(`/api/characters/${hero2.id}/portrait/generate`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm2.token}`, "content-type": "application/json" },
      body: "{}",
    });
    expect(fail.status).toBe(502);
    const err = await fail.json();
    expect(err.error).toMatch(/upload a picture instead/i);
    const listed = await (
      await down.app.request(`/api/campaigns/${camp2.id}/characters`, { headers: { authorization: `Bearer ${dm2.token}` } })
    ).json();
    expect(listed.characters[0].sheet.portraitUrl).toBeNull();
  });

  it("players cannot generate a portrait for someone else's character (403)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tf-img-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const store = createImageSettingsStore({
      filePath: path.join(dir, "ok.json"),
      sessionSecret: "test-secret",
      fetchImpl: (async () => new Response(PNG_1X1, { headers: { "content-type": "image/png" } })) as typeof fetch,
    });
    store.update({ enabled: true, provider: "pollinations" });
    const { app, cleanup } = createTestApp({ imageSettings: store });
    cleanups.push(cleanup);
    const dm = await registerUser(app, { displayName: "DM" });
    const player = await registerUser(app, { displayName: "Player" });
    const campaign = await createCampaign(app, dm.token);
    const { code } = await (await app.request(`/api/campaigns/${campaign.id}/join-code/current`, {
      method: "POST",
      headers: { authorization: `Bearer ${dm.token}` },
    })).json();
    expect((await app.request(`/api/join`, { method: "POST", headers: { authorization: `Bearer ${player.token}`, "content-type": "application/json" }, body: JSON.stringify({ code }) })).status).toBe(200);
    const theirs = await (
      await app.request(`/api/campaigns/${campaign.id}/characters`, {
        method: "POST",
        headers: { authorization: `Bearer ${dm.token}`, "content-type": "application/json" },
        body: JSON.stringify({ name: "NPC-adj", classSlug: "fighter", level: 1, maxHp: 10, currentHp: 10, ac: 14, abilities: {} }),
      })
    ).json();
    const res = await app.request(`/api/characters/${theirs.id}/portrait/generate`, {
      method: "POST",
      headers: { authorization: `Bearer ${player.token}`, "content-type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(403);
  });
});
