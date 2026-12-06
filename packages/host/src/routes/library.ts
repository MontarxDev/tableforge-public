import fs from "node:fs";
import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { isCampaignMember } from "./table.js";
import { isCampaignDm, characterSetPortrait, getCharacter } from "../services/characters.js";
import { mediaUserId } from "../auth/media-token.js";
import { createLibraryStore, displayNameOf, LibraryError, type LibraryAsset } from "../services/library.js";
import type { SceneService } from "../services/scene-art.js";
import type { CodexService } from "../services/codex.js";
import { PLAYER_MEDIA, playerAssignError } from "@tableforge/shared";

const RASTER = /^image\/(png|jpe?g|webp|gif)$/;

function filesFrom(body: Record<string, unknown>): File[] {
  const raw = body["files"] ?? body["file"];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.filter((f): f is File => f instanceof File);
}

function textField(body: Record<string, unknown>, key: string): string | null {
  const raw = body[key];
  const one = Array.isArray(raw) ? raw[0] : raw;
  return typeof one === "string" ? one : null;
}

/**
 * Campaign media library. Files live under the host upload folder (app data), never in the cloud.
 * The DM adds pictures, sounds, video, and PDFs. A player may add and assign their own portrait.
 */
export function createLibraryRoutes(
  db: Db,
  sessionSecret: string,
  uploadRoot: string,
  deps: { scenes: SceneService; codex: CodexService },
) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const library = createLibraryStore(db, uploadRoot);
  const fail = (c: any, e: any) => c.json({ error: e?.message ?? "Upload failed" }, e instanceof LibraryError ? e.status : 400);

  const gate = (campaignId: string, userId: string) => {
    if (!isCampaignMember(db, campaignId, userId)) return { error: "Not a member of this campaign", status: 403 as const };
    return { isDm: isCampaignDm(db, campaignId, userId) };
  };

  const canEdit = (asset: LibraryAsset, userId: string, isDm: boolean) =>
    isDm || (asset.ownerUserId === userId && asset.kind === "image" && asset.use === "portrait");

  app.get("/library-file/:campaignId/:assetId", (c) => {
    const userId = mediaUserId(c, sessionSecret);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const campaignId = c.req.param("campaignId");
    if (!isCampaignMember(db, campaignId, userId)) return c.json({ error: "Not allowed" }, 403);
    const file = library.readFile(campaignId, c.req.param("assetId"));
    if (!file) return c.json({ error: "Not found" }, 404);
    const safe = file.name.replace(/[^\w.\- ]+/g, "") || "file";
    return new Response(fs.readFileSync(file.path), {
      headers: {
        "content-type": file.mime,
        "content-disposition": `inline; filename="${safe}"`,
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
        vary: "cookie",
      },
    });
  });

  app.get("/campaigns/:id/library/moods", auth, (c) => {
    const id = c.req.param("id");
    const g = gate(id, c.get("userId"));
    if ("error" in g) return c.json({ error: g.error }, g.status);
    return c.json({ moods: library.moods(id) });
  });

  app.get("/campaigns/:id/library", auth, (c) => {
    const id = c.req.param("id");
    const g = gate(id, c.get("userId"));
    if ("error" in g) return c.json({ error: g.error }, g.status);
    return c.json({ assets: library.list(id, c.req.query("q")), isDm: g.isDm });
  });

  app.post("/campaigns/:id/library", auth, async (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    const g = gate(id, userId);
    if ("error" in g) return c.json({ error: g.error }, g.status);
    const body = await c.req.parseBody({ all: true });
    const files = filesFrom(body as any);
    if (!files.length) return c.json({ error: "Choose a picture, sound, or other file to add.", assets: [], rejected: [] }, 400);
    if (files.length > 40) return c.json({ error: `Drop up to 40 files at a time. This batch had ${files.length}.`, assets: [], rejected: [] }, 400);
    const requested = textField(body as any, "use");
    const who = g.isDm ? "dm" : "player";
    const assets = [];
    const rejected: { name: string; error: string }[] = [];
    for (const file of files) {
      const name = displayNameOf(file.name);
      try {
        const bytes = Buffer.from(await file.arrayBuffer());
        assets.push(library.add({ campaignId: id, userId, who, filename: name, bytes, requestedUse: requested }));
      } catch (e: any) {
        rejected.push({ name, error: e?.message ?? "That file could not be added." });
      }
    }
    const status = assets.length ? 200 : 400;
    return c.json({ assets, rejected, error: assets.length ? undefined : rejected[0]?.error }, status);
  });

  app.patch("/campaigns/:id/library/:assetId", auth, async (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    const g = gate(id, userId);
    if ("error" in g) return c.json({ error: g.error }, g.status);
    const asset = library.get(id, c.req.param("assetId"));
    if (!asset) return c.json({ error: "That file is no longer in the library." }, 404);
    if (!canEdit(asset, userId, g.isDm)) return c.json({ error: PLAYER_MEDIA }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      const next = library.update(id, asset.id, { name: body.name, tags: body.tags, use: body.use }, g.isDm ? "dm" : "player");
      return c.json({ asset: next });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.put("/campaigns/:id/library/:assetId", auth, async (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    const g = gate(id, userId);
    if ("error" in g) return c.json({ error: g.error }, g.status);
    const asset = library.get(id, c.req.param("assetId"));
    if (!asset) return c.json({ error: "That file is no longer in the library." }, 404);
    if (!canEdit(asset, userId, g.isDm)) return c.json({ error: PLAYER_MEDIA }, 403);
    try {
      const body = await c.req.parseBody({ all: true });
      const file = filesFrom(body as any)[0];
      if (!file) return c.json({ error: "Choose the file that should replace this one." }, 400);
      const next = library.replace(id, asset.id, file.name, Buffer.from(await file.arrayBuffer()), g.isDm ? "dm" : "player");
      return c.json({ asset: next });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.delete("/campaigns/:id/library/:assetId", auth, (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    const g = gate(id, userId);
    if ("error" in g) return c.json({ error: g.error }, g.status);
    const asset = library.get(id, c.req.param("assetId"));
    if (!asset) return c.json({ error: "That file is no longer in the library." }, 404);
    if (!canEdit(asset, userId, g.isDm)) return c.json({ error: PLAYER_MEDIA }, 403);
    try {
      library.remove(id, asset.id);
      return c.json({ ok: true });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/campaigns/:id/library/:assetId/assign", auth, async (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    const g = gate(id, userId);
    if ("error" in g) return c.json({ error: g.error }, g.status);
    const body = await c.req.json<any>().catch(() => ({}));
    const who = g.isDm ? "dm" : "player";
    try {
      const asset = library.get(id, c.req.param("assetId"));
      if (!asset) return c.json({ error: "That file is no longer in the library." }, 404);
      if (!g.isDm && !canEdit(asset, userId, false)) return c.json({ error: PLAYER_MEDIA }, 403);
      const targetType = String(body.targetType ?? "");
      const targetId = String(body.targetId ?? "");
      const role = body.role == null ? asset.use : String(body.role);
      if (!g.isDm) {
        const denied = playerAssignError(targetType, role);
        if (denied) return c.json({ error: denied }, 403);
      }
      if (targetType === "character") {
        const ch = getCharacter(db, targetId);
        if (!ch || ch.campaignId !== id) return c.json({ error: "That character isn't at this table." }, 404);
        if (!g.isDm && ch.ownerUserId !== userId) return c.json({ error: "You can set the portrait on your own character." }, 403);
      }
      if (targetType === "npc" || targetType === "scene") {
        const bytes = library.bytes(id, asset.id);
        if (!bytes) return c.json({ error: "That file is missing from the library." }, 404);
        if (targetType === "npc") {
          if (!RASTER.test(asset.mime)) return c.json({ error: "NPC portraits need a JPEG, PNG, WebP, or GIF." }, 400);
          await deps.codex.uploadPortrait(id, targetId, bytes, asset.mime);
        } else if (RASTER.test(asset.mime)) {
          await deps.scenes.upload(id, { data: bytes, mime: asset.mime, title: asset.name.replace(/\.[a-z0-9]+$/i, "") });
        }
      }
      const out = library.assign(id, asset.id, { targetType, targetId, role }, who);
      const sheet = targetType === "character" && (role === "portrait" || out.assignment.role === "portrait") ? characterSetPortrait(db, targetId, out.asset.url) : undefined;
      return c.json({ ...out, sheet });
    } catch (e: any) {
      if (String(e?.message) === "Not found") return c.json({ error: "That NPC isn't in the journal yet. Add them first, then assign the picture." }, 400);
      return fail(c, e);
    }
  });

  return app;
}
