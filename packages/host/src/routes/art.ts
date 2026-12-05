import fs from "node:fs";
import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { readArtFile, monsterArtFor, portraitForSheet, defaultArtRoot } from "../services/art.js";
import { MAX_UPLOAD_BYTES, recordUploadOwner, saveUploadFile } from "../services/uploads.js";
import { isCampaignDm } from "../services/characters.js";
import { getCombat } from "../services/combat.js";
import { campaignForSession } from "../services/realtime.js";
import * as combat from "../services/combat.js";
import * as characterService from "../services/characters.js";

export function createArtRoutes(
  db: Db,
  sessionSecret: string,
  artRoot: string,
  uploadRoot: string,
) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const root = artRoot || defaultArtRoot();

  /** Static packaged art: /api/art/portraits/..., /api/art/monsters/..., textures, themes */
  app.get("/art/:kind/:file", async (c) => {
    const rel = `${c.req.param("kind")}/${c.req.param("file")}`;
    const file = readArtFile(root, rel);
    if (!file) return c.json({ error: "Not found" }, 404);
    const buf = fs.readFileSync(file.path);
    return new Response(buf, {
      headers: {
        "content-type": file.mime,
        "cache-control": "public, max-age=604800, immutable",
      },
    });
  });

  /** Resolve portrait URL for a character (upload wins, else race×class default). */
  app.get("/characters/:id/portrait-url", auth, async (c) => {
    const ch = characterService.getCharacter(db, c.req.param("id"));
    if (!ch) return c.json({ error: "Not found" }, 404);
    const url = portraitForSheet(ch.sheet, root);
    return c.json({ portraitUrl: url, uploaded: Boolean(ch.sheet.portraitUrl) });
  });

  /** Resolve monster/enemy art for a slug or name. */
  app.get("/art-resolve/monster", auth, async (c) => {
    const slug = c.req.query("slug") ?? "";
    const type = c.req.query("type") ?? "";
    const name = c.req.query("name") ?? "";
    const url = monsterArtFor({ monsterSlug: slug, creatureType: type, name }, root);
    return c.json({ artUrl: url });
  });

  /**
   * DM custom artwork upload for enemies / NPCs / handouts.
   * Returns a URL under /api/uploads that can be set on a combatant as artUrl.
   */
  app.post("/art/upload", auth, async (c) => {
    try {
      const body = await c.req.parseBody({ all: true });
      const raw = body["file"] ?? body["art"];
      const file = Array.isArray(raw) ? raw[0] : raw;
      if (!(file instanceof File)) {
        return c.json({ error: "file required (multipart field: file)" }, 400);
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        return c.json({ error: "Image too large (max 4 MB)" }, 400);
      }
      const kind = String(body["kind"] ?? "encounter").replace(/[^a-z0-9_-]/gi, "").slice(0, 24) || "encounter";
      const mime = file.type || "application/octet-stream";
      const bytes = Buffer.from(await file.arrayBuffer());
      const cid = typeof body["campaignId"] === "string" ? body["campaignId"] : "";
      if (!cid || !isCampaignDm(db, cid, c.get("userId"))) return c.json({ error: "DM only" }, 403);
      const saved = saveUploadFile(uploadRoot, kind, bytes, mime, MAX_UPLOAD_BYTES);
      recordUploadOwner(db as any, saved.filename, { campaignId: cid, userId: c.get("userId") });
      return c.json({ url: saved.url, filename: saved.filename, kind });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  /** Attach custom art to a combatant (overrides default monster art). */
  app.post("/combat/:id/combatants/:combatantId/art", auth, async (c) => {
    try {
      const combatantId = c.req.param("combatantId");
      const st = getCombat(c.req.param("id"));
      const campaignId = st ? campaignForSession(db, st.sessionId) : null;
      if (!campaignId || !isCampaignDm(db, campaignId, c.get("userId"))) return c.json({ error: "DM only" }, 403);
      const body = await c.req.parseBody({ all: true });
      const raw = body["file"] ?? body["art"];
      const file = Array.isArray(raw) ? raw[0] : raw;
      let artUrl: string | null = null;
      if (file instanceof File) {
        if (file.size > MAX_UPLOAD_BYTES) return c.json({ error: "Image too large (max 4 MB)" }, 400);
        const bytes = Buffer.from(await file.arrayBuffer());
        const saved = saveUploadFile(uploadRoot, `foe-${combatantId}`, bytes, file.type || "application/octet-stream");
        recordUploadOwner(db as any, saved.filename, { campaignId, userId: c.get("userId") });
        artUrl = saved.url;
      } else {
        const jsonUrl = typeof body["artUrl"] === "string" ? body["artUrl"] : null;
        artUrl = jsonUrl;
      }
      const state = combat.combatSetArt(c.req.param("id"), combatantId, artUrl);
      // enrich with resolved display URL
      const enriched = {
        ...state,
        combatants: state.combatants.map((ct) => ({
          ...ct,
          displayArtUrl: monsterArtFor(
            { artUrl: ct.artUrl, monsterSlug: ct.monsterSlug, creatureType: ct.creatureType, name: ct.name },
            root,
          ),
        })),
      };
      return c.json(enriched);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  return app;
}
