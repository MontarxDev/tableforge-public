import { Hono } from "hono";
import { requireAuth } from "./auth.js";
import { BookError } from "../rulebooks/extract.js";
import type { RulebookService } from "../rulebooks/service.js";

const MAX_UPLOAD = 400 * 1024 * 1024;

/**
 * Rulebooks page API. Only on the host computer (remote-guard refuses it through the tunnel),
 * and only for a signed-in user. Books never leave this machine.
 */
export function createRulebookRoutes(sessionSecret: string, service: RulebookService) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const fail = (c: any, e: any) => c.json({ error: e instanceof BookError ? e.message : "Something went wrong. Try again." }, e instanceof BookError ? 400 : 500);

  app.get("/rulebooks", auth, (c) => c.json(service.list()));

  app.post("/rulebooks/scan", auth, async (c) => {
    try {
      const r = await service.scan();
      return c.json({ ...r, ...service.list() });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/rulebooks/upload", auth, async (c) => {
    try {
      const body = await c.req.parseBody({ all: true });
      const raw = body.files ?? body.file;
      const files = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f);
      if (!files.length) return c.json({ error: "Pick at least one book file." }, 400);
      const ids: string[] = [];
      for (const f of files) {
        if (f.size > MAX_UPLOAD) return c.json({ error: `${f.name} is larger than 400 MB.` }, 400);
        ids.push(await service.upload(f.name, Buffer.from(await f.arrayBuffer())));
      }
      return c.json({ ids, ...service.list() });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.put("/rulebooks/folder", auth, async (c) => {
    try {
      const b = await c.req.json<any>().catch(() => ({}));
      await service.setBooksDir(String(b.path ?? ""));
      return c.json(service.list());
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/rulebooks/:id/reimport", auth, async (c) => {
    try {
      await service.reimport(c.req.param("id"));
      return c.json(service.list());
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/rulebooks/:id/restore", auth, async (c) => {
    try {
      await service.restore(c.req.param("id"));
      return c.json(service.list());
    } catch (e) {
      return fail(c, e);
    }
  });

  app.put("/rulebooks/:id", auth, async (c) => {
    try {
      const b = await c.req.json<any>().catch(() => ({}));
      await service.setEdition(c.req.param("id"), String(b.edition) as any);
      return c.json(service.list());
    } catch (e) {
      return fail(c, e);
    }
  });

  app.delete("/rulebooks/:id", auth, (c) => {
    try {
      service.remove(c.req.param("id"));
      return c.json(service.list());
    } catch (e) {
      return fail(c, e);
    }
  });

  return app;
}
