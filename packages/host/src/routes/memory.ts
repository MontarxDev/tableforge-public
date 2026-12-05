import { Hono } from "hono";
import { requireAuth } from "./auth.js";
import { addMemory, retrieveMemories, listMemories } from "../memory/store.js";

export function createMemoryRoutes(sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.post("/campaigns/:id/memory", auth, async (c) => {
    const body = await c.req.json<{ kind: any; title: string; text: string }>();
    const item = addMemory({
      campaignId: c.req.param("id"),
      kind: body.kind,
      title: body.title,
      text: body.text,
    });
    return c.json(item, 201);
  });

  app.get("/campaigns/:id/memory", auth, async (c) => {
    const kind = c.req.query("kind") as any;
    return c.json({ items: listMemories(c.req.param("id"), kind) });
  });

  app.post("/campaigns/:id/memory/retrieve", auth, async (c) => {
    const body = await c.req.json<{ query: string; topK?: number }>();
    const hits = retrieveMemories(c.req.param("id"), body.query, body.topK ?? 3);
    return c.json({ items: hits });
  });

  return app;
}
