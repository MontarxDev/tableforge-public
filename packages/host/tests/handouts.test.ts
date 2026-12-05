import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { executeTool } from "../src/ai/tools";
import { CatalogRegistry, loadCatalogFromDisk } from "../src/catalog/loader";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/catalogs");
function registry() {
  const r = new CatalogRegistry();
  const l = loadCatalogFromDisk(root, "dnd.srd521.ccby.v1");
  r.register("dnd.srd521.ccby.v1", { manifest: l.manifest, index: l.index, rules: l.rules });
  return r;
}

const H = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

async function table() {
  const t = createTestApp();
  const dm = await registerUser(t.app, { displayName: "DM" });
  const player = await registerUser(t.app, { displayName: "Pat" });
  const other = await registerUser(t.app, { displayName: "Quinn" });
  const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1" });
  const session = await (await t.app.request(`/api/campaigns/${campaign.id}/sessions`, { method: "POST", headers: H(dm.token) })).json();
  const { code } = await (await t.app.request(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST", headers: H(dm.token) })).json();
  for (const u of [player, other]) await t.app.request(`/api/join`, { method: "POST", headers: H(u.token), body: JSON.stringify({ code }) });
  const req = (token: string, path: string, method = "GET", body?: unknown) =>
    t.app.request(path, { method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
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
    ).json()) as any;
  const brann = await make(player.token, "Brann");
  const quinn = await make(other.token, "Quinn Vale");
  const base = `/api/campaigns/${campaign.id}`;
  return { ...t, dm, player, other, campaign, session, req, brann, quinn, base };
}

describe("handouts", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  it("private letters reach only their recipient (list, events, images); show-to-table makes them public", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    expect((await s.req(s.player.token, `${s.base}/handouts`, "POST", { kind: "letter", title: "x", body: "y" })).status).toBe(403);
    const letter = await (
      await s.req(s.dm.token, `${s.base}/handouts`, "POST", { kind: "letter", title: "A note under the door", body: "Meet me at the mill at midnight.", signature: "— a friend", characterIds: [s.brann.id], sessionId: s.session.id })
    ).json();
    expect(letter.toNames).toEqual(["Brann"]);
    const mine = await (await s.req(s.player.token, `${s.base}/handouts`)).json();
    expect(mine.handouts.map((h: any) => h.title)).toEqual(["A note under the door"]);
    expect(mine.handouts[0].toUserIds).toBeUndefined();
    const theirs = await (await s.req(s.other.token, `${s.base}/handouts`)).json();
    expect(theirs.handouts).toHaveLength(0);
    expect((await s.req(s.other.token, `${s.base}/handouts/${letter.id}`)).status).toBe(404);
    const evQ = await (await s.req(s.other.token, `/api/sessions/${s.session.id}/events`)).json();
    const evB = await (await s.req(s.player.token, `/api/sessions/${s.session.id}/events`)).json();
    const kinds = (x: any) => (x.events ?? x).map((e: any) => e.kind);
    expect(kinds(evQ)).not.toContain("dm_handout");
    expect(kinds(evB)).toContain("dm_handout");
    expect(JSON.stringify(evQ)).not.toContain("midnight");

    const pic = await (await s.req(s.dm.token, `${s.base}/handouts`, "POST", { kind: "map", title: "Old map", imageData: PNG, characterIds: [s.brann.id] })).json();
    expect(pic.imageUrl).toMatch(/^\/api\/handout-img\//);
    const img = await s.app.request(pic.imageUrl);
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect((await s.app.request(pic.imageUrl.replace(/\/[^/]+$/, "/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"))).status).toBe(404);
    expect((await s.req(s.dm.token, `${s.base}/handouts`, "POST", { kind: "image", title: "bad", imageData: "data:text/html;base64,PGI+" })).status).toBe(400);

    await s.req(s.player.token, `${s.base}/handouts/${letter.id}/seen`, "POST", {});
    const dmView = await (await s.req(s.dm.token, `${s.base}/handouts`)).json();
    expect(dmView.handouts.find((h: any) => h.id === letter.id).seenCount).toBe(1);
    await s.req(s.dm.token, `${s.base}/handouts/${letter.id}/table`, "POST", { show: true, sessionId: s.session.id });
    const now = await (await s.req(s.other.token, `${s.base}/handouts`)).json();
    expect(now.handouts.map((h: any) => h.id)).toContain(letter.id);
    expect((await s.req(s.player.token, `${s.base}/handouts/${letter.id}`, "DELETE")).status).toBe(403);
    expect((await s.req(s.dm.token, `${s.base}/handouts/${letter.id}`, "DELETE")).status).toBe(200);
  });

  it("item cards (optionally given) and the give_handout AI tool", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const card = await (await s.req(s.dm.token, `${s.base}/handouts`, "POST", { kind: "item", itemSlug: "bag-of-holding", giveItem: true, characterIds: [s.quinn.id] })).json();
    expect(card.item.name).toBe("Bag of Holding");
    expect(card.item.text).toMatch(/interior space/);
    const q = (await (await s.req(s.other.token, `/api/characters/${s.quinn.id}`)).json()).sheet;
    expect(q.inventory.some((i: any) => i.slug === "bag-of-holding")).toBe(true);
    const ctx = { rng: Math.random, characterId: null as any, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, db: s.db, registry: registry() } as any;
    const r: any = await executeTool("give_handout", { kind: "letter", title: "Sealed orders", body: "Burn this after reading.", signature: "— Captain Vey", character_names: ["Quinn"] }, ctx);
    expect(r.ok).toBe(true);
    const qList = await (await s.req(s.other.token, `${s.base}/handouts`)).json();
    expect(qList.handouts.map((h: any) => h.title)).toContain("Sealed orders");
    const bList = await (await s.req(s.player.token, `${s.base}/handouts`)).json();
    expect(bList.handouts.map((h: any) => h.title)).not.toContain("Sealed orders");
    const pub: any = await executeTool("give_handout", { kind: "item", title: "Potion", item_name: "Potion of Healing" }, ctx);
    expect(pub.ok).toBe(true);
    expect((await (await s.req(s.player.token, `${s.base}/handouts`)).json()).handouts.length).toBe(1);
  });


  it("fails closed when unknown recipient fields are sent without characterIds (B18 / 0.4)", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const bad = await s.req(s.dm.token, `${s.base}/handouts`, "POST", {
      kind: "letter",
      title: "Secret note",
      body: "For your eyes only.",
      toUserIds: [s.player.id],
    });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/characterIds|Unrecognized recipient/i);
    const also = await s.req(s.dm.token, `${s.base}/handouts`, "POST", {
      kind: "letter",
      title: "Secret note 2",
      body: "Still private.",
      recipientUserIds: [s.player.id],
    });
    expect(also.status).toBe(400);
    const ok = await s.req(s.dm.token, `${s.base}/handouts`, "POST", {
      kind: "letter",
      title: "Town crier",
      body: "Hear ye!",
      everyone: true,
    });
    expect(ok.status).toBe(201);
    expect((await ok.json()).everyone).toBe(true);
  });
});
