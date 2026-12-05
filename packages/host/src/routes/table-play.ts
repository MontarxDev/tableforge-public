import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { pointerColor, publicCue, scrubTokenConditions, toggleDoorTiles, viewForPlayer, type FxPreset, FX_PRESETS } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { users } from "../db/schema.js";
import { requireAuth } from "./auth.js";
import { isCampaignMember } from "./table.js";
import { isCampaignDm, listCharactersForCampaign } from "../services/characters.js";
import { getActiveMap, saveMap } from "../services/battlemap.js";
import { publish } from "../services/realtime.js";
import { ensureUploadDir, recordUploadOwner } from "../services/uploads.js";
import * as play from "../services/table-play.js";
import { appendEvent } from "../services/event-log.js";
import { latestSessionId } from "../services/spellbook.js";

const MARK_KINDS = ["free", "line", "rect", "circle", "text"] as const;

/**
 * Pings, ink, pins, doors, weighted tables, decks, jukebox, and preset effects.
 * Player-visible pieces go out through publicCue or the player map view.
 */
export function createTablePlayRoutes(db: Db, sessionSecret: string, uploadRoot: string) {
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  function gate(c: any, dmOnly = false) {
    const id = c.req.param("id");
    const userId = c.get("userId") as string;
    if (!isCampaignMember(db, id, userId)) return { error: c.json({ error: "Not allowed" }, 403) };
    const isDm = isCampaignDm(db, id, userId);
    if (dmOnly && !isDm) return { error: c.json({ error: "DM only" }, 403) };
    return { id, userId, isDm };
  }

  function nameOf(userId: string) {
    return db.select().from(users).where(eq(users.id, userId)).get()?.displayName || "Player";
  }

  function present(map: any, isDm: boolean) {
    if (!map || isDm) return map;
    const view = viewForPlayer(map);
    return { ...view, tokens: scrubTokenConditions(view.tokens, listCharactersForCampaign(db, map.campaignId)) };
  }

  function cue(campaignId: string, raw: any) {
    const safe = publicCue(raw);
    if (safe) publish(campaignId, { type: "cue", cue: safe });
    return safe;
  }

  app.post("/campaigns/:id/ping", auth, async (c) => {
    const g = gate(c);
    if ("error" in g && g.error) return g.error;
    const body = await c.req.json<any>().catch(() => ({}));
    const safe = cue(g.id!, { kind: body.focus && g.isDm ? "focus" : "ping", x: body.x, y: body.y, name: nameOf(g.userId!), color: pointerColor(g.userId!) });
    if (!safe) return c.json({ error: "x and y required" }, 400);
    return c.json({ cue: safe });
  });

  app.post("/campaigns/:id/pointer", auth, async (c) => {
    const g = gate(c);
    if ("error" in g && g.error) return g.error;
    const body = await c.req.json<any>().catch(() => ({}));
    const safe = cue(g.id!, { kind: "pointer", x: body.x, y: body.y, name: nameOf(g.userId!), color: pointerColor(g.userId!), on: body.on !== false });
    if (!safe) return c.json({ error: "x and y required" }, 400);
    return c.json({ cue: safe });
  });

  app.post("/campaigns/:id/fx", auth, async (c) => {
    const g = gate(c);
    if ("error" in g && g.error) return g.error;
    const body = await c.req.json<any>().catch(() => ({}));
    if (!FX_PRESETS.includes(body.preset as FxPreset)) return c.json({ error: "Unknown effect" }, 400);
    const safe = cue(g.id!, { kind: "fx", preset: body.preset, x: body.x, y: body.y });
    if (!safe) return c.json({ error: "x and y required" }, 400);
    return c.json({ cue: safe });
  });

  app.post("/campaigns/:id/marks", auth, async (c) => {
    const g = gate(c);
    if ("error" in g && g.error) return g.error;
    const map = getActiveMap(db, g.id!);
    if (!map) return c.json({ error: "No map" }, 404);
    const body = await c.req.json<any>().catch(() => ({}));
    if (body.clear) {
      const layer = body.layer === "dm" || body.layer === "table" ? body.layer : null;
      if (layer === "dm" && !g.isDm) return c.json({ error: "DM only" }, 403);
      const marks = layer ? (map.marks ?? []).filter((m) => m.layer !== layer) : g.isDm ? [] : (map.marks ?? []).filter((m) => m.layer === "dm");
      return c.json({ map: present(saveMap(db, { ...map, marks }, "marks"), g.isDm!) });
    }
    const kind = MARK_KINDS.find((k) => k === body.kind);
    const layer = body.layer === "dm" ? "dm" : "table";
    if (layer === "dm" && !g.isDm) return c.json({ error: "DM only" }, 403);
    if (!kind) return c.json({ error: "kind required" }, 400);
    const points = (Array.isArray(body.points) ? body.points : [])
      .slice(0, 400)
      .map((p: any) => ({ x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) }))
      .filter((p: any) => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (!points.length) return c.json({ error: "points required" }, 400);
    const mark = {
      id: randomUUID(),
      layer: layer as "dm" | "table",
      kind,
      points,
      text: kind === "text" ? String(body.text ?? "").slice(0, 80) : undefined,
      color: /^#[0-9a-fA-F]{6}$/.test(body.color ?? "") ? body.color : "#e7c27a",
    };
    return c.json({ map: present(saveMap(db, { ...map, marks: [...(map.marks ?? []), mark] }, "marks"), g.isDm!) }, 201);
  });

  app.post("/campaigns/:id/pins", auth, async (c) => {
    const g = gate(c, true);
    if ("error" in g && g.error) return g.error;
    const map = getActiveMap(db, g.id!);
    if (!map) return c.json({ error: "No map" }, 404);
    const body = await c.req.json<any>().catch(() => ({}));
    if (body.delete) {
      return c.json({ map: saveMap(db, { ...map, pins: (map.pins ?? []).filter((p) => p.id !== body.delete) }, "pins") });
    }
    const x = Math.round(Number(body.x));
    const y = Math.round(Number(body.y));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return c.json({ error: "x and y required" }, 400);
    const pin = {
      id: randomUUID(),
      x,
      y,
      title: String(body.title ?? "Pin").trim().slice(0, 80) || "Pin",
      audience: body.audience === "table" ? ("table" as const) : ("dm" as const),
      refKind: body.refKind === "journal" || body.refKind === "handout" ? body.refKind : null,
      refId: body.refId ? String(body.refId).slice(0, 80) : null,
    };
    return c.json({ map: saveMap(db, { ...map, pins: [...(map.pins ?? []), pin] }, "pins") }, 201);
  });

  app.post("/campaigns/:id/doors", auth, async (c) => {
    const g = gate(c);
    if ("error" in g && g.error) return g.error;
    const map = getActiveMap(db, g.id!);
    if (!map) return c.json({ error: "No map" }, 404);
    const body = await c.req.json<any>().catch(() => ({}));
    const x = Math.round(Number(body.x));
    const y = Math.round(Number(body.y));
    const row = map.tiles[y];
    if (!row || x < 0 || x >= row.length || (row[x] !== "+" && row[x] !== "/")) return c.json({ error: "Not a door" }, 400);
    const locks = map.doorLocks ?? [];
    const locked = locks.some((d) => d.x === x && d.y === y);
    const action = body.action === "lock" || body.action === "unlock" ? body.action : "toggle";
    if ((action === "lock" || action === "unlock" || locked) && !g.isDm) return c.json({ error: "That door is locked" }, 403);
    if (action === "lock") return c.json({ map: present(saveMap(db, { ...map, doorLocks: locked ? locks : [...locks, { x, y }] }, "door"), g.isDm!) });
    if (action === "unlock") return c.json({ map: present(saveMap(db, { ...map, doorLocks: locks.filter((d) => d.x !== x || d.y !== y) }, "door"), g.isDm!) });
    const tiles = toggleDoorTiles(map.tiles, x, y);
    if (!tiles) return c.json({ error: "Not a door" }, 400);
    const doorLocks = row[x] === "+" ? locks.filter((d) => d.x !== x || d.y !== y) : locks;
    return c.json({ map: present(saveMap(db, { ...map, tiles, doorLocks }, "door"), g.isDm!) });
  });

  app.get("/campaigns/:id/tables", auth, (c) => {
    const g = gate(c, true);
    if ("error" in g && g.error) return g.error;
    return c.json({ tables: play.listRollTables(db, g.id!) });
  });

  app.post("/campaigns/:id/tables", auth, async (c) => {
    const g = gate(c, true);
    if ("error" in g && g.error) return g.error;
    const body = await c.req.json<any>().catch(() => ({}));
    try {
      const table = play.saveRollTable(db, g.id!, { name: body.name, rows: Array.isArray(body.rows) ? body.rows : [], reveal: body.reveal === true });
      return c.json({ table }, 201);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.post("/campaigns/:id/tables/:tid/roll", auth, (c) => {
    const g = gate(c, true);
    if ("error" in g && g.error) return g.error;
    const hit = play.rollTable(db, g.id!, c.req.param("tid"));
    if (!hit) return c.json({ error: "Not found" }, 404);
    const sid = latestSessionId(db, g.id!);
    if (sid) appendEvent(db, sid, hit.table.reveal ? "table_roll" : "dm_table_roll", { table: hit.table.name, label: hit.label, text: `${hit.table.name}: ${hit.label}` });
    return c.json({ label: hit.label, table: hit.table.name, reveal: hit.table.reveal });
  });

  app.get("/campaigns/:id/decks", auth, (c) => {
    const g = gate(c);
    if ("error" in g && g.error) return g.error;
    const decks = play.listDecks(db, g.id!);
    if (g.isDm) return c.json({ decks, isDm: true });
    return c.json({ decks: play.decksForPlayer(decks, g.userId!), isDm: false });
  });

  app.post("/campaigns/:id/decks", auth, async (c) => {
    const g = gate(c, true);
    if ("error" in g && g.error) return g.error;
    const body = await c.req.json<any>().catch(() => ({}));
    const texts = Array.isArray(body.cards) ? body.cards.map(String) : String(body.cards ?? "").split(/\n+/);
    try {
      return c.json({ deck: play.createDeck(db, g.id!, body.name, texts) }, 201);
    } catch (e: any) {
      return c.json({ error: e.message ?? "Failed" }, 400);
    }
  });

  app.post("/campaigns/:id/decks/:did/shuffle", auth, (c) => {
    const g = gate(c, true);
    if ("error" in g && g.error) return g.error;
    const deck = play.shuffleDeck(db, g.id!, c.req.param("did"));
    if (!deck) return c.json({ error: "Not found" }, 404);
    publish(g.id!, { type: "reveal" });
    return c.json({ deck });
  });

  app.post("/campaigns/:id/decks/:did/deal", auth, async (c) => {
    const g = gate(c);
    if ("error" in g && g.error) return g.error;
    const body = await c.req.json<any>().catch(() => ({}));
    const who = g.isDm && body.userId ? String(body.userId) : g.userId!;
    if (!g.isDm && body.userId && body.userId !== g.userId) return c.json({ error: "DM only" }, 403);
    const deck = play.dealDeck(db, g.id!, c.req.param("did"), who, Number(body.n) || 1);
    if (!deck) return c.json({ error: "Not found" }, 404);
    return c.json({ deck: g.isDm ? deck : play.decksForPlayer([deck], g.userId!)[0] });
  });

  app.post("/campaigns/:id/decks/:did/play", auth, async (c) => {
    const g = gate(c);
    if ("error" in g && g.error) return g.error;
    const body = await c.req.json<any>().catch(() => ({}));
    const deck = play.playCard(db, g.id!, c.req.param("did"), String(body.cardId ?? ""), g.userId!, g.isDm!);
    if (!deck) return c.json({ error: "Not found" }, 404);
    publish(g.id!, { type: "reveal" });
    return c.json({ deck: g.isDm ? deck : play.decksForPlayer([deck], g.userId!)[0] });
  });

  app.get("/campaigns/:id/jukebox", auth, (c) => {
    const g = gate(c, true);
    if ("error" in g && g.error) return g.error;
    return c.json({ tracks: play.listTracks(db, g.id!) });
  });

  app.post("/campaigns/:id/jukebox", auth, async (c) => {
    const g = gate(c, true);
    if ("error" in g && g.error) return g.error;
    const mime = (c.req.header("content-type") ?? "").split(";")[0].trim();
    const ext = mime === "audio/mpeg" ? ".mp3" : mime === "audio/ogg" ? ".ogg" : mime === "audio/wav" || mime === "audio/wave" ? ".wav" : mime === "audio/webm" ? ".webm" : null;
    if (!ext) return c.json({ error: "Send an mp3, ogg, wav, or webm body" }, 400);
    const bytes = Buffer.from(await c.req.arrayBuffer());
    if (!bytes.length || bytes.length > 20 * 1024 * 1024) return c.json({ error: "Audio must be 1 byte to 20 MB" }, 400);
    const fileName = `juke-${randomUUID()}${ext}`;
    fs.writeFileSync(path.join(ensureUploadDir(uploadRoot), fileName), bytes);
    recordUploadOwner(db as any, fileName, { campaignId: g.id, userId: g.userId });
    const name = String(c.req.query("name") || "Track").slice(0, 80);
    return c.json({ track: play.addTrack(db, g.id!, name, fileName) }, 201);
  });

  app.post("/campaigns/:id/jukebox/play", auth, async (c) => {
    const g = gate(c, true);
    if ("error" in g && g.error) return g.error;
    const body = await c.req.json<any>().catch(() => ({}));
    if (body.stop) {
      cue(g.id!, { kind: "jukebox", url: null, loop: false, volume: 0, fadeMs: Number(body.fadeMs) || 400 });
      return c.json({ ok: true });
    }
    const track = play.getTrack(db, g.id!, String(body.trackId ?? ""));
    if (!track) return c.json({ error: "Not found" }, 404);
    const safe = cue(g.id!, { kind: "jukebox", url: track.url, loop: body.loop === true, volume: body.volume ?? 0.8, fadeMs: body.fadeMs ?? 600 });
    return c.json({ cue: safe });
  });

  return app;
}
