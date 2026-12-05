import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { createSession, getSessionBundle, closeSession, getSession } from "../services/sessions.js";
import { getCampaign } from "../services/campaigns.js";
import { appendEvent, listEvents } from "../services/event-log.js";
import { isCampaignDm } from "../services/characters.js";
import { eventForViewer } from "@tableforge/shared";

export function createSessionRoutes(db: Db, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.post("/campaigns/:id/sessions", auth, async (c) => {
    const campaign = getCampaign(db, c.req.param("id"));
    if (!campaign) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, campaign.id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const session = createSession(db, campaign.id);
    return c.json(session, 201);
  });

  app.get("/sessions/:id", auth, async (c) => {
    const bundle = getSessionBundle(db, c.req.param("id"));
    if (!bundle) return c.json({ error: "Not found" }, 404);
    const userId = c.get("userId");
    const isDm = isCampaignDm(db, bundle.session.campaignId, userId);
    return c.json({ ...bundle, events: bundle.events.map((ev) => eventForViewer(ev as any, { userId, isDm })).filter(Boolean) });
  });

  app.get("/sessions/:id/events", auth, async (c) => {
    const session = getSession(db, c.req.param("id"));
    if (!session) return c.json({ error: "Not found" }, 404);
    const userId = c.get("userId");
    const isDm = isCampaignDm(db, session.campaignId, userId);
    // Same per-viewer rules as the live stream (DM-only kinds, whispers, redacted tool results).
    const events = listEvents(db, session.id)
      .map((ev) => eventForViewer(ev as any, { userId, isDm }))
      .filter(Boolean);
    return c.json({ events });
  });

  app.post("/sessions/:id/whisper", auth, async (c) => {
    const userId = c.get("userId");
    const session = getSession(db, c.req.param("id"));
    if (!session) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, session.campaignId, userId)) {
      return c.json({ error: "DM only" }, 403);
    }
    const body = await c.req.json<{ toUserId?: string; text?: string }>();
    if (!body.toUserId || !body.text?.trim()) {
      return c.json({ error: "toUserId and text required" }, 400);
    }
    const ev = appendEvent(db, session.id, "dm_whisper", {
      fromUserId: userId,
      toUserId: body.toUserId,
      text: body.text.trim(),
    });
    return c.json(ev, 201);
  });

  app.post("/sessions/:id/close", auth, async (c) => {
    const open = getSession(db, c.req.param("id"));
    if (!open) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, open.campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<{ summary?: string }>().catch(() => ({}));
    const session = closeSession(db, c.req.param("id"), (body as any).summary);
    if (!session) return c.json({ error: "Not found" }, 404);
    return c.json(session);
  });

  return app;
}
