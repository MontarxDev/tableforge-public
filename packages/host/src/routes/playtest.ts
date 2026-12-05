import { Hono } from "hono";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { users } from "../db/schema.js";
import { requireAuth } from "./auth.js";
import { isCampaignDm } from "../services/characters.js";
import { isCampaignMember } from "./table.js";
import { campaignForSession } from "../services/realtime.js";
import * as P from "../services/playtest.js";
import { exportTranscript } from "../services/companion.js";

/** Debug / playtest capture routes. Consent per player; DM toggles; anyone at the table can mark moments and leave notes. */
export function createPlaytestRoutes(db: Db, sessionSecret: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const onStop = (st: P.PlaytestState) => {
    try {
      P.writeFileInCapture(st.sessionId, "transcript.md", exportTranscript(db, st.sessionId, "md"));
      P.writeFileInCapture(st.sessionId, "transcript.txt", exportTranscript(db, st.sessionId, "txt"));
    } catch {}
  };
  const ctx = (c: any) => {
    const sessionId = c.req.param("sid");
    const campaignId = campaignForSession(db, sessionId);
    const userId = c.get("userId") as string;
    if (!campaignId) return { err: c.json({ error: "Not found" }, 404) };
    const isDm = isCampaignDm(db, campaignId, userId);
    if (!isDm && !isCampaignMember(db, campaignId, userId)) return { err: c.json({ error: "Not allowed" }, 403) };
    const name = db.select().from(users).where(eq(users.id, userId)).get()?.displayName ?? "Player";
    return { sessionId, campaignId, userId, isDm, name };
  };
  const fail = (c: any, e: any) => c.json({ error: e?.message ?? "Failed" }, e instanceof P.PlaytestError ? e.status : 400);

  app.get("/sessions/:sid/playtest", auth, (c) => {
    const x = ctx(c);
    if ("err" in x) return x.err;
    return c.json(P.publicPlaytest(db, P.getPlaytest(db, x.sessionId), x.userId, x.isDm));
  });
  app.post("/sessions/:sid/playtest/consent", auth, async (c) => {
    const x = ctx(c);
    if ("err" in x) return x.err;
    const b = await c.req.json<any>().catch(() => ({}));
    return c.json(P.publicPlaytest(db, P.setPlaytestConsent(db, x.sessionId, x.userId, b?.agree !== false, { onStop }), x.userId, x.isDm));
  });
  app.post("/sessions/:sid/playtest/capture", auth, async (c) => {
    const x = ctx(c);
    if ("err" in x) return x.err;
    if (!x.isDm) return c.json({ error: "DM only" }, 403);
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json(P.publicPlaytest(db, P.setCapture(db, x.sessionId, !!b?.on, { onStop }), x.userId, true));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.post("/sessions/:sid/playtest/mark", auth, async (c) => {
    const x = ctx(c);
    if ("err" in x) return x.err;
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json(P.addMark(db, x.sessionId, x, b?.note ?? "", b?.clientAt), 201);
    } catch (e) {
      return fail(c, e);
    }
  });
  app.post("/sessions/:sid/playtest/notes", auth, async (c) => {
    const x = ctx(c);
    if ("err" in x) return x.err;
    const b = await c.req.json<any>().catch(() => ({}));
    try {
      return c.json(P.addNotes(db, x.sessionId, x, b?.text ?? ""), 201);
    } catch (e) {
      return fail(c, e);
    }
  });
  /** Console logs / errors / perf from any device (phones included). Only kept while capture is on. */
  app.post("/sessions/:sid/playtest/client-log", auth, async (c) => {
    const x = ctx(c);
    if ("err" in x) return x.err;
    if (!P.isCapturing(x.sessionId)) return c.json({ ok: true, kept: 0 });
    const b = await c.req.json<any>().catch(() => ({}));
    const entries = Array.isArray(b?.entries) ? b.entries.slice(0, 300) : [];
    for (const e of entries)
      P.ptLog(x.sessionId, "client_log", { device: String(b?.device ?? "").slice(0, 200), user: x.name, userId: x.userId, isDm: x.isDm, level: String(e?.level ?? "log").slice(0, 10), msg: String(e?.msg ?? "").slice(0, 4000), stack: e?.stack ? String(e.stack).slice(0, 4000) : undefined, url: e?.url ? String(e.url).slice(0, 300) : undefined, clientAt: e?.at, perf: e?.perf });
    return c.json({ ok: true, kept: entries.length });
  });
  app.post("/sessions/:sid/playtest/sync", auth, async (c) => {
    const x = ctx(c);
    if ("err" in x) return x.err;
    if (!x.isDm) return c.json({ error: "DM only" }, 403);
    return c.json({ lastSync: await P.syncDir(db, P.getPlaytest(db, x.sessionId)) });
  });
  return app;
}
