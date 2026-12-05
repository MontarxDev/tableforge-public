import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";

/**
 * The "DM tools" panel (party sheets, secret give/take, conditions, whispers, growth, handouts,
 * shops & loot, remote play, backups) is DM-only in the UI. The server must refuse every one of
 * its endpoints for a player, and never hand a player the DM-only payloads behind it.
 */
const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

async function table() {
  const t = createTestApp();
  afterAll.push(t.cleanup);
  const dm = await registerUser(t.app, { displayName: "DM" });
  const pat = await registerUser(t.app, { displayName: "Pat" });
  const quinn = await registerUser(t.app, { displayName: "Quinn" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1" });
  const req = (token: string, path: string, method = "GET", body?: unknown) =>
    t.app.request(path, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
  const session = await (await req(dm.token, `/api/campaigns/${campaign.id}/sessions`, "POST")).json();
  const { code } = await (await req(dm.token, `/api/campaigns/${campaign.id}/join-code/current`, "POST")).json();
  for (const u of [pat, quinn]) await req(u.token, `/api/join`, "POST", { code });
  const make = async (token: string, name: string) =>
    (await (
      await req(token, `/api/campaigns/${campaign.id}/characters`, "POST", {
        name,
        abilityMethod: "standard",
        baseAbilities: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
        classSlug: "fighter",
        speciesSlug: "human",
        backgroundSlug: "soldier",
        backgroundBonus: { plus2: "str", plus1: "con" },
        skills: ["Perception", "Survival"],
        speciesSkills: ["Insight"],
        originFeat: "skilled",
        featChoices: { skilled: { skills: ["Arcana", "History", "Persuasion"] } },
      })
    ).json()) as { id: string };
  const patHero = await make(pat.token, "Bram");
  const quinnHero = await make(quinn.token, "Ivy");
  return { ...t, dm, pat, quinn, campaign, session, req, patHero, quinnHero };
}

const afterAll: Array<() => void> = [];

describe("DM tools are DM-only on the server", () => {
  afterEach(() => {
    while (afterAll.length) afterAll.pop()?.();
  });
  it("refuses every DM tools endpoint for a player (403), even on their own character", async () => {
    const t = await table();
    const cid = t.campaign.id;
    const sid = t.session.id;
    const mine = t.patHero.id;
    const theirs = t.quinnHero.id;
    const calls: Array<[string, string, unknown?]> = [
      // Party: secret give/take, conditions, quick level-up, level grants, whispers
      [`/api/characters/${theirs}/inventory`, "POST", { action: "give", slug: "longsword", sessionId: sid, secret: true }],
      [`/api/characters/${mine}/inventory`, "POST", { action: "give", slug: "longsword", sessionId: sid, secret: true }],
      [`/api/characters/${theirs}/inventory`, "POST", { action: "take", slug: "longsword", sessionId: sid }],
      [`/api/characters/${mine}/gold`, "POST", { delta: 500, sessionId: sid, secret: true }],
      [`/api/characters/${theirs}/gold`, "POST", { delta: -5, sessionId: sid }],
      [`/api/characters/${theirs}/conditions`, "POST", { action: "add", slug: "poisoned", sessionId: sid }],
      [`/api/characters/${mine}/conditions`, "POST", { action: "remove", slug: "poisoned", sessionId: sid }],
      [`/api/characters/${mine}/level-up`, "POST", { sessionId: sid }],
      [`/api/characters/${mine}/level-up/grant`, "POST", { levels: 3 }],
      [`/api/sessions/${sid}/whisper`, "POST", { toUserId: t.quinn.user.id, text: "psst" }],
      // Growth + table settings
      [`/api/campaigns/${cid}/xp`, "POST", { amount: 9000, characterIds: [mine] }],
      [`/api/campaigns/${cid}/settings`, "PUT", { xpMode: "milestone" }],
      // Handouts, shops, loot
      [`/api/campaigns/${cid}/handouts`, "POST", { title: "Forged", text: "x", to: "all" }],
      [`/api/campaigns/${cid}/shops`, "POST", { name: "Mine now", items: [] }],
      [`/api/campaigns/${cid}/loot/generate`, "POST", { table: "individual-0-4" }],
      [`/api/campaigns/${cid}/loot`, "POST", { coins: { gp: 1000 }, recipients: [mine] }],
      // Play from anywhere + join codes
      [`/api/remote/start`, "POST", {}],
      [`/api/remote/stop`, "POST", {}],
      [`/api/campaigns/${cid}/join-code/current`, "POST"],
      [`/api/campaigns/${cid}/join-code/rotate`, "POST"],
      // Backups & campaign file
      [`/api/campaigns/${cid}/backups`, "GET"],
      [`/api/campaigns/${cid}/backups`, "POST", {}],
      [`/api/campaigns/${cid}/bundle`, "GET"],
      // Session lifecycle
      [`/api/campaigns/${cid}/sessions`, "POST"],
      [`/api/campaigns/${cid}/sessions/next`, "POST", {}],
      [`/api/sessions/${sid}/close`, "POST", {}],
    ];
    const allowed: string[] = [];
    for (const [path, method, body] of calls) {
      const res = await t.req(t.pat.token, path, method, body);
      if (res.status !== 403) allowed.push(`${method} ${path} → ${res.status}`);
    }
    expect(allowed).toEqual([]);

    // Nothing leaked through: Pat's sheet is untouched by the refused secret calls, the session is still open.
    const sheet = (await (await t.req(t.pat.token, `/api/characters/${mine}`)).json()).sheet;
    expect(sheet.inventory.filter((i: any) => i.slug === "longsword").length).toBeLessThanOrEqual(1);
    expect(sheet.level).toBe(1);
    expect(sheet.conditions ?? []).not.toContain("poisoned");
    const s = await (await t.req(t.dm.token, `/api/sessions/${sid}`)).json();
    expect(s.session?.status ?? s.status).not.toBe("closed");
  });

  it("the DM can still use them", async () => {
    const t = await table();
    const ok = async (path: string, method: string, body?: unknown) => {
      const res = await t.req(t.dm.token, path, method, body);
      expect(res.status, `${method} ${path}`).toBeLessThan(300);
    };
    await ok(`/api/characters/${t.quinnHero.id}/inventory`, "POST", { action: "give", slug: "longsword", sessionId: t.session.id, secret: true });
    await ok(`/api/characters/${t.quinnHero.id}/conditions`, "POST", { action: "add", slug: "poisoned", sessionId: t.session.id });
    await ok(`/api/sessions/${t.session.id}/whisper`, "POST", { toUserId: t.quinn.user.id, text: "only you" });
    await ok(`/api/campaigns/${t.campaign.id}/backups`, "GET");
    await ok(`/api/sessions/${t.session.id}/close`, "POST", {});
  });

  it("players never receive the DM tools' payloads", async () => {
    const t = await table();
    const sid = t.session.id;
    await t.req(t.dm.token, `/api/characters/${t.quinnHero.id}/inventory`, "POST", { action: "give", slug: "longsword", sessionId: sid, secret: true });
    await t.req(t.dm.token, `/api/characters/${t.quinnHero.id}/gold`, "POST", { delta: 25, sessionId: sid, secret: true });
    await t.req(t.dm.token, `/api/sessions/${sid}/whisper`, "POST", { toUserId: t.quinn.user.id, text: "the vizier lies" });

    const kinds = async (token: string) => ((await (await t.req(token, `/api/sessions/${sid}/events`)).json()).events as any[]).map((e) => e.kind);
    const pat = await kinds(t.pat.token);
    expect(pat).not.toContain("dm_secret_inventory");
    expect(pat).not.toContain("dm_secret_gold");
    expect(pat).not.toContain("dm_whisper");
    expect(await kinds(t.quinn.token)).toContain("dm_whisper"); // the recipient does get it
    const dm = await kinds(t.dm.token);
    expect(dm).toEqual(expect.arrayContaining(["dm_secret_inventory", "dm_secret_gold", "dm_whisper"]));

    // Remote status: players get on/off and the link only, not install steps or the client build.
    const remote = await (await t.req(t.pat.token, `/api/remote`)).json();
    expect(Object.keys(remote).sort()).toEqual(["state", "url"]);
    // Backups list and bundle stay closed (no backup folder path, no campaign file).
    expect((await t.req(t.pat.token, `/api/campaigns/${t.campaign.id}/backups`)).status).toBe(403);
  });
});
