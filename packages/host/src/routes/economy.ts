import { Hono } from "hono";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { requireAuth } from "./auth.js";
import { isCampaignDm, listCharactersForCampaign } from "../services/characters.js";
import { buy, getShop, haggleRoll, listShops, openShop, sell, shopView, ShopError, updateShop } from "../services/shops.js";
import { assignItem, awardLoot, claimItem, dismissLoot, distributeLoot, generateLoot, getLoot, listLoot, LootError, lootView, resolveItems } from "../services/loot.js";
import { getCampaign } from "../services/campaigns.js";
import { publish } from "../services/realtime.js";

/**
 * Shops (buy / sell / haggle) and loot (Tableforge treasure tables, party split). Everything is
 * under /campaigns/:id so the member guard applies; DM-only writes are checked here.
 */
export function createEconomyRoutes(db: Db, registry: CatalogRegistry, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const fail = (c: any, e: any) => {
    const status = e instanceof ShopError || e instanceof LootError ? e.status : 400;
    return c.json({ error: e?.message ?? "Failed" }, status);
  };
  const dm = (c: any) => isCampaignDm(db, c.req.param("id"), c.get("userId"));
  const myCharacter = (c: any, explicit?: string | null) => {
    const party = listCharactersForCampaign(db, c.req.param("id"));
    if (explicit && party.some((p) => p.id === explicit)) return explicit;
    return party.find((p) => p.ownerUserId === c.get("userId"))?.id ?? null;
  };
  const shopIn = (c: any) => {
    const s = getShop(db, c.req.param("shopId"));
    if (!s || s.campaignId !== c.req.param("id")) throw new ShopError("Shop not found", 404);
    return s;
  };
  const lootIn = (c: any) => {
    const p = getLoot(db, c.req.param("lootId"));
    if (!p || p.campaignId !== c.req.param("id")) throw new LootError("Not found", 404);
    return p;
  };
  const changed = (c: any, characterId?: string | null) => publish(c.req.param("id"), { type: "character", characterId: characterId ?? null, reason: "economy" });

  // ---------------------------------------------------------------- shops
  app.get("/campaigns/:id/shops", auth, (c) => {
    const isDm = dm(c);
    const characterId = myCharacter(c, c.req.query("characterId"));
    return c.json({ shops: listShops(db, c.req.param("id"), { includeClosed: isDm && c.req.query("all") === "1" }).map((s) => shopView(db, registry, s, { characterId, isDm })) });
  });
  app.get("/campaigns/:id/shops/:shopId", auth, (c) => {
    try {
      const s = shopIn(c);
      const isDm = dm(c);
      if (s.status !== "open" && !isDm) throw new ShopError("Closed", 404);
      return c.json(shopView(db, registry, s, { characterId: myCharacter(c, c.req.query("characterId")), isDm }));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.post("/campaigns/:id/shops", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      const s = openShop(db, registry, c.req.param("id"), { ...body, userId: c.get("userId") });
      return c.json(shopView(db, registry, s, { characterId: null, isDm: true }), 201);
    } catch (e) {
      return fail(c, e);
    }
  });
  app.patch("/campaigns/:id/shops/:shopId", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      shopIn(c);
      const s = updateShop(db, registry, c.req.param("shopId"), body, { userId: c.get("userId"), sessionId: body.sessionId });
      return c.json(shopView(db, registry, s, { characterId: null, isDm: true }));
    } catch (e) {
      return fail(c, e);
    }
  });
  for (const action of ["buy", "sell", "haggle"] as const) {
    app.post(`/campaigns/:id/shops/:shopId/${action}`, auth, async (c) => {
      const body = await c.req.json<any>().catch(() => ({}));
      try {
        shopIn(c);
        const characterId = myCharacter(c, body.characterId);
        if (!characterId) throw new ShopError("You need a character first");
        const args = { characterId, slug: body.slug, qty: body.qty, userId: c.get("userId"), isDm: dm(c), sessionId: body.sessionId };
        const out = action === "buy" ? buy(db, registry, c.req.param("shopId"), args) : action === "sell" ? sell(db, registry, c.req.param("shopId"), args) : haggleRoll(db, c.req.param("shopId"), args);
        changed(c, characterId);
        const s = getShop(db, c.req.param("shopId"))!;
        return c.json({ ...out, shop: shopView(db, registry, s, { characterId, isDm: dm(c) }) });
      } catch (e) {
        return fail(c, e);
      }
    });
  }

  // ---------------------------------------------------------------- loot
  app.get("/campaigns/:id/loot", auth, (c) => c.json({ loot: listLoot(db, c.req.param("id"), { all: dm(c) && c.req.query("all") === "1" }).map((p) => lootView(db, p, { isDm: dm(c) })) }));
  /** DM: roll on the Tableforge tables (preview only). */
  app.post("/campaigns/:id/loot/generate", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json(generateLoot(db, registry, c.req.param("id"), body));
    } catch (e) {
      return fail(c, e);
    }
  });
  /** DM: award a pile (from a preview, or hand-picked items/coins). */
  app.post("/campaigns/:id/loot", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      const campaign = getCampaign(db, c.req.param("id"))!;
      let items = Array.isArray(body.items) ? body.items : [];
      // Hand-picked catalog items arrive as slugs; treasure rows from a preview arrive complete.
      const refs = items.filter((i: any) => typeof i === "string" || (i && !i.category));
      const full = items.filter((i: any) => i && typeof i === "object" && i.category);
      const resolved = resolveItems(registry, campaign.catalogId, refs);
      if (resolved.missing.length) throw new LootError(`Unknown item: ${resolved.missing.join(", ")}`);
      items = [...full.map((i: any) => ({ slug: String(i.slug), name: String(i.name).slice(0, 80), category: String(i.category), qty: Math.max(1, Math.floor(Number(i.qty) || 1)), rarity: i.rarity ?? null, valueCp: Number(i.valueCp) || null, magic: Boolean(i.magic) })), ...resolved.items];
      // Treasure rows must be real gem/art values from the tables; catalog rows must exist.
      for (const i of items) {
        if (i.category === "treasure") {
          if (!/^(gem|art)-\d+-/.test(i.slug)) throw new LootError(`Bad treasure ${i.slug}`);
          i.valueCp = Number(i.slug.split("-")[1]) * 100;
        } else if (!resolveItems(registry, campaign.catalogId, [i.slug]).items.length) throw new LootError(`Unknown item ${i.slug}`);
      }
      const p = awardLoot(db, registry, c.req.param("id"), { source: body.source, table: body.table, coins: body.coins, items, recipients: body.recipients, userId: c.get("userId"), sessionId: body.sessionId });
      return c.json(lootView(db, p, { isDm: dm(c) }), 201);
    } catch (e) {
      return fail(c, e);
    }
  });
  app.post("/campaigns/:id/loot/:lootId/claim", auth, async (c) => {
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      lootIn(c);
      const characterId = myCharacter(c, body.characterId);
      if (!characterId) throw new LootError("You need a character first");
      return c.json(lootView(db, claimItem(db, c.req.param("lootId"), { itemId: body.itemId, characterId, userId: c.get("userId"), isDm: dm(c), sessionId: body.sessionId }), { isDm: dm(c) }));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.post("/campaigns/:id/loot/:lootId/assign", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      lootIn(c);
      const p = assignItem(db, registry, c.req.param("lootId"), { itemId: body.itemId, characterId: body.characterId, userId: c.get("userId"), sessionId: body.sessionId });
      changed(c, body.characterId);
      return c.json(lootView(db, p, { isDm: dm(c) }));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.post("/campaigns/:id/loot/:lootId/distribute", auth, async (c) => {
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      lootIn(c);
      const out = distributeLoot(db, registry, c.req.param("lootId"), { userId: c.get("userId"), isDm: dm(c), sessionId: body.sessionId });
      changed(c);
      return c.json({ ...lootView(db, out.pile, { isDm: dm(c) }), text: out.text });
    } catch (e) {
      return fail(c, e);
    }
  });
  app.post("/campaigns/:id/loot/:lootId/dismiss", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    try {
      lootIn(c);
      return c.json(lootView(db, dismissLoot(db, c.req.param("lootId")), { isDm: dm(c) }));
    } catch (e) {
      return fail(c, e);
    }
  });
  return app;
}
