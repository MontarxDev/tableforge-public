import fs from "node:fs";
import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { sessions } from "../db/schema.js";
import { requireAuth } from "./auth.js";
import { isCampaignMember } from "./table.js";
import { isCampaignDm } from "../services/characters.js";
import { closeSession, createSession, getSession } from "../services/sessions.js";
import { publish } from "../services/realtime.js";
import type { CodexService } from "../services/codex.js";
import { mediaUserId } from "../auth/media-token.js";

/**
 * Journal / codex, NPC records and session recaps.
 * Members read (players get the redacted view); the DM writes; players keep private notes.
 * NPC art is served to campaign members only (media cookie or bearer token).
 */
export function createCodexRoutes(db: Db, sessionSecret: string, codex: CodexService) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const sessionFor = (campaignId: string, sessionId?: string | null) =>
    sessionId && getSession(db, sessionId)?.campaignId === campaignId ? sessionId : null;
  const activeSession = (campaignId: string) =>
    db.select().from(sessions).where(and(eq(sessions.campaignId, campaignId), eq(sessions.status, "active"))).all();

  app.get("/npc-art/:campaignId/:file", (c) => {
    const cid = c.req.param("campaignId");
    const userId = mediaUserId(c, sessionSecret);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    if (!isCampaignMember(db, cid, userId)) return c.json({ error: "Not allowed" }, 403);
    const f = codex.readArt(cid, c.req.param("file"));
    if (!f) return c.json({ error: "Not found" }, 404);
    return new Response(fs.readFileSync(f.path), { headers: { "content-type": f.mime, "cache-control": "private, max-age=86400", vary: "cookie" } });
  });

  app.get("/campaigns/:id/codex", auth, (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    if (!isCampaignMember(db, id, userId)) return c.json({ error: "Not allowed" }, 403);
    const isDm = isCampaignDm(db, id, userId);
    return c.json({ ...codex.list(id, { userId, isDm }), isDm });
  });

  app.post("/campaigns/:id/codex", auth, async (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      const out = codex.create(id, sessionFor(id, b.sessionId), b);
      return c.json(out, 201);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Could not add entry" }, 400);
    }
  });

  app.patch("/campaigns/:id/codex/:entryId", auth, async (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      const e = codex.update(id, c.req.param("entryId"), b);
      return e ? c.json(e) : c.json({ error: "Not found" }, 404);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Update failed" }, 409);
    }
  });

  /** DM: merge a duplicate/placeholder NPC into another ("Scarred Man" → his real record). */
  app.post("/campaigns/:id/codex/:entryId/merge", auth, async (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    if (!b.intoId) return c.json({ error: "intoId required" }, 400);
    const e = codex.mergeNpc(id, c.req.param("entryId"), String(b.intoId), sessionFor(id, b.sessionId));
    return e ? c.json(e) : c.json({ error: "Both entries must be NPCs in this campaign" }, 400);
  });

  app.delete("/campaigns/:id/codex/:entryId", auth, (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    return codex.remove(id, c.req.param("entryId")) ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404);
  });

  /** DM custom art for an NPC (or any entry). Overrides generated/preset art. */
  app.post("/campaigns/:id/codex/:entryId/art", auth, async (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    try {
      const body = await c.req.parseBody({ all: true });
      const raw = body["file"] ?? body["art"];
      const file = Array.isArray(raw) ? raw[0] : raw;
      if (!(file instanceof File)) return c.json({ error: "file required" }, 400);
      const e = await codex.uploadPortrait(id, c.req.param("entryId"), Buffer.from(await file.arrayBuffer()), file.type);
      return c.json(e, 201);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Upload failed" }, 400);
    }
  });

  app.post("/campaigns/:id/codex/:entryId/art/regenerate", auth, async (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      const out = codex.regeneratePortrait(id, c.req.param("entryId"), sessionFor(id, b.sessionId));
      if (!out.ok) return c.json({ error: out.reason === "offline" ? "No image API configured (offline portraits only)" : "NPC portrait budget for this session is used up", reason: out.reason }, out.reason === "offline" ? 409 : 429);
      return c.json({ ok: true, pending: true }, 202);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.put("/campaigns/:id/codex-settings", auth, async (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    return c.json(codex.updateSettings(id, b));
  });

  /* ---- player personal notes ---- */
  app.post("/campaigns/:id/journal-notes", auth, async (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    if (!isCampaignMember(db, id, userId)) return c.json({ error: "Not allowed" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json(codex.addNote(id, userId, b.entryId ?? null, String(b.text ?? "")), 201);
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });
  app.patch("/journal-notes/:noteId", auth, async (c) => {
    const b = await c.req.json<any>().catch(() => ({}));
    const out = codex.updateNote(c.get("userId"), c.req.param("noteId"), String(b.text ?? ""));
    return out ? c.json(out) : c.json({ error: "Not found" }, 404);
  });
  app.delete("/journal-notes/:noteId", auth, (c) =>
    codex.deleteNote(c.get("userId"), c.req.param("noteId")) ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404),
  );

  /* ---- session recap ---- */
  app.get("/sessions/:id/recap", auth, (c) => {
    const s = getSession(db, c.req.param("id"));
    if (!s) return c.json({ error: "Not found" }, 404);
    const userId = c.get("userId");
    if (!isCampaignMember(db, s.campaignId, userId)) return c.json({ error: "Not allowed" }, 403);
    return c.json({ recap: codex.recapFor(s.id, { isDm: isCampaignDm(db, s.campaignId, userId) }), generating: codex.recapGenerating(s.id) });
  });

  /** DM: edit the recap (title, beats) before playing it. */
  app.put("/sessions/:id/recap", auth, async (c) => {
    const s = getSession(db, c.req.param("id"));
    if (!s) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, s.campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    const recap = codex.editRecap(s.id, b);
    return recap ? c.json({ recap }) : c.json({ error: "No recap yet" }, 404);
  });

  /** DM: publish the recap and play it on the table screens. */
  app.post("/sessions/:id/recap/play", auth, async (c) => {
    const s = getSession(db, c.req.param("id"));
    if (!s) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, s.campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const recap = codex.playRecap(s.id);
    return recap ? c.json({ recap }) : c.json({ error: "No recap yet" }, 404);
  });

  /** DM: (re)generate the recap now. Waits for it (LLM or template) and broadcasts it. */
  app.post("/sessions/:id/recap", auth, async (c) => {
    const s = getSession(db, c.req.param("id"));
    if (!s) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, s.campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    const recap = await codex.generateRecap(s.campaignId, s.id, { force: b.force !== false });
    return c.json({ recap }, 201);
  });

  /** DM: wrap the current session and start the next one; its recap is prepared in the background. */
  app.post("/campaigns/:id/sessions/next", auth, async (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    for (const s of activeSession(id)) closeSession(db, s.id, typeof b.summary === "string" ? b.summary : undefined);
    const next = createSession(db, id);
    publish(id, { type: "session", sessionId: next.id });
    void codex.generateRecap(id, next.id).catch(() => {});
    return c.json({ ...next, isDm: true }, 201);
  });

  return app;
}
