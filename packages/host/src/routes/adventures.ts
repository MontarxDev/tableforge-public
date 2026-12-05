import { Hono } from "hono";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import type { SceneService } from "../services/scene-art.js";
import { requireAuth } from "./auth.js";
import { sessions } from "../db/schema.js";
import { createSession } from "../services/sessions.js";
import { getCampaign } from "../services/campaigns.js";
import { isCampaignDm } from "../services/characters.js";
import { isCampaignMember } from "./table.js";
import { appendEvent } from "../services/event-log.js";
import { adventureById, adventureSummaries } from "../adventures/index.js";
import { AdventureError, adventureView, attachAdventure, enterScene, getAdventureState, setTravelSuggestion } from "../services/adventures.js";
import { sceneChangeHold } from "../services/scene-travel.js";

/** Starter adventures: the picker list, a campaign's adventure state, and the DM's "begin / go to scene". */
export function createAdventureRoutes(db: Db, registry: CatalogRegistry, sessionSecret: string, scenes: SceneService | null) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.get("/adventures", auth, (c) => c.json({ adventures: adventureSummaries() }));

  app.get("/campaigns/:id/adventure", auth, (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    if (!getCampaign(db, id)) return c.json({ error: "Not found" }, 404);
    if (!isCampaignMember(db, id, userId)) return c.json({ error: "Not allowed" }, 403);
    const asDm = isCampaignDm(db, id, userId) && c.req.query("public") !== "1";
    const view = adventureView(db, id, asDm);
    return c.json({ adventure: view && asDm ? { ...view, hold: sceneChangeHold(db, id) } : view });
  });

  app.post("/campaigns/:id/adventure", auth, async (c) => {
    const id = c.req.param("id");
    if (!getCampaign(db, id)) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    if (getAdventureState(db, id)?.beganAt && !body?.restart) return c.json({ error: "An adventure is already under way (send restart:true to replace it)" }, 409);
    if (adventureById(String(body?.adventureId ?? ""))?.scripted) return c.json({ error: "That one is the tutorial: start it from 'Try a tutorial'" }, 400);
    try {
      attachAdventure(db, id, String(body?.adventureId ?? ""));
      return c.json({ adventure: adventureView(db, id, true) });
    } catch (e: any) {
      return c.json({ error: e.message }, e instanceof AdventureError ? e.status : 400);
    }
  });

  /** Begin (first scene) or jump to a scene: builds the map, sets the scene and narrates the read-aloud. */
  app.post("/campaigns/:id/adventure/scene", auth, async (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    if (!getCampaign(db, id)) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, id, userId)) return c.json({ error: "DM only" }, 403);
    const st = getAdventureState(db, id);
    if (!st) return c.json({ error: "No starter adventure on this campaign" }, 404);
    if (st.adventure.scripted) return c.json({ error: "The tutorial runs its own scenes" }, 409);
    const body = await c.req.json<any>().catch(() => ({}));
    const sceneId = String(body?.sceneId || st.adventure.scenes[0].id);
    // Phase 2.2: a pending roll holds the scene (the DM can still force it).
    const hold = st.beganAt ? sceneChangeHold(db, id) : null;
    if (hold && !body?.force) return c.json({ error: hold.message, hold, canForce: true }, 409);
    const row = db.select().from(sessions).where(and(eq(sessions.campaignId, id), eq(sessions.status, "active"))).orderBy(desc(sessions.updatedAt)).get();
    const sessionId = row?.id ?? createSession(db, id).id;
    try {
      const out = enterScene({ db, registry, scenes, userId, sessionId }, id, sceneId);
      if (body?.narrate !== false) appendEvent(db, sessionId, "assistant_message", { text: out.scene.readAloud, adventureScene: out.scene.id });
      else appendEvent(db, sessionId, "scene_travel", { sceneId: out.scene.id, title: out.scene.title, auto: false, forced: Boolean(hold), text: `The party moves on: ${out.scene.title}.` });
      return c.json({ ...out, sessionId, adventure: adventureView(db, id, true) });
    } catch (e: any) {
      return c.json({ error: e.message }, e instanceof AdventureError ? e.status : 400);
    }
  });

  /** DM: dismiss the "Move to …?" travel chip. */
  app.post("/campaigns/:id/adventure/travel/dismiss", auth, (c) => {
    const id = c.req.param("id");
    if (!getCampaign(db, id)) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    setTravelSuggestion(db, id, null);
    return c.json({ ok: true });
  });

  return app;
}
