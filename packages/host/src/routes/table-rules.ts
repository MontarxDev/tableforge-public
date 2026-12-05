import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { isCampaignDm } from "../services/characters.js";
import { isCampaignMember, reloadLiveCombat } from "./table.js";
import { latestSessionId } from "../services/spellbook.js";
import { addLimit, LimitError, removeLimit, tapXcard, xcardState } from "../services/session-zero.js";
import { getTableSettings } from "../services/table-settings.js";
import { getCampaign } from "../services/campaigns.js";
import { applyRuleOfCool } from "../services/house-combat.js";
import { requestCheckTool } from "../ai/check-tools.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import {
  consequencesView,
  ConsequenceError,
  deleteDeed,
  deleteReputation,
  recordDeed,
  updateDeed,
  updateReputation,
  upsertSubject,
} from "../services/consequences.js";
import { getAiLogEntry, listAiLog, overruleAiEntry, AiLogError, undoAiEntry } from "../services/ai-log.js";

/** Session zero (lines & veils, X card), consequences (reputation, deeds) and DM override (undo / overrule AI rulings). */
export function createTableRulesRoutes(db: Db, sessionSecret: string, registry?: CatalogRegistry) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const hooks = { reloadCombat: (campaignId: string) => reloadLiveCombat(db, campaignId) };

  const fail = (c: any, e: unknown) => {
    if (e instanceof LimitError || e instanceof ConsequenceError || e instanceof AiLogError) return c.json({ error: e.message, ...((e as any).conflicts ? { conflicts: (e as any).conflicts } : {}) }, ((e as any).status ?? 400) as any);
    throw e;
  };
  const member = (c: any) => isCampaignMember(db, c.req.param("id"), c.get("userId"));
  const dm = (c: any) => isCampaignDm(db, c.req.param("id"), c.get("userId"));

  // ── Session zero ──
  app.get("/campaigns/:id/session-zero", auth, (c) => {
    if (!member(c)) return c.json({ error: "Not allowed" }, 403);
    const x = xcardState(db, c.req.param("id"));
    // The X card is anonymous: only whether it's active, never who or what.
    return c.json({ settings: getTableSettings(db, c.req.param("id")), xcard: { active: x.active }, isDm: dm(c) });
  });
  app.post("/campaigns/:id/xcard", auth, (c) => {
    if (!member(c)) return c.json({ error: "Not allowed" }, 403);
    const id = c.req.param("id");
    const out = tapXcard(db, id, latestSessionId(db, id));
    return c.json({ ok: true, at: out.at });
  });
  app.post("/campaigns/:id/limits", auth, async (c) => {
    if (!member(c)) return c.json({ error: "Not allowed" }, 403);
    const body = await c.req.json<{ list?: string; value?: string }>().catch(() => ({}) as any);
    const list = body.list === "lines" ? "lines" : body.list === "veils" ? "veils" : null;
    if (!list) return c.json({ error: "list must be lines or veils" }, 400);
    try {
      const settings = addLimit(db, c.req.param("id"), list, body.value);
      return c.json({ settings });
    } catch (e) {
      return fail(c, e);
    }
  });
  app.delete("/campaigns/:id/limits", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "Only the DM can remove a limit" }, 403);
    const body = await c.req.json<{ list?: string; value?: string }>().catch(() => ({}) as any);
    const list = body.list === "lines" ? "lines" : body.list === "veils" ? "veils" : null;
    if (!list) return c.json({ error: "list must be lines or veils" }, 400);
    try {
      const settings = removeLimit(db, c.req.param("id"), list, String(body.value ?? ""));
      return c.json({ settings });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/campaigns/:id/rule-of-cool", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    const id = c.req.param("id");
    if (getTableSettings(db, id).coolAction === false) return c.json({ error: "Rule of cool is off at this table" }, 409);
    const body = await c.req.json<any>().catch(() => ({}));
    if (body.hp != null || body.slots != null || body.damage != null) return c.json({ error: "Rule of cool never changes hit points, slots, or damage" }, 400);
    const sessionId = latestSessionId(db, id);
    const campaign = getCampaign(db, id);
    if (!sessionId || !campaign || !registry) return c.json({ error: "No session" }, 409);
    const out = applyRuleOfCool({
      db, registry, campaignId: id, sessionId, userId: c.get("userId"),
      op: String(body.op ?? ""), who: String(body.who ?? ""), ability: body.ability, dc: body.dc, note: body.note,
    });
    if (!out.ok) return c.json({ error: out.error }, 400);
    if (out.stunt) {
      const card = requestCheckTool(
        { character: out.stunt.who, check: out.stunt.ability, dc: out.stunt.dc, reason: out.line },
        { db, registry, campaignId: id, sessionId, userId: c.get("userId"), characterId: null, catalogId: campaign.catalogId },
        "dm",
      );
      if (!card.ok) return c.json({ error: card.error }, 409);
    }
    return c.json({ ok: true, line: out.line });
  });

  // ── Consequences ──
  app.get("/campaigns/:id/consequences", auth, (c) => {
    if (!member(c)) return c.json({ error: "Not allowed" }, 403);
    return c.json(consequencesView(db, c.req.param("id"), { isDm: dm(c) }));
  });
  app.post("/campaigns/:id/consequences/deeds", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    const id = c.req.param("id");
    try {
      const out = recordDeed(db, id, latestSessionId(db, id), await c.req.json(), "dm");
      return c.json(out);
    } catch (e) {
      return fail(c, e);
    }
  });
  app.patch("/campaigns/:id/consequences/deeds/:did", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    try {
      return c.json({ deed: updateDeed(db, c.req.param("id"), c.req.param("did"), await c.req.json()) });
    } catch (e) {
      return fail(c, e);
    }
  });
  app.delete("/campaigns/:id/consequences/deeds/:did", auth, (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    try {
      deleteDeed(db, c.req.param("id"), c.req.param("did"));
      return c.json({ ok: true });
    } catch (e) {
      return fail(c, e);
    }
  });
  app.post("/campaigns/:id/consequences/reputation", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      const rep = upsertSubject(db, c.req.param("id"), { name: body.name, kind: body.kind ?? "npc", visibility: body.visibility });
      const patched = Object.keys(body).some((k) => ["score", "wanted", "bountyGp", "bountyReason", "notes"].includes(k)) ? updateReputation(db, c.req.param("id"), rep.id, body) : rep;
      return c.json({ reputation: patched });
    } catch (e) {
      return fail(c, e);
    }
  });
  app.patch("/campaigns/:id/consequences/reputation/:rid", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    try {
      return c.json({ reputation: updateReputation(db, c.req.param("id"), c.req.param("rid"), await c.req.json()) });
    } catch (e) {
      return fail(c, e);
    }
  });
  app.delete("/campaigns/:id/consequences/reputation/:rid", auth, (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    try {
      deleteReputation(db, c.req.param("id"), c.req.param("rid"));
      return c.json({ ok: true });
    } catch (e) {
      return fail(c, e);
    }
  });

  // ── DM override: AI rulings ──
  app.get("/campaigns/:id/ai-log", auth, (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    return c.json({ entries: listAiLog(db, c.req.param("id"), Number(c.req.query("limit") ?? 30)) });
  });
  app.get("/campaigns/:id/ai-log/:rid", auth, (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    const r = getAiLogEntry(db, c.req.param("id"), c.req.param("rid"));
    return r ? c.json({ entry: r }) : c.json({ error: "Not found" }, 404);
  });
  app.post("/campaigns/:id/ai-log/:rid/undo", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<{ force?: boolean }>().catch(() => ({}) as any);
    try {
      return c.json(undoAiEntry(db, c.req.param("id"), c.req.param("rid"), { force: Boolean(body.force), userId: c.get("userId"), hooks }));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.post("/campaigns/:id/ai-log/:rid/overrule", auth, async (c) => {
    if (!dm(c)) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<{ text?: string; revert?: boolean; force?: boolean }>().catch(() => ({}) as any);
    try {
      return c.json(overruleAiEntry(db, c.req.param("id"), c.req.param("rid"), { text: String(body.text ?? ""), revert: body.revert !== false, force: Boolean(body.force), userId: c.get("userId"), hooks }));
    } catch (e) {
      return fail(c, e);
    }
  });

  return app;
}
