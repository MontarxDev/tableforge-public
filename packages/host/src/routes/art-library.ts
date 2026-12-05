/**
 * Shared art library API. DM browse/search/upload/replace/pin; players only fetch
 * image bytes for entries already revealed via scene/NPC/token (media cookie).
 */
import fs from "node:fs";
import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { isCampaignMember } from "./table.js";
import { isCampaignDm } from "../services/characters.js";
import type { ArtLibrary } from "../services/art-library.js";
import type { LookaheadService } from "../services/lookahead.js";
import type { SceneService } from "../services/scene-art.js";
import { mediaUserId } from "../auth/media-token.js";
import type { ArtLibraryKind } from "@tableforge/shared";

const KINDS = new Set(["location", "npc", "monster", "item", "map", "token", "handout", "other"]);

export function createArtLibraryRoutes(
  db: Db,
  sessionSecret: string,
  library: ArtLibrary,
  extras?: { lookahead?: LookaheadService; scenes?: SceneService },
) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  function anyDm(userId: string) {
    const row = db.$client.prepare("SELECT 1 AS ok FROM campaign_members WHERE user_id = ? AND role IN ('dm', 'owner') LIMIT 1").get(userId) as { ok: number } | undefined;
    return Boolean(row);
  }

  // Image bytes: campaign members only (same privacy as scene art). Library index is DM-only.
  app.get("/art-library/:file", (c) => {
    const userId = mediaUserId(c, sessionSecret);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    // Any logged-in campaign member can fetch by direct URL once they have it
    // (URL only appears on revealed NPC/scene/token). Still require a membership somewhere.
    const member = db.$client.prepare("SELECT 1 AS ok FROM campaign_members WHERE user_id = ? LIMIT 1").get(userId) as { ok: number } | undefined;
    if (!member) return c.json({ error: "Not allowed" }, 403);
    const f = library.resolveFile(c.req.param("file"));
    if (!f) return c.json({ error: "Not found" }, 404);
    return new Response(fs.readFileSync(f.path), {
      headers: { "content-type": f.mime, "cache-control": "private, max-age=86400", vary: "cookie" },
    });
  });

  app.get("/art-library", auth, (c) => {
    if (!anyDm(c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const kind = c.req.query("kind");
    const campaignId = c.req.query("campaignId") ?? null;
    const q = c.req.query("q")?.trim();
    if (kind && !KINDS.has(kind)) return c.json({ error: "bad kind" }, 400);
    if (q) {
      const hits = library.searchAll({
        kind: kind as ArtLibraryKind | undefined,
        name: q,
        campaignId,
        limit: 30,
      });
      return c.json({ entries: hits.map((h) => ({ ...h.entry, score: h.score })), query: q });
    }
    return c.json({ entries: library.list(kind as ArtLibraryKind | undefined, campaignId) });
  });

  app.get("/art-library/entry/:id", auth, (c) => {
    if (!anyDm(c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const e = library.get(c.req.param("id"));
    if (!e) return c.json({ error: "Not found" }, 404);
    return c.json({ entry: e });
  });

  app.post("/art-library/upload", auth, async (c) => {
    if (!anyDm(c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const form = await c.req.parseBody();
    const file = form.file;
    if (!file || typeof file === "string") return c.json({ error: "file required" }, 400);
    const kind = String(form.kind ?? "location");
    if (!KINDS.has(kind)) return c.json({ error: "bad kind" }, 400);
    const name = String(form.name ?? "").trim();
    if (!name) return c.json({ error: "name required" }, 400);
    const aliases = String(form.aliases ?? "")
      .split(/[,;]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const tags = String(form.tags ?? "")
      .split(/[,;]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const buf = Buffer.from(await (file as File).arrayBuffer());
    const entry = await library.addUpload({
      kind: kind as ArtLibraryKind,
      name,
      aliases,
      tags,
      brief: String(form.brief ?? ""),
      whenToUse: String(form.whenToUse ?? ""),
      links: {
        npcId: form.npcId ? String(form.npcId) : null,
        monsterSlug: form.monsterSlug ? String(form.monsterSlug) : null,
        locationId: form.locationId ? String(form.locationId) : null,
        campaignId: form.campaignId ? String(form.campaignId) : null,
      },
      buffer: buf,
      replaceId: form.replaceId ? String(form.replaceId) : undefined,
    });
    return c.json({ entry }, 201);
  });

  app.patch("/art-library/:id", auth, async (c) => {
    if (!anyDm(c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    const entry = library.updateMeta(c.req.param("id"), {
      name: b.name,
      aliases: b.aliases,
      tags: b.tags,
      brief: b.brief,
      whenToUse: b.whenToUse,
      kind: b.kind,
      links: b.links,
    });
    if (!entry) return c.json({ error: "Not found" }, 404);
    return c.json({ entry });
  });

  app.delete("/art-library/:id", auth, (c) => {
    if (!anyDm(c.get("userId"))) return c.json({ error: "DM only" }, 403);
    if (!library.remove(c.req.param("id"))) return c.json({ error: "Not found" }, 404);
    return c.json({ ok: true });
  });

  /** Pin library art onto the current scene / an NPC / mark look-ahead shown. */
  app.post("/campaigns/:id/art-library/pin", auth, async (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    const entry = library.get(String(b.libraryId ?? ""));
    if (!entry) return c.json({ error: "Library entry not found" }, 404);
    const target = String(b.target ?? "scene"); // scene | npc | lookahead
    if (target === "scene" && extras?.scenes) {
      const out = extras.scenes.setScene({
        campaignId: id,
        sessionId: b.sessionId ?? null,
        title: entry.name,
        description: entry.brief || entry.whenToUse,
        preferUrl: entry.url,
        briefHash: entry.briefHash,
        key: entry.id,
      });
      extras.lookahead?.markShown(id, { title: entry.name, libraryId: entry.id, briefHash: entry.briefHash });
      return c.json({ ok: true, target: "scene", scene: out.scene, entry });
    }
    if (target === "lookahead" && extras?.lookahead) {
      const place = extras.lookahead.markShown(id, { title: entry.name, libraryId: entry.id });
      return c.json({ ok: true, target: "lookahead", place, entry });
    }
    // npc pin: return entry for client / codex to attach
    return c.json({ ok: true, target, entry });
  });

  // Campaign-scoped catalog (DM): for UI + debugging privacy.
  app.get("/campaigns/:id/art-catalog", auth, (c) => {
    const id = c.req.param("id");
    const uid = c.get("userId");
    if (!isCampaignMember(db, id, uid)) return c.json({ error: "Not allowed" }, 403);
    const isDm = isCampaignDm(db, id, uid);
    if (!isDm) return c.json({ error: "DM only" }, 403);
    const revealed = new Set(extras?.lookahead?.revealedLibraryIds(id) ?? []);
    // Also include entries explicitly linked to this campaign that have been shown via pin
    // — for DM UI we show all; for prompt injection use revealed-only elsewhere.
    const all = c.req.query("all") === "1";
    const cat = library.catalogForDm({
      campaignId: id,
      revealedIds: revealed,
      allVisible: all,
      max: 60,
    });
    return c.json(cat);
  });

  return app;
}
