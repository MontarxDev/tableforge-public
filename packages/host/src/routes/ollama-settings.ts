import { Hono } from "hono";
import type { Db } from "../db/client.js";
import { requireAuth } from "./auth.js";
import { isFlashMode, type OllamaSettingsStore } from "../services/ollama-settings.js";

/** Host-wide Ollama runtime settings (flash attention). Any DM may read; changing it is host-computer only (remote guard). */
export function createOllamaSettingsRoutes(db: Db, sessionSecret: string, store: OllamaSettingsStore) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const anyDm = (userId: string) =>
    Boolean(db.$client.prepare("SELECT 1 AS ok FROM campaigns c LEFT JOIN campaign_members m ON m.campaign_id = c.id AND m.user_id = ? AND m.role IN ('dm','owner') WHERE c.created_by = ? OR m.user_id IS NOT NULL LIMIT 1").get(userId, userId));
  let busy = false;

  app.get("/host/ollama-settings", auth, (c) => {
    if (!anyDm(c.get("userId"))) return c.json({ error: "DM only" }, 403);
    return c.json(store.view());
  });

  app.put("/host/ollama-settings", auth, async (c) => {
    if (!anyDm(c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    if (!isFlashMode(b.flashAttention)) return c.json({ error: "flashAttention must be auto, on or off" }, 400);
    if (busy) return c.json({ error: "Ollama is already restarting" }, 409);
    busy = true;
    try {
      return c.json(await store.apply(b.flashAttention));
    } finally {
      busy = false;
    }
  });
  return app;
}
