import { Hono } from "hono";
import { requireAuth } from "./auth.js";
import * as copilot from "../services/copilot.js";

export function createCopilotRoutes(sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.get("/campaigns/:id/scenes", auth, (c) => c.json({ scenes: copilot.listScenes(c.req.param("id")) }));
  app.put("/campaigns/:id/scenes", auth, async (c) => {
    const body = await c.req.json<{ scenes: any[] }>();
    return c.json({ scenes: copilot.setScenes(c.req.param("id"), body.scenes ?? []) });
  });

  app.get("/campaigns/:id/secrets", auth, (c) => c.json({ secrets: copilot.getSecrets(c.req.param("id")) }));
  app.put("/campaigns/:id/secrets", auth, async (c) => {
    const body = await c.req.json<{ secrets: string }>();
    return c.json({ secrets: copilot.setSecrets(c.req.param("id"), body.secrets ?? "") });
  });

  app.post("/campaigns/:id/roll-overrides", auth, async (c) => {
    const body = await c.req.json<{ expr: string; forcedTotal: number; reason: string }>();
    return c.json(copilot.addRollOverride(c.req.param("id"), body), 201);
  });

  app.post("/sessions/:id/veto-last", auth, async (c) => {
    const body = await c.req.json<{ previousText: string; replacement: string }>();
    return c.json(copilot.vetoLastBeat(c.req.param("id"), body.previousText, body.replacement), 201);
  });

  return app;
}
