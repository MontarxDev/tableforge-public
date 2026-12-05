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

describe("shops, purse and loot API", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
  });

  it("migrates gp to a coin purse and accepts coin deltas", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    expect(s.brann.sheet.coins.gp).toBe(s.brann.sheet.gold);
    const r = await (await s.req(s.dm.token, `/api/characters/${s.brann.id}/gold`, "POST", { coins: { gp: 3, sp: 25, cp: 7 }, sessionId: s.session.id })).json();
    expect(r.coins.sp).toBe(25);
    expect(r.coins.cp).toBe(7);
    // Legacy sheet.gold is whole gp only (cpToGp floors); purse coins keep exact copper.
    const beforeCp =
      s.brann.sheet.coins.cp +
      s.brann.sheet.coins.sp * 10 +
      s.brann.sheet.coins.ep * 50 +
      s.brann.sheet.coins.gp * 100 +
      s.brann.sheet.coins.pp * 1000;
    expect(r.gold).toBe(Math.floor((beforeCp + 300 + 250 + 7) / 100));
  });

  it("DM opens a shop; players buy with change, sell at half, haggle once", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    expect((await s.req(s.player.token, `${s.base}/shops`, "POST", { type: "blacksmith" })).status).toBe(403);
    const shop = await (await s.req(s.dm.token, `${s.base}/shops`, "POST", { type: "blacksmith", name: "The Gilded Anvil", sessionId: s.session.id })).json();
    expect(shop.stock.length).toBeGreaterThan(5);
    const longsword = shop.stock.find((i: any) => i.slug === "longsword");
    expect(longsword.priceCp).toBe(1500);
    await s.req(s.dm.token, `/api/characters/${s.brann.id}/gold`, "POST", { coins: { gp: 20 } });
    const before = (await (await s.req(s.player.token, `/api/characters/${s.brann.id}`)).json()).sheet;
    const bought = await (await s.req(s.player.token, `${s.base}/shops/${shop.id}/buy`, "POST", { slug: "longsword", sessionId: s.session.id })).json();
    expect(bought.totalCp).toBe(1500);
    const cpBefore = before.coins.cp + before.coins.sp * 10 + before.coins.ep * 50 + before.coins.gp * 100 + before.coins.pp * 1000;
    const c = bought.sheet.coins;
    expect(c.cp + c.sp * 10 + c.ep * 50 + c.gp * 100 + c.pp * 1000).toBe(cpBefore - 1500);
    expect(bought.sheet.inventory.find((i: any) => i.slug === "longsword").qty).toBeGreaterThanOrEqual(1);
    // Someone else's character cannot shop with Brann's purse.
    expect((await s.req(s.other.token, `${s.base}/shops/${shop.id}/buy`, "POST", { slug: "longsword", characterId: s.brann.id })).status).toBe(403);

    const offer = bought.shop.offers.find((o: any) => o.slug === "longsword");
    expect(offer.offerCp).toBe(750);
    const sold = await (await s.req(s.player.token, `${s.base}/shops/${shop.id}/sell`, "POST", { slug: "longsword", sessionId: s.session.id })).json();
    expect(sold.totalCp).toBe(750);
    const h = await (await s.req(s.player.token, `${s.base}/shops/${shop.id}/haggle`, "POST", { sessionId: s.session.id })).json();
    expect(typeof h.total).toBe("number");
    expect(h.event.payload.kind).toBe("haggle");
    expect((await s.req(s.player.token, `${s.base}/shops/${shop.id}/haggle`, "POST", {})).status).toBe(400);
    if (h.success) expect(h.shop.stock.find((i: any) => i.slug === "longsword").priceCp).toBe(1350);

    // Closed shops vanish for players but not for the DM.
    await s.req(s.dm.token, `${s.base}/shops/${shop.id}`, "PATCH", { status: "closed" });
    expect((await (await s.req(s.player.token, `${s.base}/shops?all=1`)).json()).shops).toHaveLength(0);
    expect((await (await s.req(s.dm.token, `${s.base}/shops?all=1`)).json()).shops).toHaveLength(1);
    expect((await s.req(s.player.token, `${s.base}/shops/${shop.id}/buy`, "POST", { slug: "dagger" })).status).toBe(400);
  });

  it("loot: DM previews and awards; party claims and divides with even coin shares", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    expect((await s.req(s.player.token, `${s.base}/loot/generate`, "POST", { kind: "hoard", cr: 3 })).status).toBe(403);
    const prev = await (await s.req(s.dm.token, `${s.base}/loot/generate`, "POST", { kind: "hoard", cr: 3 })).json();
    expect(prev.table).toMatch(/Tableforge/);
    const pile = await (
      await s.req(s.dm.token, `${s.base}/loot`, "POST", { source: "the bandit camp", coins: { gp: 31, sp: 4 }, items: ["Potion of Healing", "longsword", { slug: "gem-10-azurite", name: "Azurite (10 gp gem)", category: "treasure", qty: 1, valueCp: 999999 }], sessionId: s.session.id })
    ).json();
    expect(pile.items).toHaveLength(3);
    expect(pile.items.find((i: any) => i.category === "treasure").valueCp).toBe(1000);
    expect((await s.req(s.dm.token, `${s.base}/loot`, "POST", { items: ["Vorpal Banana"] })).status).toBe(400);
    const potion = pile.items.find((i: any) => /potion/.test(i.slug));
    const sword = pile.items.find((i: any) => i.slug === "longsword");
    await s.req(s.player.token, `${s.base}/loot/${pile.id}/claim`, "POST", { itemId: potion.id });
    await s.req(s.other.token, `${s.base}/loot/${pile.id}/claim`, "POST", { itemId: potion.id });
    await s.req(s.other.token, `${s.base}/loot/${pile.id}/claim`, "POST", { itemId: sword.id });
    const g0 = (await (await s.req(s.player.token, `/api/characters/${s.brann.id}`)).json()).sheet.coins;
    const out = await (await s.req(s.player.token, `${s.base}/loot/${pile.id}/distribute`, "POST", { sessionId: s.session.id })).json();
    expect(out.text).toMatch(/roll-off/);
    expect(out.status).toBe("open"); // the gem is unclaimed
    const b = (await (await s.req(s.player.token, `/api/characters/${s.brann.id}`)).json()).sheet;
    const q = (await (await s.req(s.other.token, `/api/characters/${s.quinn.id}`)).json()).sheet;
    expect(b.coins.gp - g0.gp).toBe(15);
    expect(q.inventory.some((i: any) => i.slug === "longsword")).toBe(true);
    const potionOwners = [b, q].filter((sh: any) => sh.inventory.some((i: any) => i.slug === potion.slug && i.qty >= 1));
    expect(potionOwners.length).toBeGreaterThanOrEqual(1);
    // DM hands out the rest; the pile closes.
    const gem = pile.items.find((i: any) => i.category === "treasure");
    const done = await (await s.req(s.dm.token, `${s.base}/loot/${pile.id}/assign`, "POST", { itemId: gem.id, characterId: s.brann.id })).json();
    expect(done.status).toBe("done");
    const b2 = (await (await s.req(s.player.token, `/api/characters/${s.brann.id}`)).json()).sheet;
    expect(b2.inventory.find((i: any) => i.slug === "gem-10-azurite").valueCp).toBe(1000);
  });

  it("unidentified magic loot never reaches players' phones (pile, sheet, list); the DM still sees it", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const pile = await (await s.req(s.dm.token, `${s.base}/loot`, "POST", { source: "the vault", items: ["Bag of Holding", "longsword"] })).json();
    const real = pile.items.find((i: any) => i.magic);
    expect(real?.name).toBe("Bag of Holding"); // DM view
    const seen = JSON.stringify(await (await s.req(s.player.token, `${s.base}/loot`)).json());
    expect(seen).not.toMatch(/bag[- ]of[- ]holding/i);
    expect(seen).toMatch(/longsword/i); // mundane items stay readable
    await s.req(s.dm.token, `${s.base}/loot/${pile.id}/assign`, "POST", { itemId: real.id, characterId: s.brann.id });
    const mine = await (await s.req(s.player.token, `/api/characters/${s.brann.id}`)).json();
    expect(JSON.stringify(mine)).not.toMatch(/bag[- ]of[- ]holding/i);
    const masked = mine.sheet.inventory.find((i: any) => i.identified === false);
    expect(masked.slug).toMatch(/^unidentified-0$/);
    expect(masked.name).toMatch(/^Unidentified /);
    expect(JSON.stringify(await (await s.req(s.other.token, `${s.base}/characters`)).json())).not.toMatch(/bag[- ]of[- ]holding/i);
    const dmView = await (await s.req(s.dm.token, `/api/characters/${s.brann.id}`)).json();
    expect(dmView.sheet.inventory.some((i: any) => i.slug === "bag-of-holding" && i.identified === false)).toBe(true);
    // The player can still drop it by its masked slug; the server maps it back.
    const after = await (await s.req(s.player.token, `/api/characters/${s.brann.id}/inventory`, "POST", { action: "take", slug: masked.slug })).json();
    expect(JSON.stringify(after)).not.toMatch(/bag[- ]of[- ]holding/i);
    const dm2 = await (await s.req(s.dm.token, `/api/characters/${s.brann.id}`)).json();
    expect(dm2.sheet.inventory.some((i: any) => i.slug === "bag-of-holding")).toBe(false);
  });

  it("AI tools open_shop and award_loot", async () => {
    const s = await table();
    cleanups.push(s.cleanup);
    const ctx = { rng: Math.random, characterId: null as any, userId: s.dm.user.id, campaignId: s.campaign.id, sessionId: s.session.id, catalogId: s.campaign.catalogId, db: s.db, registry: registry() } as any;
    const shop = await executeTool("open_shop", { type: "alchemist", name: "Mossy Mortar" }, ctx);
    expect(shop.ok).toBe(true);
    expect((shop as any).data.items_on_sale).toBeGreaterThan(0);
    const list = await (await s.req(s.player.token, `${s.base}/shops`)).json();
    expect(list.shops[0].name).toBe("Mossy Mortar");
    const closed = await executeTool("open_shop", { type: "alchemist", name: "mossy mortar", close: true }, ctx);
    expect(closed.ok).toBe(true);
    const loot = await executeTool("award_loot", { kind: "individual", cr: 2, source: "the goblins", items: ["Potion of Healing"] }, ctx);
    expect(loot.ok).toBe(true);
    const piles = await (await s.req(s.player.token, `${s.base}/loot`)).json();
    expect(piles.loot[0].source).toBe("the goblins");
    expect(piles.loot[0].items.some((i: any) => /potion-of-healing/.test(i.slug))).toBe(true);
  });
});
