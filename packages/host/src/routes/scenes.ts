import fs from "node:fs";
import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { isCampaignMember } from "./table.js";
import { isCampaignDm } from "../services/characters.js";
import { getSession } from "../services/sessions.js";
import type { SceneService } from "../services/scene-art.js";
import { recentMoments } from "../services/moments.js";
import { mediaUserId } from "../auth/media-token.js";

/**
 * Living scene art API. Players read; the DM sets/regenerates/uploads scenes and the budget.
 * Painted/uploaded scene images are served to campaign members only (media cookie or bearer).
 */
export function createSceneRoutes(db: Db, sessionSecret: string, scenes: SceneService) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  const sessionFor = (campaignId: string, sessionId?: string | null) =>
    sessionId && getSession(db, sessionId)?.campaignId === campaignId ? sessionId : null;

  app.get("/scenes/:campaignId/:file", (c) => {
    const cid = c.req.param("campaignId");
    const userId = mediaUserId(c, sessionSecret);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    if (!isCampaignMember(db, cid, userId)) return c.json({ error: "Not allowed" }, 403);
    const f = scenes.readFile(cid, c.req.param("file"));
    if (!f) return c.json({ error: "Not found" }, 404);
    return new Response(fs.readFileSync(f.path), { headers: { "content-type": f.mime, "cache-control": "private, max-age=86400", vary: "cookie" } });
  });

  app.get("/campaigns/:id/scene", auth, (c) => {
    const id = c.req.param("id");
    if (!isCampaignMember(db, id, c.get("userId"))) return c.json({ error: "Not allowed" }, 403);
    return c.json({ ...scenes.getState(id, c.req.query("sessionId") ?? null), moments: recentMoments(id).slice(-5) });
  });

  const dmOnly = (id: string, userId: string) => isCampaignDm(db, id, userId);

  app.post("/campaigns/:id/scene", auth, async (c) => {
    const id = c.req.param("id");
    if (!dmOnly(id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    if (!b.presetSlug && !String(b.title ?? b.description ?? b.location ?? "").trim()) return c.json({ error: "title or description required" }, 400);
    try {
      const out = scenes.setScene({
        campaignId: id,
        sessionId: sessionFor(id, b.sessionId),
        title: b.title,
        description: b.description,
        mood: b.mood,
        location: b.location,
        presetSlug: b.presetSlug,
        regenerate: Boolean(b.regenerate),
      });
      return c.json(out, 201);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.post("/campaigns/:id/scene/regenerate", auth, async (c) => {
    const id = c.req.param("id");
    if (!dmOnly(id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      const out = scenes.regenerate(id, sessionFor(id, b.sessionId));
      if (!out.pending) {
        const msg = out.reason === "offline" ? "No image API configured — using curated backdrops" : out.reason === "budget" ? "Scene image budget reached for this session (raise it in scene settings)" : "Not generated";
        return c.json({ ...out, error: msg }, out.reason === "budget" ? 429 : 409);
      }
      return c.json(out);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.post("/campaigns/:id/scene/upload", auth, async (c) => {
    const id = c.req.param("id");
    if (!dmOnly(id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    try {
      const body = await c.req.parseBody({ all: true });
      const raw = body["file"];
      const file = Array.isArray(raw) ? raw[0] : raw;
      if (!(file instanceof File)) return c.json({ error: "file required (multipart field: file)" }, 400);
      const scene = await scenes.upload(id, {
        data: Buffer.from(await file.arrayBuffer()),
        mime: file.type,
        title: typeof body["title"] === "string" ? (body["title"] as string) : null,
        sessionId: sessionFor(id, typeof body["sessionId"] === "string" ? (body["sessionId"] as string) : null),
      });
      return c.json({ scene }, 201);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Upload failed" }, 400);
    }
  });

  app.put("/campaigns/:id/scene/settings", auth, async (c) => {
    const id = c.req.param("id");
    if (!dmOnly(id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json({ settings: scenes.updateSettings(id, b) });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.delete("/campaigns/:id/scene", auth, (c) => {
    const id = c.req.param("id");
    if (!dmOnly(id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    scenes.clear(id);
    return c.json({ ok: true });
  });

  return app;
}
