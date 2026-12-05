import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { isCampaignDm } from "../services/characters.js";
import { getCampaign } from "../services/campaigns.js";
import { createBackup, listBackups, pendingRestore, restoreCampaignFromBackup, type BackupConfig } from "../services/backups.js";
import { BundleError, decodeBundle, encodeBundle, exportCampaignBundle, importCampaignBundle, remapBundle } from "../services/campaign-bundle.js";

/** DM backups panel: list/take backups, restore one campaign, export/import campaign files. */
export function createBackupRoutes(db: Db, sessionSecret: string, cfg: BackupConfig, intervalHours: number) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const dmOnly = (c: any) => {
    const id = c.req.param("id");
    if (!getCampaign(db, id)) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    return null;
  };
  const fail = (c: any, e: any) => c.json({ error: e?.message ?? String(e) }, e instanceof BundleError ? e.status : 400);

  app.get("/campaigns/:id/backups", auth, (c) => {
    const no = dmOnly(c);
    if (no) return no;
    const id = c.req.param("id");
    const all = listBackups(cfg);
    return c.json({
      backups: all.filter((m) => m.campaigns.some((x) => x.id === id)).map(({ campaigns, ...m }) => ({ ...m, campaignCount: campaigns.length })),
      schedule: { intervalHours, keep: cfg.keep, keepPreUpgrade: cfg.keepPreUpgrade, folder: cfg.root, last: all[0]?.createdAt ?? null },
      pendingFullRestore: pendingRestore(cfg),
    });
  });

  app.post("/campaigns/:id/backups", auth, async (c) => {
    const no = dmOnly(c);
    if (no) return no;
    try {
      const { campaigns, ...m } = await createBackup(db.$client, cfg, "manual");
      return c.json({ backup: { ...m, campaignCount: campaigns.length } });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/campaigns/:id/backups/:bid/restore", auth, async (c) => {
    const no = dmOnly(c);
    if (no) return no;
    try {
      const out = await restoreCampaignFromBackup(db, cfg, c.req.param("bid"), c.req.param("id"), c.get("userId"));
      return c.json(out);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get("/campaigns/:id/bundle", auth, (c) => {
    const no = dmOnly(c);
    if (no) return no;
    const b = exportCampaignBundle(db.$client, cfg.uploadRoot, c.req.param("id"));
    const slug = b.campaign.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "campaign";
    const day = new Date().toISOString().slice(0, 10);
    return new Response(encodeBundle(b), {
      headers: {
        "content-type": "application/gzip",
        "content-disposition": `attachment; filename="${slug}-${day}.tfcampaign"`,
        "cache-control": "no-store",
      },
    });
  });

  /** Upload a .tfcampaign file (raw body). ?replace=1 overwrites the same campaign (its DM only); ?copy=1 imports it under new ids. */
  app.post("/campaign-import", auth, async (c) => {
    const userId = c.get("userId");
    try {
      const buf = Buffer.from(await c.req.arrayBuffer());
      if (!buf.length) throw new BundleError("Choose a .tfcampaign file");
      if (buf.length > 512 * 1024 * 1024) throw new BundleError("File too large", 413);
      const copy = c.req.query("copy") === "1";
      let bundle = decodeBundle(buf);
      if (copy) bundle = remapBundle(bundle);
      const replace = c.req.query("replace") === "1";
      if (replace && getCampaign(db, bundle.campaign.id)) {
        if (!isCampaignDm(db, bundle.campaign.id, userId)) throw new BundleError("Only this campaign's DM can replace it", 403);
        await createBackup(db.$client, cfg, "pre-import");
      }
      const out = importCampaignBundle(db.$client, cfg.uploadRoot, bundle, { userId, replace, copy, canReplace: (id) => isCampaignDm(db, id, userId) });
      return c.json(out);
    } catch (e) {
      return fail(c, e);
    }
  });

  return app;
}
