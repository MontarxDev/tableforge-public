import { Hono } from "hono";
import { TUTORIAL_OUTLINE, TUTORIAL_PREGENS, TUTORIAL_STEPS, TUTORIAL_TITLE, type TutorialSignal } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { requireAuth } from "./auth.js";
import { createCampaign, getCampaign } from "../services/campaigns.js";
import { createSession } from "../services/sessions.js";
import { getCharacter, isCampaignDm, listCharactersForCampaign } from "../services/characters.js";
import { createFromBuilder } from "../services/creation.js";
import { isCampaignMember } from "./table.js";
import type { TutorialDirector } from "../services/tutorial.js";

const TUTORIAL_CATALOG = "dnd.srd521.ccby.v1";
const UI_SIGNALS = new Set(["sheet_opened", "spellbook_opened", "bag_opened", "journal_opened", "handout_seen"]);

/** "Try a tutorial": one click makes a tutorial campaign; players pick a pregen; the director runs it. */
export function createTutorialRoutes(db: Db, registry: CatalogRegistry, sessionSecret: string, director: TutorialDirector) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  const view = (campaignId: string, userId: string) => {
    const state = director.state(campaignId);
    const chars = listCharactersForCampaign(db, campaignId);
    const mine = chars.find((c) => c.ownerUserId === userId) ?? null;
    return {
      state,
      steps: TUTORIAL_STEPS,
      title: TUTORIAL_TITLE,
      isDm: isCampaignDm(db, campaignId, userId),
      myCharacterId: mine?.id ?? null,
      pregens: TUTORIAL_PREGENS.map((p) => ({ id: p.id, name: p.name, role: p.role, blurb: p.blurb, caster: p.caster, speciesSlug: p.build.speciesSlug, classSlug: p.build.classSlug, takenBy: chars.find((c) => c.name === p.name)?.id ?? null })),
    };
  };

  /** Tutorial blurb + pregens (no LLM needed: the tutorial is fully scripted without one). */
  app.get("/tutorial/info", auth, (c) =>
    c.json({ title: TUTORIAL_TITLE, minutes: 15, pregens: TUTORIAL_PREGENS.map(({ build: _b, ...p }) => p)}),
  );

  app.post("/tutorial/start", auth, async (c) => {
    const userId = c.get("userId");
    const body = await c.req.json<{ narrator?: string }>().catch(() => ({}) as any);
    const narrator = body?.narrator === "ai" ? "ai" : "scripted";
    const catalogId = registry.has(TUTORIAL_CATALOG) ? TUTORIAL_CATALOG : null;
    if (!catalogId) return c.json({ error: "The SRD 5.2.1 catalog isn't installed" }, 500);
    const campaign = createCampaign(db, registry, {
      name: `Tutorial: ${TUTORIAL_TITLE}`,
      catalogId,
      dmMode: "ai_outline",
      themeId: "gilded-tome",
      outlineMarkdown: TUTORIAL_OUTLINE,
      userId,
    });
    const session = createSession(db, campaign.id, "Dusk at the Mossford ferry landing. The lantern is dark.");
    director.init(campaign.id, narrator);
    return c.json({ campaign, sessionId: session.id, ...view(campaign.id, userId) }, 201);
  });

  app.get("/campaigns/:id/tutorial", auth, (c) => {
    const id = c.req.param("id");
    if (!isCampaignMember(db, id, c.get("userId"))) return c.json({ error: "Not allowed" }, 403);
    if (!director.has(id)) return c.json({ active: false });
    return c.json(view(id, c.get("userId")));
  });

  app.post("/campaigns/:id/tutorial/pick", auth, async (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    if (!isCampaignMember(db, id, userId)) return c.json({ error: "Not allowed" }, 403);
    if (!director.has(id)) return c.json({ error: "Not a tutorial" }, 404);
    const body = await c.req.json<{ pregen?: string }>().catch(() => ({}) as any);
    const p = TUTORIAL_PREGENS.find((x) => x.id === body?.pregen);
    if (!p) return c.json({ error: "Pick one of the ready-made heroes" }, 400);
    const chars = listCharactersForCampaign(db, id);
    const mine = chars.find((ch) => ch.ownerUserId === userId);
    if (mine) return c.json({ character: getCharacter(db, mine.id), ...view(id, userId) });
    if (chars.some((ch) => ch.name === p.name)) return c.json({ error: `${p.name} is already taken: pick another hero` }, 409);
    let ch: any;
    try {
      ch = createFromBuilder(db, registry, id, userId, { name: p.name, ...p.build });
    } catch (e: any) {
      return c.json({ error: e?.errors?.[0] ?? e?.message ?? "Couldn't create the hero" }, 400);
    }
    const s = director.state(id);
    if (s?.step === "pick") await director.signal(id, { type: "begin", names: [p.name] });
    return c.json({ character: ch, ...view(id, userId) }, 201);
  });

  app.post("/campaigns/:id/tutorial/signal", auth, async (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    if (!isCampaignMember(db, id, userId)) return c.json({ error: "Not allowed" }, 403);
    if (!director.has(id)) return c.json({ error: "Not a tutorial" }, 404);
    const body = await c.req.json<{ what?: string; caster?: boolean }>().catch(() => ({}) as any);
    const what = String(body?.what ?? "");
    let sig: TutorialSignal;
    if (what === "skip") sig = { type: "skip" };
    else if (UI_SIGNALS.has(what)) {
      const mine = listCharactersForCampaign(db, id).find((ch) => ch.ownerUserId === userId);
      sig = { type: "ui", what: what as any, caster: typeof body?.caster === "boolean" ? body.caster : undefined, who: mine?.name };
    } else return c.json({ error: "Unknown signal" }, 400);
    await director.signal(id, sig);
    return c.json(view(id, userId));
  });

  app.post("/campaigns/:id/tutorial/narrator", auth, async (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<{ narrator?: string }>().catch(() => ({}) as any);
    director.setNarrator(id, body?.narrator === "ai" ? "ai" : "scripted");
    return c.json(view(id, c.get("userId")));
  });

  void getCampaign;
  return app;
}
