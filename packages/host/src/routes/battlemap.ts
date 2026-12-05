import { Hono } from "hono";
import { applyTimerTick, scheduleRealtimeTimers } from "../services/map-timers.js";
import { randomUUID } from "node:crypto";
import {
  MAP_BIOMES, normalizeBackground,
  applyStage,
  captureStage,
  findStage,
  isSceneMood,
  isMapWeather,
  WEATHER_AMBIENCE,
  rollEncounter,
  spawnEncounter,
  isMapRoomTemplate,
  stampRoomTemplate,
  mulberry32,
  isMapTimerKind,
  startTimer,
  pauseTimer,
  upsertTimer,
  removeTimer,
  findTimer,
  removeStage,
  upsertStage,
  biomeForScene,
  TEMPLATE_SHAPES,
  TERRAIN_CHARS,
  spellArea,
  tokensInTemplate,
  viewForPlayer,
  scrubTokenConditions,
  withStatus,
  isVisibleNow,
  withVision,
  footprint,
  sizeSquares,
  type AreaTemplate,
  type BattleMap,
  type MapBiome,
  type TemplateShape,
  type TerrainChar,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { requireAuth } from "./auth.js";
import { activeCombat, isCampaignMember, recordCombat } from "./table.js";
import { isCampaignDm, listCharactersForCampaign } from "../services/characters.js";
import { getCampaign } from "../services/campaigns.js";
import { monsterArtFor } from "../services/art.js";
import { imageForViewer, mapImageUrl, renderMapImage, savePrivateMapImage, verifyMapImage, type MapImageDeps } from "../services/map-image.js";
import {
  activateMap,
  addTokens,
  createMap,
  deleteMap,
  duplicateMap,
  fogEdit,
  getActiveMap,
  getMap,
  listMaps,
  moveToken,
  MoveError,
  placeParty,
  saveMap,
  lightSource,
  withMonsterStats,
  type CreateMapInput,
} from "../services/battlemap.js";
import { setAmbienceOverlay, setSceneMood } from "../services/audio-state.js";
import { fireEvent, parseTriggerBody, testEvent, undoLog } from "../services/map-triggers.js";
import type { TriggerEvent } from "@tableforge/shared";
import { checkAllTriggers, revealFromParty, setTerrain, getEntity, findEntities, findSecrets, revealSecrets, sensesFromMonster, LIGHT_PRESETS, LIGHTING_LABEL, MAP_LIGHTINGS, type EntityType } from "@tableforge/shared";

/** Catalog entity by slug (or by name as a fallback); null when unknown. */
export function entityBySlug(registry: CatalogRegistry, catalogId: string | null | undefined, type: EntityType, slugOrName: string): any {
  if (!catalogId || !slugOrName) return null;
  try {
    const index = registry.get(catalogId).index;
    const q = slugOrName.trim().toLowerCase();
    const slug = q.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    // SRD 5.2.1 renamed many stock foes ("goblin" → "goblin-warrior"); try the obvious variants first.
    const variants = [slug, `${slug}-warrior`, slug.replace(/s$/, ""), `${slug.replace(/s$/, "")}-warrior`];
    for (const v of variants) {
      try {
        const e = getEntity(index, catalogId as any, type, v);
        if (e) return e;
      } catch {
        /* next */
      }
    }
    const hits = findEntities(index, type, slugOrName, 5) as any[];
    return hits.find((e) => String(e.name).toLowerCase() === q) ?? hits[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Battle maps (5-ft grid, tokens, fog, templates):
 *   GET    /campaigns/:id/battlemap                 active map, fog-filtered for players (exact HP DM-only)
 *   GET    /campaigns/:id/battlemaps                DM: list
 *   GET    /battlemaps/:mid                         DM: load any map (Build library)
 *   POST   /campaigns/:id/battlemaps                DM: create {mode: generate|blank|image, …}
 *   POST   /battlemaps/:mid/duplicate               DM: copy as a new inactive map
 *   POST   /battlemaps/:mid/pins                    DM: place a note pin
 *   PATCH  /battlemaps/:mid/pins/:pid               DM
 *   DELETE /battlemaps/:mid/pins/:pid               DM
 *   POST   /campaigns/:id/battlemaps/upload         DM: raw image body → {url} (then create mode:image)
 *   POST   /battlemaps/:mid/activate | /deactivate  DM
 *   DELETE /battlemaps/:mid                         DM
 *   PATCH  /battlemaps/:mid                         DM: name, image calibration, fog settings, light
 *   POST   /battlemaps/:mid/paint                   DM: {cells, terrain}
 *   POST   /battlemaps/:mid/fog                     DM: reveal / hide cells, rect, circle, room, all
 *   POST   /battlemaps/:mid/tokens                  DM: place a token (monster / NPC / object / PC)
 *   PATCH  /battlemaps/:mid/tokens/:tid             move (players: own token, on their turn, within speed) / DM edit
 *   DELETE /battlemaps/:mid/tokens/:tid             DM
 *   POST   /battlemaps/:mid/templates               anyone at the table: place an area template
 *                                                   (spellSlug "darkness" or DM effect:"darkness" → magical darkness)
 *   DELETE /battlemaps/:mid/templates[/:id]         creator or DM
 *   POST   /battlemaps/:mid/triggers                DM: create an if/then rule
 *   PATCH  /battlemaps/:mid/triggers/:tid           DM
 *   DELETE /battlemaps/:mid/triggers/:tid           DM
 *   POST   /battlemaps/:mid/triggers/test           DM: dry-run an event (no save)
 *   POST   /battlemaps/:mid/triggers/events         DM: fire an event and persist
 *   POST   /battlemaps/:mid/triggers/buttons        DM: press a labelled trigger button
 *   POST   /battlemaps/:mid/triggers/log/:lid/undo  DM: undo one firing
 */
export function createBattlemapRoutes(
  db: Db,
  registry: CatalogRegistry,
  sessionSecret: string,
  artRoot: string,
  uploadRoot: string,
  readScene?: MapImageDeps["readScene"],
) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);
  const imgDeps: MapImageDeps = { secret: sessionSecret, uploadRoot, artRoot, readScene };

  /** DM: everything (+ exact HP, raw image). Players: fog-filtered tokens/terrain and a fog-masked image. */
  // viewer: whose eyes a player's view uses (null = the shared table screen: the party union).
  const viewFor = (m: BattleMap | null, isDm: boolean, viewer: string | null = null) => {
    if (!m) return null;
    const view = imageForViewer(imgDeps, m, isDm ? withStatus(m) : viewForPlayer(m, { userId: viewer }), isDm);
    if (!view) return view;
    const party = listCharactersForCampaign(db, m.campaignId);
    return { ...view, tokens: scrubTokenConditions(view.tokens, party, { keepSecrets: isDm }) };
  };

  /**
   * Signed image for a battle map (no auth header: <img>/canvas loads it). raw = the picture itself
   * (DM, or players when fog is off); fog-<hash> = unexplored squares cut out.
   */
  app.get("/map-img/:sig", async (c) => {
    const src = c.req.query("src") ?? "";
    const mid = c.req.query("m") ?? "";
    const v = c.req.query("v") ?? "";
    if (!src || !/^(raw|fog-[0-9a-f]{16})$/.test(v) || !verifyMapImage(sessionSecret, src, mid, v, c.req.param("sig"))) return c.json({ error: "Not found" }, 404);
    const m = mid ? getMap(db, mid) : null;
    if (mid && (!m || m.image?.url !== src)) return c.json({ error: "Not found" }, 404);
    const out = await renderMapImage(imgDeps, m, src, v).catch(() => null);
    if (!out) return c.json({ error: "Not found" }, 404);
    return new Response(new Uint8Array(out.body), {
      headers: { "content-type": out.mime, "cache-control": v === "raw" ? "private, max-age=3600" : "private, max-age=86400, immutable" },
    });
  });

  /** Load a map and check the caller's role. */
  function load(c: any, needDm: boolean): { m: BattleMap; isDm: boolean } | Response {
    const m = getMap(db, c.req.param("mid"));
    if (!m) return c.json({ error: "Map not found" }, 404);
    const userId = c.get("userId");
    const isDm = isCampaignDm(db, m.campaignId, userId);
    if (needDm && !isDm) return c.json({ error: "DM only" }, 403);
    if (!isDm && !isCampaignMember(db, m.campaignId, userId)) return c.json({ error: "Not allowed" }, 403);
    return { m, isDm };
  }
  const respond = (c: any, m: BattleMap, isDm: boolean, extra: Record<string, unknown> = {}, status = 200) => c.json({ map: viewFor(m, isDm, c.get("userId")), ...extra }, status);

  app.get("/campaigns/:id/battlemap", auth, (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    if (!isCampaignMember(db, id, userId)) return c.json({ error: "Not allowed" }, 403);
    const isDm = isCampaignDm(db, id, userId);
    let m = getActiveMap(db, id);
    if (m && (m.timers ?? []).some((t) => t.running && t.kind === "realtime" && !t.expired)) {
      m = applyTimerTick(db, m, { type: "realtime" }, Date.now());
    }
    // ?public=1: the shared table screen shows the players' view even on the DM's login.
    const pub = c.req.query("public") === "1";
    // DM "Preview as player": ?as=<userId> returns exactly that player's redacted view.
    const as = isDm ? c.req.query("as") : undefined;
    if (as) {
      if (!isCampaignMember(db, id, as)) return c.json({ error: "Not a member of this campaign" }, 400);
      return c.json({ map: viewFor(m, false, as), isDm, preview: as, inCombat: Boolean(activeCombat(id)) });
    }
    return c.json({ map: viewFor(m, isDm && !pub, pub ? null : userId), isDm, inCombat: Boolean(activeCombat(id)) });
  });

  app.get("/campaigns/:id/battlemaps", auth, (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    return c.json({ maps: listMaps(db, id), biomes: MAP_BIOMES });
  });

  app.post("/campaigns/:id/battlemaps", auth, async (c) => {
    const id = c.req.param("id");
    if (!getCampaign(db, id)) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    const mode = body.mode ?? "generate";
    let input: CreateMapInput;
    if (mode === "image") {
      if (typeof body.url !== "string" || !/^(\/api\/|https?:\/\/)/.test(body.url)) return c.json({ error: "url required (an uploaded image or scene art)" }, 400);
      input = { mode, url: body.url, name: body.name, cols: body.cols, rows: body.rows, cellPx: body.cellPx, offsetX: body.offsetX, offsetY: body.offsetY, imageWidth: body.imageWidth, imageHeight: body.imageHeight };
    } else if (mode === "blank") {
      input = { mode, cols: body.cols, rows: body.rows, name: body.name, biome: MAP_BIOMES.includes(body.biome) ? body.biome : "plain" };
    } else {
      const scene = typeof body.scene === "string" ? body.scene.slice(0, 500) : undefined;
      const biome: MapBiome = MAP_BIOMES.includes(body.biome) ? body.biome : (biomeForScene(scene) ?? "dungeon");
      input = { mode: "generate", biome, scene, seed: Number.isFinite(body.seed) ? body.seed : undefined, cols: body.cols, rows: body.rows, name: body.name };
    }
    const m = createMap(db, id, input, { activate: body.activate !== false, placeParty: body.placeParty !== false, fog: typeof body.fog === "boolean" ? body.fog : undefined });
    // A fight already running gets its tokens on the new map.
    const st = activeCombat(id);
    if (st && body.activate !== false) recordCombat(db, id, st);
    return c.json({ map: withStatus(getMap(db, m.id)!) }, 201);
  });

  app.post("/campaigns/:id/battlemaps/upload", auth, async (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const mime = (c.req.header("content-type") ?? "").split(";")[0].trim();
    const bytes = Buffer.from(await c.req.arrayBuffer());
    try {
      // Private: players only ever receive the fog-masked render of this picture.
      const out = savePrivateMapImage(uploadRoot, bytes, mime);
      return c.json({ ...out, previewUrl: mapImageUrl(sessionSecret, out.url, "", "raw") }, 201);
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  app.post("/battlemaps/:mid/activate", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const m = activateMap(db, r.m.campaignId, r.m.id)!;
    saveMap(db, placeParty(db, m), "activate");
    const st = activeCombat(r.m.campaignId);
    if (st) recordCombat(db, r.m.campaignId, st);
    return respond(c, getMap(db, r.m.id)!, true);
  });
  app.post("/battlemaps/:mid/deactivate", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    activateMap(db, r.m.campaignId, null);
    return c.json({ ok: true });
  });
  app.delete("/battlemaps/:mid", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    deleteMap(db, r.m.campaignId, r.m.id);
    return c.json({ ok: true });
  });

  /** DM: load any campaign map (not just the active one) for the Build library. */
  app.get("/battlemaps/:mid", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    return respond(c, r.m, true);
  });

  app.post("/battlemaps/:mid/duplicate", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const copy = duplicateMap(db, r.m.campaignId, r.m.id);
    if (!copy) return c.json({ error: "Map not found" }, 404);
    return respond(c, copy, true, {}, 201);
  });

  app.post("/battlemaps/:mid/pins", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    if (!Number.isFinite(b.x) || !Number.isFinite(b.y)) return c.json({ error: "x and y required" }, 400);
    const pin = {
      id: randomUUID(),
      x: Math.round(Number(b.x)),
      y: Math.round(Number(b.y)),
      title: String(b.title ?? "Note").slice(0, 80),
      ...(typeof b.text === "string" && b.text.trim() ? { text: b.text.slice(0, 400) } : {}),
    };
    const m = { ...r.m, pins: [...(r.m.pins ?? []), pin] };
    return respond(c, saveMap(db, m, "pin"), true, { pin }, 201);
  });

  app.patch("/battlemaps/:mid/pins/:pid", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    const pid = c.req.param("pid");
    const cur = (r.m.pins ?? []).find((p) => p.id === pid);
    if (!cur) return c.json({ error: "Pin not found" }, 404);
    const pin = {
      ...cur,
      ...(Number.isFinite(b.x) ? { x: Math.round(Number(b.x)) } : {}),
      ...(Number.isFinite(b.y) ? { y: Math.round(Number(b.y)) } : {}),
      ...(typeof b.title === "string" ? { title: b.title.slice(0, 80) } : {}),
      ...(typeof b.text === "string" ? { text: b.text.slice(0, 400) } : {}),
    };
    const m = { ...r.m, pins: (r.m.pins ?? []).map((p) => (p.id === pid ? pin : p)) };
    return respond(c, saveMap(db, m, "pin"), true, { pin });
  });

  app.delete("/battlemaps/:mid/pins/:pid", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const pid = c.req.param("pid");
    if (!(r.m.pins ?? []).some((p) => p.id === pid)) return c.json({ error: "Pin not found" }, 404);
    const m = { ...r.m, pins: (r.m.pins ?? []).filter((p) => p.id !== pid) };
    return respond(c, saveMap(db, m, "pin"), true);
  });

  app.post("/battlemaps/:mid/stages", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 80) : `Stage ${(r.m.stages?.length ?? 0) + 1}`;
    let m = r.m;
    if (typeof b.music === "string" && isSceneMood(b.music)) m = { ...m, stageMusic: b.music };
    if (b.music === null) m = { ...m, stageMusic: null };
    const stage = captureStage(m, name, randomUUID());
    m = upsertStage(m, stage);
    return respond(c, saveMap(db, m, "stage"), true, { stage }, 201);
  });

  app.patch("/battlemaps/:mid/stages/:sid", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const sid = c.req.param("sid");
    const existing = findStage(r.m, sid);
    if (!existing) return c.json({ error: "Stage not found" }, 404);
    const b = await c.req.json<any>().catch(() => ({}));
    let m = r.m;
    if (typeof b.music === "string" && isSceneMood(b.music)) m = { ...m, stageMusic: b.music };
    if (b.music === null) m = { ...m, stageMusic: null };
    const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 80) : existing.name;
    const stage = b.capture === false
      ? { ...existing, name, snapshot: { ...existing.snapshot, ...(b.music !== undefined ? { music: isSceneMood(b.music) || b.music === null ? b.music : existing.snapshot.music } : {}) } }
      : { ...captureStage(m, name, sid), name };
    m = upsertStage(m, stage);
    return respond(c, saveMap(db, m, "stage"), true, { stage });
  });

  app.delete("/battlemaps/:mid/stages/:sid", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const sid = c.req.param("sid");
    if (!findStage(r.m, sid)) return c.json({ error: "Stage not found" }, 404);
    return respond(c, saveMap(db, removeStage(r.m, sid), "stage"), true);
  });

  app.post("/battlemaps/:mid/stages/:sid/activate", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const stage = findStage(r.m, c.req.param("sid"));
    if (!stage) return c.json({ error: "Stage not found" }, 404);
    const next = applyStage(r.m, stage);
    const saved = saveMap(db, next, "stage");
    if (stage.snapshot.music !== undefined) {
      const mood = stage.snapshot.music && isSceneMood(stage.snapshot.music) ? stage.snapshot.music : null;
      setSceneMood(db, r.m.campaignId, mood, "dm");
    }
    return respond(c, saved, true, { stage });
  });

  function parseEvent(b: any): TriggerEvent | null {
    if (!b || typeof b !== "object" || typeof b.type !== "string") return null;
    const ev: TriggerEvent = { type: b.type };
    if (typeof b.tokenId === "string") ev.tokenId = b.tokenId;
    if (Number.isFinite(b.x)) ev.x = Number(b.x);
    if (Number.isFinite(b.y)) ev.y = Number(b.y);
    if (Number.isFinite(b.hp)) ev.hp = Number(b.hp);
    if (Number.isFinite(b.round) || Number.isFinite(b.n)) ev.round = Number(b.round ?? b.n);
    if (typeof b.skill === "string") ev.skill = b.skill;
    if (typeof b.buttonLabel === "string") ev.buttonLabel = b.buttonLabel;
    if (typeof b.label === "string" && !ev.buttonLabel) ev.buttonLabel = b.label;
    if (typeof b.timerId === "string") ev.timerId = b.timerId;
    if (typeof b.happened === "boolean") ev.happened = b.happened;
    return ev;
  }
  const triggerPayload = (out: { results: { log: { id: string; triggerId: string; name: string; usedElse: boolean }; actions: unknown[] }[]; effects: unknown[] }) => ({
    fired: out.results.map((r) => ({ id: r.log.id, triggerId: r.log.triggerId, name: r.log.name, usedElse: r.log.usedElse, actions: r.actions })),
    effects: out.effects,
  });

  app.post("/battlemaps/:mid/triggers", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const trig = parseTriggerBody(await c.req.json<any>().catch(() => ({})));
    if (!trig) return c.json({ error: "when and then required" }, 400);
    const m = saveMap(db, { ...r.m, triggers: [...(r.m.triggers ?? []), trig] }, "trigger");
    return respond(c, m, true, { trigger: trig }, 201);
  });

  app.patch("/battlemaps/:mid/triggers/:tid", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const existing = (r.m.triggers ?? []).find((x) => x.id === c.req.param("tid"));
    if (!existing) return c.json({ error: "Trigger not found" }, 404);
    const trig = parseTriggerBody(await c.req.json<any>().catch(() => ({})), existing);
    if (!trig) return c.json({ error: "Invalid trigger" }, 400);
    const m = saveMap(db, { ...r.m, triggers: (r.m.triggers ?? []).map((x) => (x.id === trig.id ? trig : x)) }, "trigger");
    return respond(c, m, true, { trigger: trig });
  });

  app.delete("/battlemaps/:mid/triggers/:tid", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    if (!(r.m.triggers ?? []).some((x) => x.id === c.req.param("tid"))) return c.json({ error: "Trigger not found" }, 404);
    return respond(c, saveMap(db, { ...r.m, triggers: (r.m.triggers ?? []).filter((x) => x.id !== c.req.param("tid")) }, "trigger"), true);
  });

  app.post("/battlemaps/:mid/triggers/test", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const body = await c.req.json<any>().catch(() => ({}));
    // {all:true}: check every rule on the map, nothing saved.
    if (body?.all === true) return c.json({ rules: checkAllTriggers(r.m), test: true });
    const ev = parseEvent(body);
    if (!ev) return c.json({ error: "event type required" }, 400);
    const out = testEvent(r.m, ev);
    return c.json({ map: viewFor(out.map, true), ...triggerPayload(out), test: true });
  });

  app.post("/battlemaps/:mid/triggers/events", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const ev = parseEvent(await c.req.json<any>().catch(() => ({})));
    if (!ev) return c.json({ error: "event type required" }, 400);
    const out = fireEvent(db, r.m, ev);
    return respond(c, out.map, true, triggerPayload(out));
  });

  app.post("/battlemaps/:mid/triggers/buttons", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    const label = typeof b.label === "string" ? b.label.trim() : "";
    if (!label) return c.json({ error: "label required" }, 400);
    const ev: TriggerEvent = { type: "dm-button", buttonLabel: label, happened: b.happened };
    const out = fireEvent(db, r.m, ev);
    return respond(c, out.map, true, triggerPayload(out));
  });

  app.post("/battlemaps/:mid/triggers/log/:lid/undo", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const next = undoLog(db, r.m, c.req.param("lid"));
    if (!next) return c.json({ error: "Log entry not found" }, 404);
    return respond(c, next.map, true, { undone: next.plan });
  });


  app.post("/battlemaps/:mid/encounters", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 80) : "Encounter table";
    const rows = Array.isArray(b.rows) ? b.rows.filter((row: any) => row && typeof row.name === "string").map((row: any) => ({
      id: typeof row.id === "string" && row.id ? row.id : randomUUID(),
      name: String(row.name).slice(0, 80),
      weight: Math.max(0, Number(row.weight) || 1),
      count: Number.isFinite(row.count) ? Math.max(1, Math.min(8, Number(row.count))) : 1,
      kind: row.kind === "npc" || row.kind === "object" ? row.kind : "monster",
      monsterSlug: typeof row.monsterSlug === "string" ? row.monsterSlug : null,
      hidden: Boolean(row.hidden),
    })) : [];
    if (!rows.length) return c.json({ error: "Add at least one row" }, 400);
    const table = { id: randomUUID(), name, rows, ...(b.zone && Number.isFinite(b.zone.x) ? { zone: { x: Number(b.zone.x), y: Number(b.zone.y), w: Number(b.zone.w), h: Number(b.zone.h) } } : {}) };
    const m = saveMap(db, { ...r.m, encounterTables: [...(r.m.encounterTables ?? []), table] }, "encounter");
    return respond(c, m, true, { table }, 201);
  });

  app.patch("/battlemaps/:mid/encounters/:tid", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const existing = (r.m.encounterTables ?? []).find((x) => x.id === c.req.param("tid"));
    if (!existing) return c.json({ error: "Table not found" }, 404);
    const b = await c.req.json<any>().catch(() => ({}));
    const table = {
      ...existing,
      name: typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 80) : existing.name,
      rows: Array.isArray(b.rows) ? b.rows.filter((row: any) => row && typeof row.name === "string").map((row: any) => ({
        id: typeof row.id === "string" && row.id ? row.id : randomUUID(),
        name: String(row.name).slice(0, 80),
        weight: Math.max(0, Number(row.weight) || 1),
        count: Number.isFinite(row.count) ? Math.max(1, Math.min(8, Number(row.count))) : 1,
        kind: row.kind === "npc" || row.kind === "object" ? row.kind : "monster",
        monsterSlug: typeof row.monsterSlug === "string" ? row.monsterSlug : null,
        hidden: Boolean(row.hidden),
      })) : existing.rows,
      zone: b.zone === null ? undefined : b.zone && Number.isFinite(b.zone.x) ? { x: Number(b.zone.x), y: Number(b.zone.y), w: Number(b.zone.w), h: Number(b.zone.h) } : existing.zone,
    };
    const m = saveMap(db, { ...r.m, encounterTables: (r.m.encounterTables ?? []).map((x) => (x.id === table.id ? table : x)) }, "encounter");
    return respond(c, m, true, { table });
  });

  app.delete("/battlemaps/:mid/encounters/:tid", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    if (!(r.m.encounterTables ?? []).some((x) => x.id === c.req.param("tid"))) return c.json({ error: "Table not found" }, 404);
    return respond(c, saveMap(db, { ...r.m, encounterTables: (r.m.encounterTables ?? []).filter((x) => x.id !== c.req.param("tid")) }, "encounter"), true);
  });

  app.post("/battlemaps/:mid/encounters/:tid/roll", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const table = (r.m.encounterTables ?? []).find((x) => x.id === c.req.param("tid"));
    if (!table) return c.json({ error: "Table not found" }, 404);
    const row = rollEncounter(table);
    if (!row) return c.json({ error: "The table is empty" }, 400);
    const rolled = spawnEncounter(r.m, table, row, () => randomUUID());
    const next = withMonsterStats(db, r.m.campaignId, rolled, new Set(rolled.tokens.slice(r.m.tokens.length).map((t) => t.id)));
    return respond(c, saveMap(db, next, "encounter-roll"), true, { row, spawned: next.tokens.slice(r.m.tokens.length) });
  });

  app.post("/battlemaps/:mid/stamps", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    if (!isMapRoomTemplate(b.template)) return c.json({ error: "template must be tavern, crypt, camp, cave or shop" }, 400);
    const x = Math.round(Number(b.x)), y = Math.round(Number(b.y));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return c.json({ error: "x and y required" }, 400);
    const seed = Number.isFinite(b.seed) ? Number(b.seed) : (Date.now() % 1e9);
    const m = stampRoomTemplate(r.m, b.template, { x, y }, () => randomUUID(), mulberry32(seed >>> 0));
    return respond(c, saveMap(db, m, "stamp"), true, { template: b.template, origin: { x, y } });
  });

  app.post("/battlemaps/:mid/timers", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    const kind = isMapTimerKind(b.kind) ? b.kind : "rounds";
    const duration = Math.max(1, Math.min(kind === "rounds" ? 99 : 36000, Math.floor(Number(b.duration ?? b.remaining) || 1)));
    const timer = {
      id: randomUUID(),
      name: typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 80) : "Timer",
      kind,
      remaining: duration,
      duration,
      visible: b.visible !== false,
    };
    const m = saveMap(db, upsertTimer(r.m, timer), "timer");
    return respond(c, m, true, { timer }, 201);
  });

  app.patch("/battlemaps/:mid/timers/:tid", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const existing = findTimer(r.m, c.req.param("tid"));
    if (!existing) return c.json({ error: "Timer not found" }, 404);
    const b = await c.req.json<any>().catch(() => ({}));
    const kind = isMapTimerKind(b.kind) ? b.kind : existing.kind;
    let remaining = existing.remaining;
    if (Number.isFinite(b.remaining)) remaining = Math.max(0, Math.floor(Number(b.remaining)));
    else if (Number.isFinite(b.duration) && !existing.running) remaining = Math.max(1, Math.floor(Number(b.duration)));
    const duration = Number.isFinite(b.duration) ? Math.max(1, Math.floor(Number(b.duration))) : existing.duration;
    const timer = {
      ...existing,
      name: typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 80) : existing.name,
      kind,
      remaining,
      duration,
      visible: typeof b.visible === "boolean" ? b.visible : existing.visible,
      expired: remaining <= 0 ? true : existing.expired,
      running: remaining <= 0 ? false : existing.running,
    };
    return respond(c, saveMap(db, upsertTimer(r.m, timer), "timer"), true, { timer });
  });

  app.delete("/battlemaps/:mid/timers/:tid", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    if (!findTimer(r.m, c.req.param("tid"))) return c.json({ error: "Timer not found" }, 404);
    return respond(c, saveMap(db, removeTimer(r.m, c.req.param("tid")), "timer"), true);
  });

  app.post("/battlemaps/:mid/timers/:tid/start", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    if (!findTimer(r.m, c.req.param("tid"))) return c.json({ error: "Timer not found" }, 404);
    const round = activeCombat(r.m.campaignId)?.round;
    const started = saveMap(db, startTimer(r.m, c.req.param("tid"), Date.now(), round), "timer-start");
    scheduleRealtimeTimers(db, started);
    return respond(c, started, true);
  });

  app.post("/battlemaps/:mid/timers/:tid/pause", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    if (!findTimer(r.m, c.req.param("tid"))) return c.json({ error: "Timer not found" }, 404);
    return respond(c, saveMap(db, pauseTimer(r.m, c.req.param("tid")), "timer-pause"), true);
  });

  app.post("/battlemaps/:mid/timers/tick", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    const now = Number.isFinite(b.now) ? Number(b.now) : Date.now();
    const ev = b.type === "realtime" || b.now != null
      ? { type: "realtime" as const, now }
      : { type: "round" as const, combatRound: Number.isFinite(b.combatRound) ? Number(b.combatRound) : undefined };
    return respond(c, applyTimerTick(db, r.m, ev, now), true);
  });



  app.patch("/battlemaps/:mid", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    let m = r.m;
    if (typeof b.name === "string") m = { ...m, name: b.name.slice(0, 80) };
    if (b.image === null) m = { ...m, image: null, background: m.background?.kind === "image" ? { kind: "biome" } : m.background };
    else if (b.image && typeof b.image.url === "string") {
      const num = (v: any, d: number, lo: number, hi: number) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);
      const prev = m.image;
      m = { ...m, image: { url: String(b.image.url).slice(0, 500), cellPx: num(b.image.cellPx, prev?.cellPx ?? 64, 8, 400), offsetX: num(b.image.offsetX, prev?.offsetX ?? 0, -2000, 2000), offsetY: num(b.image.offsetY, prev?.offsetY ?? 0, -2000, 2000), opacity: num(b.image.opacity, prev?.opacity ?? 1, 0.1, 1) }, background: { kind: "image" }, showTerrain: m.showTerrain ?? true };
    } else if (b.image && m.image) {
      const num = (v: any, d: number, lo: number, hi: number) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);
      m = { ...m, image: { ...m.image, cellPx: num(b.image.cellPx, m.image.cellPx, 8, 400), offsetX: num(b.image.offsetX, m.image.offsetX, -2000, 2000), offsetY: num(b.image.offsetY, m.image.offsetY, -2000, 2000), opacity: num(b.image.opacity, m.image.opacity ?? 1, 0.1, 1) } };
    }
    if (typeof b.showTerrain === "boolean") m = { ...m, showTerrain: b.showTerrain };
    if (b.fog) {
      const mode = b.fog.mode === "dm" || b.fog.mode === "los" ? b.fog.mode : m.fog.mode;
      m = { ...m, fog: { ...m.fog, enabled: typeof b.fog.enabled === "boolean" ? b.fog.enabled : m.fog.enabled, mode, ...(typeof b.fog.shared === "boolean" ? { shared: b.fog.shared } : {}) } };
      m = { ...m, fog: { ...m.fog, revealed: revealFromParty(m) } };
    }
    if (typeof b.biome === "string" && MAP_BIOMES.includes(b.biome)) m = { ...m, biome: b.biome };
    if (Number.isFinite(Number(b.lightFt))) m = { ...m, lightFt: Math.max(0, Math.min(300, Number(b.lightFt))) };
    if ("lighting" in b && (b.lighting === null || MAP_LIGHTINGS.includes(b.lighting))) {
      m = { ...m, lighting: b.lighting };
      m = { ...m, fog: { ...m.fog, revealed: revealFromParty(m) } };
    }
    if ("weather" in b) {
      if (b.weather === null || b.weather === "clear") m = { ...m, weather: null };
      else if (isMapWeather(b.weather)) m = { ...m, weather: b.weather, ...(b.weather === "nightfall" ? { lighting: "night" } : {}) };
      else return c.json({ error: "Invalid weather" }, 400);
      // Weather changes the sound too (rain loop, wind), not just the look.
      try {
        setAmbienceOverlay(db, m.campaignId, m.weather ? WEATHER_AMBIENCE[m.weather] ?? null : null);
      } catch {
        /* audio state is best-effort */
      }
    }
    if ("background" in b) {
      if (b.background === null) m = { ...m, background: null };
      else {
        const bg = normalizeBackground(b.background);
        if (!bg) return c.json({ error: "Invalid background" }, 400);
        m = { ...m, background: bg };
        if (bg.kind === "biome") m = { ...m, image: null };
      }
    }
    if (Number.isFinite(Number(b.cols)) || Number.isFinite(Number(b.rows))) {
      const cols = Math.max(4, Math.min(120, Math.round(Number(b.cols) || m.cols)));
      const rows = Math.max(4, Math.min(120, Math.round(Number(b.rows) || m.rows)));
      const fill = m.image ? "." : " ";
      const tiles = Array.from({ length: rows }, (_, y) => (m.tiles[y] ?? "").slice(0, cols).padEnd(cols, fill));
      const revealed = Array.from({ length: rows }, (_, y) => (m.fog.revealed[y] ?? "").slice(0, cols).padEnd(cols, "0"));
      m = { ...m, cols, rows, tiles, fog: { ...m.fog, revealed }, tokens: m.tokens.filter((t) => t.x < cols && t.y < rows) };
    }
    return respond(c, saveMap(db, m, "settings"), true);
  });

  app.post("/battlemaps/:mid/paint", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const b = await c.req.json<{ cells?: { x: number; y: number }[]; terrain?: string }>().catch(() => ({}) as any);
    const t = b.terrain as TerrainChar;
    if (!TERRAIN_CHARS.includes(t)) return c.json({ error: `terrain must be one of ${TERRAIN_CHARS.map((x) => JSON.stringify(x)).join(" ")}` }, 400);
    const cells = (b.cells ?? []).slice(0, 5000).map((p: { x: number; y: number }) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
    let m = { ...r.m, tiles: setTerrain(r.m, cells, t) };
    m = { ...m, fog: { ...m.fog, revealed: revealFromParty(m) } };
    m = saveMap(db, m, "paint");
    if (t === "/" || t === "+") {
      for (const cell of cells) {
        const out = fireEvent(db, m, { type: "door-opened", x: cell.x, y: cell.y }, "trigger");
        if (out.results.length) m = out.map;
      }
    }
    return respond(c, m, true);
  });

  app.post("/battlemaps/:mid/fog", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    if (!["reveal", "hide", "reveal-all", "hide-all"].includes(b.action)) return c.json({ error: "action must be reveal | hide | reveal-all | hide-all" }, 400);
    let m = fogEdit(r.m, b);
    if (!m.fog.enabled && b.action !== "reveal-all") m = { ...m, fog: { ...m.fog, enabled: true } };
    return respond(c, saveMap(db, m, "fog"), true);
  });

  /**
   * DM: secret doors. add {x,y,dc} turns a wall / door square into a secret door; reveal / hide
   * toggle whether players know it; search {tokenId,total} finds those within 15 ft whose DC the
   * Wisdom (Perception) or Intelligence (Investigation) total meets; remove forgets the secret.
   */
  app.post("/battlemaps/:mid/secrets", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    let m = r.m;
    const x = Math.round(Number(b.x)),
      y = Math.round(Number(b.y));
    const at = (s: { x: number; y: number }) => s.x === x && s.y === y;
    let found: { x: number; y: number }[] = [];
    switch (b.action) {
      case "add": {
        if (!(x >= 0 && y >= 0 && x < m.cols && y < m.rows)) return c.json({ error: "x/y on the map required" }, 400);
        const dc = Math.max(5, Math.min(30, Math.round(Number(b.dc) || 15)));
        m = { ...m, tiles: setTerrain(m, [{ x, y }], "+"), secrets: [...(m.secrets ?? []).filter((s) => !at(s)), { x, y, dc }] };
        break;
      }
      case "remove":
        m = { ...m, secrets: (m.secrets ?? []).filter((s) => !at(s)) };
        break;
      case "reveal":
      case "hide": {
        const hit = (m.secrets ?? []).filter((s) => b.all || at(s));
        found = b.action === "reveal" ? hit : [];
        m = { ...m, secrets: (m.secrets ?? []).map((s) => (hit.includes(s) ? { ...s, found: b.action === "reveal" } : s)) };
        break;
      }
      case "search": {
        const tok = m.tokens.find((t) => t.id === b.tokenId) ?? null;
        const total = Number.isFinite(Number(b.total)) ? Number(b.total) : null;
        const hits = findSecrets(m, tok, total);
        found = hits;
        m = revealSecrets(m, hits);
        break;
      }
      default:
        return c.json({ error: "action must be add | remove | reveal | hide | search" }, 400);
    }
    m = { ...m, fog: { ...m.fog, revealed: revealFromParty(m) } };
    return respond(c, saveMap(db, m, "secret"), true, { found });
  });

  /** Light sources a token can carry, with radii from this campaign's SRD text. */
  app.get("/battlemaps/:mid/light-sources", auth, (c) => {
    const r = load(c, false);
    if (r instanceof Response) return r;
    const cat = getCampaign(db, r.m.campaignId)?.catalogId;
    return c.json({ sources: Object.keys(LIGHT_PRESETS).map((k) => lightSource(cat, k)), lightings: MAP_LIGHTINGS.map((id) => ({ id, label: LIGHTING_LABEL[id] })) });
  });

  app.post("/battlemaps/:mid/tokens", auth, async (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    if (!b?.name) return c.json({ error: "name required" }, 400);
    let mon: any = null;
    if (b.monsterSlug) {
      try {
        mon = entityBySlug(registry, getCampaign(db, r.m.campaignId)?.catalogId, "monster", b.monsterSlug);
      } catch {
        mon = null;
      }
    }
    const kind = ["pc", "monster", "npc", "object"].includes(b.kind) ? b.kind : "monster";
    // NPCs get an NPC portrait (codex / generic bust) when the map is read; monsters their art.
    const art = b.artUrl ?? (kind === "monster" ? monsterArtFor({ monsterSlug: b.monsterSlug, creatureType: b.creatureType ?? mon?.data?.type, name: b.name }, artRoot) : null);
    const { map, added } = addTokens(r.m, [
      {
        name: b.name,
        kind,
        x: Number.isFinite(b.x) ? b.x : undefined,
        y: Number.isFinite(b.y) ? b.y : undefined,
        near: b.near,
        size: b.size ?? sizeSquares(mon?.data?.size),
        monsterSlug: b.monsterSlug ?? null,
        creatureType: b.creatureType ?? mon?.data?.type ?? null,
        artUrl: art,
        hp: b.hp ?? mon?.data?.hp ?? null,
        maxHp: b.maxHp ?? b.hp ?? mon?.data?.hp ?? null,
        hidden: Boolean(b.hidden),
        journalEntryId: typeof b.journalEntryId === "string" ? b.journalEntryId : null,
        encounterId: typeof b.encounterId === "string" ? b.encounterId : null,
        speedFt: parseInt(String(mon?.data?.speed?.walk ?? b.speedFt ?? 30), 10) || 30,
        characterId: b.characterId ?? null,
        ownerUserId: b.ownerUserId ?? null,
        ...(mon ? { senses: sensesFromMonster(mon.data) } : {}),
      },
    ]);
    if (!added.length) return c.json({ error: "No free square for that token" }, 409);
    // A hero dropped on the map explores what they can see at once (same as placing the party).
    const revealed = added[0].kind === "pc" ? { ...map, fog: { ...map.fog, revealed: revealFromParty(map) } } : map;
    return respond(c, saveMap(db, revealed, "token"), true, { token: added[0] }, 201);
  });

  app.patch("/battlemaps/:mid/tokens/:tid", auth, async (c) => {
    const r = load(c, false);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    const userId = c.get("userId");
    let m = r.m;
    let moved: { costFt: number; path: { x: number; y: number }[] } | null = null;
    if (Number.isFinite(b.x) && Number.isFinite(b.y)) {
      try {
        const out = moveToken(m, c.req.param("tid"), { x: b.x, y: b.y }, { userId, isDm: r.isDm, override: b.override, inCombat: Boolean(activeCombat(m.campaignId)) });
        m = out.map;
        moved = { costFt: out.costFt, path: out.path };
      } catch (e: any) {
        if (e instanceof MoveError) return c.json({ error: e.message }, e.status);
        throw e;
      }
    }
    if ("light" in b) {
      // Light a torch / cast Light: the DM, or the player on their own character.
      const tok = m.tokens.find((t) => t.id === c.req.param("tid"));
      if (!tok) return c.json({ error: "Token not found" }, 404);
      if (!r.isDm && tok.ownerUserId !== userId) return c.json({ error: "You can only change your own light" }, 403);
      const cat = getCampaign(db, m.campaignId)?.catalogId;
      const light =
        b.light === null || b.light === "none"
          ? null
          : typeof b.light === "string"
            ? lightSource(cat, b.light)
            : r.isDm && b.light && Number.isFinite(Number(b.light.bright)) && Number.isFinite(Number(b.light.dim))
              ? { label: String(b.light.label ?? "Light").slice(0, 40), bright: Math.max(0, Math.min(300, Number(b.light.bright))), dim: Math.max(0, Math.min(300, Number(b.light.dim))) }
              : undefined;
      if (light === undefined) return c.json({ error: `light must be null or one of ${Object.keys(LIGHT_PRESETS).join(", ")}` }, 400);
      m = { ...m, tokens: m.tokens.map((t) => (t.id === tok.id ? { ...t, light } : t)) };
      m = { ...m, fog: { ...m.fog, revealed: revealFromParty(m) } };
    }
    if (r.isDm) {
      const patch: any = {};
      for (const k of ["name", "hidden", "size", "hp", "maxHp", "lightFt", "artUrl", "speedFt", "kind", "senses", "journalEntryId", "encounterId"]) if (k in b) patch[k] = b[k];
      if (Object.keys(patch).length) m = { ...m, tokens: m.tokens.map((t) => (t.id === c.req.param("tid") ? { ...t, ...patch } : t)) };
    }
    if (m === r.m) return c.json({ error: "Nothing to change" }, 400);
    m = saveMap(db, m, moved ? "move" : "token");
    const tid = c.req.param("tid");
    const tok = m.tokens.find((x) => x.id === tid);
    if (moved && tok) {
      const out = fireEvent(db, m, { type: "enter-zone", tokenId: tok.id, x: tok.x, y: tok.y }, "trigger");
      if (out.results.length) m = out.map;
      // Stepping onto a trap that a rule watches springs it.
      const trapIds = new Set((m.triggers ?? []).filter((t) => t.enabled !== false && t.when.type === "trap").map((t) => (t.when as { tokenId: string }).tokenId));
      for (const trapId of trapIds) {
        if (trapId === tok.id) continue;
        const trap = m.tokens.find((t) => t.id === trapId);
        if (!trap) continue;
        const ts = trap.size ?? 1, ms = tok.size ?? 1;
        const steps = moved.path.length ? moved.path : [{ x: tok.x, y: tok.y }];
        const overlap = steps.some((p) => p.x < trap.x + ts && trap.x < p.x + ms && p.y < trap.y + ts && trap.y < p.y + ms);
        if (!overlap) continue;
        const sprung = fireEvent(db, m, { type: "trap", tokenId: trapId }, "trigger");
        if (sprung.results.length) m = sprung.map;
      }
    }
    if (r.isDm && "hp" in b && tok) {
      const hp = tok.hp ?? 0;
      if (hp <= 0) {
        const out = fireEvent(db, m, { type: "creature-dies", tokenId: tok.id, hp }, "trigger");
        if (out.results.length) m = out.map;
      }
      const out = fireEvent(db, m, { type: "hp-below", tokenId: tok.id, hp }, "trigger");
      if (out.results.length) m = out.map;
    }
    return respond(c, m, r.isDm, moved ? { moved } : {});
  });

  app.delete("/battlemaps/:mid/tokens/:tid", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    return respond(c, saveMap(db, { ...r.m, tokens: r.m.tokens.filter((t) => t.id !== c.req.param("tid")), activeTokenId: r.m.activeTokenId === c.req.param("tid") ? null : r.m.activeTokenId }, "token"), true);
  });

  app.post("/battlemaps/:mid/templates", auth, async (c) => {
    const r = load(c, false);
    if (r instanceof Response) return r;
    const b = await c.req.json<any>().catch(() => ({}));
    let shape = b.shape as TemplateShape;
    let sizeFt = Number(b.sizeFt);
    let widthFt = b.widthFt != null ? Number(b.widthFt) : undefined;
    let label = typeof b.label === "string" ? b.label.slice(0, 60) : undefined;
    if (b.spellSlug && (!shape || !sizeFt)) {
      try {
        const sp = entityBySlug(registry, getCampaign(db, r.m.campaignId)?.catalogId, "spell", b.spellSlug);
        const area = spellArea(sp as any);
        if (area) {
          shape = area.shape;
          sizeFt = area.sizeFt;
          widthFt = area.widthFt;
          label = label ?? (sp as any)?.name;
        }
      } catch {
        /* unknown catalog */
      }
    }
    if (!TEMPLATE_SHAPES.includes(shape) || !(sizeFt > 0) || sizeFt > 500) return c.json({ error: "shape (sphere|cube|cone|line|cylinder|emanation) and sizeFt required" }, 400);
    if (!Number.isFinite(b.ox) || !Number.isFinite(b.oy)) return c.json({ error: "origin ox/oy required" }, 400);
    const t: AreaTemplate = {
      id: randomUUID(),
      shape,
      sizeFt,
      ...(widthFt ? { widthFt } : {}),
      ox: Number(b.ox),
      oy: Number(b.oy),
      dir: Number.isFinite(b.dir) ? Number(b.dir) : 0,
      label,
      spellSlug: b.spellSlug ?? null,
      // Magical Darkness: implied by the Darkness spell; the DM can also mark any area (a shadow-demon's lair).
      ...(b.spellSlug === "darkness" || (r.isDm && b.effect === "darkness") ? { effect: "darkness" as const } : {}),
      ...(typeof b.casterId === "string" && b.casterId ? { casterId: b.casterId.slice(0, 64) } : {}),
      ...(shape === "emanation" && typeof b.tokenId === "string" && r.m.tokens.some((k) => k.id === b.tokenId) ? { tokenId: b.tokenId } : {}),
      color: typeof b.color === "string" && /^#[0-9a-f]{3,8}$/i.test(b.color) ? b.color : undefined,
      byUserId: c.get("userId"),
      createdAt: new Date().toISOString(),
    };
    const m = saveMap(db, { ...r.m, templates: [...r.m.templates.slice(-11), t] }, "template");
    // Players only learn about creatures they can see right now.
    const seenIds = r.isDm ? null : new Set(viewForPlayer(m, { userId: c.get("userId") }).tokens.map((x) => x.id));
    const hit = tokensInTemplate(m, t).filter((tok) => !seenIds || seenIds.has(tok.id));
    return respond(c, m, r.isDm, { template: t, affected: hit.map((x) => ({ id: x.id, name: x.name })) }, 201);
  });

  app.delete("/battlemaps/:mid/templates/:tid", auth, (c) => {
    const r = load(c, false);
    if (r instanceof Response) return r;
    const t = r.m.templates.find((x) => x.id === c.req.param("tid"));
    if (!t) return c.json({ error: "Not found" }, 404);
    if (!r.isDm && t.byUserId !== c.get("userId")) return c.json({ error: "Only the DM or whoever placed it can remove it" }, 403);
    return respond(c, saveMap(db, { ...r.m, templates: r.m.templates.filter((x) => x.id !== t.id) }, "template"), r.isDm);
  });
  app.delete("/battlemaps/:mid/templates", auth, (c) => {
    const r = load(c, true);
    if (r instanceof Response) return r;
    return respond(c, saveMap(db, { ...r.m, templates: [] }, "template"), true);
  });

  return app;
}
