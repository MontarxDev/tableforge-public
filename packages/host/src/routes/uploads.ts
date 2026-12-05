import fs from "node:fs";
import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import * as characterService from "../services/characters.js";
import {
  ensureUploadDir,
  MAX_PORTRAIT_BYTES,
  readUploadFile,
  recordUploadOwner,
  savePortraitFile,
  uploadOwner,
} from "../services/uploads.js";
import { mediaUserId } from "../auth/media-token.js";
import { isCampaignMember } from "./table.js";
import { characterPortraitPrompt } from "../services/image-gen.js";
import type { ImageSettingsStore } from "../services/image-settings.js";

/** Do two users share any campaign (as DM or player)? */
function shareCampaign(db: Db, a: string, b: string): boolean {
  if (a === b) return true;
  const r = db.$client
    .prepare(
      `SELECT 1 FROM (SELECT id AS cid FROM campaigns WHERE created_by = ? UNION SELECT campaign_id AS cid FROM campaign_members WHERE user_id = ?) x
       WHERE x.cid IN (SELECT id FROM campaigns WHERE created_by = ? UNION SELECT campaign_id FROM campaign_members WHERE user_id = ?) LIMIT 1`,
    )
    .get(a, a, b, b);
  return Boolean(r);
}

/**
 * Who may load /api/uploads/<file>: a signed-in campaign member (media cookie or bearer).
 * Files are tied to a campaign when saved (portraits, foe art); a file without a campaign is
 * visible to people who share a campaign with its uploader. Older files with no record fall back
 * to their character's campaign (portraits are named after the character id), else any signed-in user.
 */
export function canViewUpload(db: Db, filename: string, userId: string): boolean {
  const o = uploadOwner(db as any, filename);
  if (o?.campaignId) return isCampaignMember(db, o.campaignId, userId);
  if (o?.userId) return shareCampaign(db, o.userId, userId);
  const m = filename.match(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-/i);
  if (m) {
    const ch = characterService.getCharacter(db, m[1]);
    if (ch?.campaignId) return isCampaignMember(db, ch.campaignId, userId);
  }
  return true;
}

function editErrorStatus(e: any): 400 | 403 | 404 {
  const m = String(e?.message ?? "");
  if (m === "Character not found") return 404;
  if (m === "Not allowed" || m === "DM only") return 403;
  return 400;
}

export function createUploadRoutes(
  db: Db,
  sessionSecret: string,
  uploadRoot: string,
  imageSettings?: ImageSettingsStore,
) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  ensureUploadDir(uploadRoot);

  app.get("/uploads/:filename", async (c) => {
    const userId = mediaUserId(c, sessionSecret);
    if (!userId) return c.json({ error: "Unauthorized" }, 401);
    const filename = c.req.param("filename");
    const file = readUploadFile(uploadRoot, filename);
    if (!file) return c.json({ error: "Not found" }, 404);
    if (!canViewUpload(db, filename, userId)) return c.json({ error: "Not allowed" }, 403);
    const buf = fs.readFileSync(file.path);
    return new Response(buf, {
      headers: {
        "content-type": file.mime,
        "cache-control": "private, max-age=86400",
        vary: "cookie",
      },
    });
  });

  app.post("/characters/:id/portrait", auth, async (c) => {
    const userId = c.get("userId");
    const characterId = c.req.param("id");
    try {
      characterService.assertCanEditCharacter(db, characterId, userId);
      const body = await c.req.parseBody({ all: true });
      const raw = body["file"] ?? body["portrait"];
      const file = Array.isArray(raw) ? raw[0] : raw;
      if (!(file instanceof File)) {
        return c.json({ error: "file required (multipart field: file)" }, 400);
      }
      if (file.size > MAX_PORTRAIT_BYTES) {
        return c.json({ error: "Image too large (max 2 MB)" }, 400);
      }
      const mime = file.type || "application/octet-stream";
      const bytes = Buffer.from(await file.arrayBuffer());
      const saved = savePortraitFile(uploadRoot, characterId, bytes, mime);
      recordUploadOwner(db as any, saved.filename, { campaignId: characterService.getCharacter(db, characterId)?.campaignId ?? null, userId });
      const sheet = characterService.characterSetPortrait(db, characterId, saved.url);
      return c.json({ sheet, portraitUrl: saved.url });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, editErrorStatus(e));
    }
  });

  app.delete("/characters/:id/portrait", auth, async (c) => {
    const userId = c.get("userId");
    const characterId = c.req.param("id");
    try {
      characterService.assertCanEditCharacter(db, characterId, userId);
      const sheet = characterService.characterSetPortrait(db, characterId, null);
      return c.json({ sheet, portraitUrl: null });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, editErrorStatus(e));
    }
  });

  /**
   * Optional cloud portrait for a character the caller may edit (owner or DM).
   * Players may not generate art for anyone else's character. Failures are soft:
   * the existing portrait (or default art) stays put.
   */
  app.post("/characters/:id/portrait/generate", auth, async (c) => {
    const userId = c.get("userId");
    const characterId = c.req.param("id");
    try {
      const { character } = characterService.assertCanEditCharacter(db, characterId, userId);
      if (!imageSettings) return c.json({ error: "Image generation is not configured", reason: "disabled" }, 409);
      const gate = imageSettings.canGenerate();
      if (!gate.ok) {
        const error =
          gate.reason === "disabled"
            ? "Image generation is turned off. You can upload a picture instead."
            : gate.reason === "no_key"
              ? "This image provider needs an API key. You can upload a picture instead."
              : "This month's image budget is used up. You can upload a picture instead.";
        return c.json({ error, reason: gate.reason }, 409);
      }
      const client = imageSettings.client();
      if (!client) return c.json({ error: "Image generation is unavailable. You can upload a picture instead.", reason: "disabled" }, 409);
      const body = await c.req.json<any>().catch(() => ({}));
      const prompt =
        typeof body.prompt === "string" && body.prompt.trim()
          ? body.prompt.trim().slice(0, 1200)
          : characterPortraitPrompt({
              name: character.name,
              speciesSlug: (character.sheet as any)?.speciesSlug,
              raceSlug: (character.sheet as any)?.raceSlug,
              classSlug: (character.sheet as any)?.classSlug,
              appearance: (character.sheet as any)?.appearance,
            });
      let raw: Buffer;
      try {
        raw = await client.generate(prompt, { aspectRatio: "3:4", resolution: "1k" });
      } catch (e: any) {
        return c.json(
          {
            error: "Image generation is unavailable right now. You can upload a picture instead.",
            detail: String(e?.message ?? e).slice(0, 200),
          },
          502,
        );
      }
      const mime = "image/png";
      const saved = savePortraitFile(uploadRoot, characterId, raw, mime);
      recordUploadOwner(db as any, saved.filename, { campaignId: character.campaignId, userId });
      imageSettings.recordGeneration();
      const sheet = characterService.characterSetPortrait(db, characterId, saved.url);
      return c.json({ sheet, portraitUrl: saved.url });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, editErrorStatus(e));
    }
  });

  return app;
}
