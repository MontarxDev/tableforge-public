import os from "node:os";
import { observeCombatCanon } from "../services/canon.js";
import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { and, desc, eq } from "drizzle-orm";
import { rollD20, rollDice, modOf, skillBonus, saveBonus, fmtMod, ABILITY_NAMES, SKILL_ABILITY, glossaryEntry, resolvePortraitUrl, rollMoment, detectCombatMoments, publicCombat, eventForViewer, buildTableDisplay, messageForTableDisplay, tableImageUrl, type RollMode, fxFromCombatDiff } from "@tableforge/shared";
import { emitMoment } from "../services/moments.js";
import { runAutoVictory, setVictoryRegistry, victoryDue } from "../services/auto-victory.js";
import { awardXp } from "../services/progression.js";
import { latestSessionId } from "../services/spellbook.js";
import { getAudioState, setSceneMood } from "../services/audio-state.js";
import { codexFor } from "../services/codex.js";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import type { OllamaClient } from "../ai/ollama.js";
import { campaignMembers, joinCodes, sessions, users } from "../db/schema.js";
import { requireAuth } from "./auth.js";
import { onCombatRound } from "../services/map-timers.js";
import { verifyToken } from "../auth/session-token.js";
import { getCampaign, listCampaignsForUser } from "../services/campaigns.js";
import { getAdventureState } from "../services/adventures.js";
import { summarizeAdventure } from "@tableforge/shared";
import { createSession, getSession } from "../services/sessions.js";
import { appendEvent, listEvents } from "../services/event-log.js";
import { findValidJoinCode, issueJoinCode } from "../services/join-codes.js";
import { saveSheet } from "../services/characters.js";
import { clearCombatConditions } from "@tableforge/shared";
import { assertCanEditCharacter, getCharacter, isCampaignDm, listCharactersForCampaign, updateCharacterHp } from "../services/characters.js";
import { publish, subscribe, messageForViewer, campaignForSession, type RealtimeMessage } from "../services/realtime.js";
import { suggestActions } from "../services/suggest.js";
import { isGuestEmail, listGuestSeats } from "../services/guest-seats.js";
import { getActiveMap, syncCombat, syncPartyTokens } from "../services/battlemap.js";
import { handoutImageUrl, getHandout, showOnTable } from "../services/handouts.js";
import { clearTableReveal, getTableReveal, setTableReveal } from "../services/table-reveal.js";
import { listDecks, tableCards } from "../services/table-play.js";
import { withCombatArt } from "../services/combat-art.js";
import * as combatService from "../services/combat.js";
const restoreCombatState = combatService.restoreCombat;
import { spellbookContext } from "../services/spellbook.js";
import { spellMechanics, weaponAttack, critDamage } from "@tableforge/shared";

const pbForLevel = (level: number) => 2 + Math.floor((Math.max(1, Math.min(20, level)) - 1) / 4);

export function isCampaignMember(db: Db, campaignId: string, userId: string) {
  const campaign = getCampaign(db, campaignId);
  if (!campaign) return false;
  if (campaign.createdBy === userId) return true;
  return !!db
    .select()
    .from(campaignMembers)
    .where(and(eq(campaignMembers.campaignId, campaignId), eq(campaignMembers.userId, userId)))
    .get();
}

/**
 * Running fights survive a host restart: the latest state per campaign is kept in SQLite and put
 * back into the in-memory combat service on boot.
 */
function ensureLiveCombatTable(db: Db) {
  db.$client.exec(`CREATE TABLE IF NOT EXISTS live_combats (campaign_id TEXT PRIMARY KEY, state_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
}
function persistCombat(db: Db, campaignId: string, state: any) {
  try {
    ensureLiveCombatTable(db);
    if (!state || state.status === "ended") db.$client.prepare(`DELETE FROM live_combats WHERE campaign_id = ?`).run(campaignId);
    else db.$client.prepare(`INSERT INTO live_combats (campaign_id, state_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(campaign_id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`).run(campaignId, JSON.stringify(state), new Date().toISOString());
  } catch {
    /* persistence is best-effort */
  }
}
/** Phase 5.1: when a fight ends, combat-only conditions (Prone, Grappled, Dodging, Hidden) fall off every PC sheet. */
function expireCombatConditions(db: Db, prev: any, next: any) {
  if (!next || next.status !== "ended" || (prev && prev.id === next.id && prev.status === "ended")) return;
  for (const c of next.combatants ?? []) {
    if (!c.isPc) continue;
    try {
      const ch = getCharacter(db, c.id);
      if (!ch) continue;
      const { kept, cleared } = clearCombatConditions(ch.sheet.conditions);
      if (cleared.length) saveSheet(db, ch.id, { ...ch.sheet, conditions: kept });
    } catch {
      /* best effort */
    }
  }
}
/** The DM changed a PC's HP on the tracker → mirror it on the character sheet (phones, tokens). */
function syncPcSheetsFromCombat(db: Db, prev: any, next: any) {
  if (!next || next.status === "ended" || !prev || prev.id !== next.id) return;
  for (const c of next.combatants ?? []) {
    if (!c.isPc) continue;
    const before = (prev.combatants ?? []).find((o: any) => o.id === c.id);
    if (!before || before.hp === c.hp) continue;
    try {
      const ch = getCharacter(db, c.id);
      const cur = Number((ch?.sheet as any)?.currentHp);
      if (ch && Number.isFinite(cur) && cur !== c.hp) {
        updateCharacterHp(db, c.id, c.hp - cur);
        publish(ch.campaignId, { type: "character", characterId: ch.id, reason: "hp" });
      }
    } catch {
      /* allies without sheets */
    }
  }
}

/** A PC's sheet HP changed (phone HP ±, rest, AI tool) → mirror it on the running tracker. */
function syncCombatFromSheet(db: Db, campaignId: string, characterId: string) {
  const live = lastCombat.get(campaignId);
  if (!live || live.status === "ended") return;
  const st = combatService.getCombat(live.id);
  const who = st?.combatants.find((c) => c.id === characterId);
  const hp = Number((getCharacter(db, characterId)?.sheet as any)?.currentHp);
  if (!st || !who || !Number.isFinite(hp) || who.hp === hp) return;
  const next = combatService.combatSetHp(st.id, characterId, hp);
  recordCombat(db, campaignId, { ...live, ...next, combatants: next.combatants.map((x) => ({ ...(live.combatants.find((o: any) => o.id === x.id) ?? {}), ...x })) });
}

export function restoreLiveCombats(db: Db) {
  try {
    ensureLiveCombatTable(db);
    const rows = db.$client.prepare(`SELECT campaign_id, state_json FROM live_combats`).all() as Array<{ campaign_id: string; state_json: string }>;
    for (const r of rows) {
      const state = JSON.parse(r.state_json);
      if (!state?.id || state.status === "ended") continue;
      restoreCombatState(state);
      lastCombat.set(r.campaign_id, state);
    }
  } catch {
    /* a corrupt row never blocks startup */
  }
}

/** After a DM undo rewrote live_combats: make the in-memory fight match the database and tell the table. */
export function reloadLiveCombat(db: Db, campaignId: string) {
  try {
    ensureLiveCombatTable(db);
    const row = db.$client.prepare(`SELECT state_json FROM live_combats WHERE campaign_id = ?`).get(campaignId) as { state_json: string } | undefined;
    const prev = lastCombat.get(campaignId);
    let state: any;
    if (row) {
      state = JSON.parse(row.state_json);
      combatService.replaceCombat(state);
    } else {
      if (!prev || prev.status === "ended") return;
      if (combatService.getCombat(prev.id)) combatService.endCombat(prev.id);
      state = { ...prev, status: "ended" };
    }
    lastCombat.set(campaignId, state);
    publish(campaignId, { type: "combat", state });
    try {
      syncCombat(db, campaignId, state);
    } catch {
      /* map best-effort */
    }
  } catch {
    /* best-effort */
  }
}

/** Latest combat state per campaign, captured from combat route responses (fights persist via live_combats). */
const lastCombat = new Map<string, any>();
export function activeCombat(campaignId: string) {
  const s = lastCombat.get(campaignId);
  return s && s.status !== "ended" ? s : null;
}

/**
 * A combat state changed (HTTP route or AI tool): fire moments, remember it, broadcast it and
 * keep the battle map's tokens / active turn in step.
 */
export function recordCombat(db: Db, campaignId: string, raw: any) {
  // Map first (it adopts / places the fight's tokens), then the tracker takes the tokens' art.
  try {
    syncCombat(db, campaignId, raw);
  } catch (e) {
    // The map is best-effort; never fail a combat update because of it.
    if (process.env.TF_DEBUG_MAP) console.warn("battle map sync failed", e);
  }
  const state = withCombatArt(db, campaignId, raw);
  for (const mo of detectCombatMoments(lastCombat.get(campaignId), state)) emitMoment(campaignId, mo);
  persistCombat(db, campaignId, state);
  syncPcSheetsFromCombat(db, lastCombat.get(campaignId), state);
  expireCombatConditions(db, lastCombat.get(campaignId), state);
  // Bestiary: foes fought / defeated (progressive reveal in the journal).
  codexFor(db)?.observeCombat(campaignId, lastCombat.get(campaignId), state);
  // Canon ledger: fight begun, who fell or fled, and the exact end state (Phase 2.1).
  observeCombatCanon(db, campaignId, lastCombat.get(campaignId), state);
  const prev = lastCombat.get(campaignId);
  lastCombat.set(campaignId, state);
  publish(campaignId, { type: "combat", state });
  if (prev && state.round > prev.round) {
    try { onCombatRound(db, campaignId, state.round); } catch { /* map clocks are best-effort */ }
  }
  // Combat punch (Phase 3.4): floating damage / heal numbers and knock-out marks from the HP diff.
  try {
    const fx = fxFromCombatDiff(prev, state);
    if (fx.length) publish(campaignId, { type: "fx", fx });
  } catch {
    /* cosmetic */
  }
  // The last foe just dropped: on an AI-run table the engine ends the fight and pays its XP.
  if (victoryDue(prev, state) && state.id) {
    const combatId = state.id;
    setTimeout(() => {
      try {
        autoVictory(db, campaignId, combatId);
      } catch (e) {
        if (process.env.TF_DEBUG_MAP) console.warn("auto victory failed", e);
      }
    }, 0);
  }
}

/** See services/auto-victory.ts. Exported for tests (they call it directly instead of waiting a tick). */
export function autoVictory(db: Db, campaignId: string, combatId: string) {
  return runAutoVictory(campaignId, combatId, {
    getCampaign: (id) => getCampaign(db, id) as any,
    getCombat: (id) => combatService.getCombat(id),
    endCombat: (id) => combatService.endCombat(id),
    record: (st) => recordCombat(db, campaignId, st),
    sessionId: () => latestSessionId(db, campaignId),
    award: (input) => {
      const out = awardXp(db, campaignId, input);
      publish(campaignId, { type: "character", characterId: null, reason: "xp" } as any);
      return out;
    },
    note: (sid, payload) => appendEvent(db, sid, "dm_world", payload),
    mood: (sid) => {
      const mood = getAudioState(db, campaignId).mood;
      if (mood === "combat" || mood === "boss") setSceneMood(db, campaignId, "victory", "ai", sid, "encounter ended");
    },
  });
}

export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === "IPv4" && !a.internal) out.push(a.address);
    }
  }
  // Prefer private LAN ranges first (what a phone on the same Wi-Fi can reach).
  const rank = (ip: string) => (/^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);
  return out.sort((a, b) => rank(a) - rank(b));
}

/**
 * Realtime fan-out for writes that don't go through the event log: character sheet
 * changes (HP, inventory, conditions, spellbook) and combat state. Registered on /api/*.
 */
export function realtimeMiddleware(db: Db) {
  return async (c: any, next: () => Promise<void>) => {
    await next();
    if (c.req.method === "GET" || c.res.status >= 400) return;
    const p: string = c.req.path;
    try {
      let m = p.match(/^\/api\/characters\/([^/]+)/);
      if (m) {
        const ch = getCharacter(db, m[1]);
        if (ch) {
          publish(ch.campaignId, { type: "character", characterId: ch.id, reason: p.split("/").slice(4).join("/") || "update" });
          syncPartyTokens(db, ch.campaignId);
          syncCombatFromSheet(db, ch.campaignId, ch.id);
        }
        return;
      }
      if ((m = p.match(/^\/api\/campaigns\/([^/]+)\/characters(?:\/pregen|\/import)?$/))) {
        publish(m[1], { type: "character", characterId: null, reason: "created" });
        syncPartyTokens(db, m[1]);
        return;
      }
      if ((m = p.match(/^\/api\/sessions\/([^/]+)\/(combat|chat)$/))) {
        const campaignId = campaignForSession(db, m[1]);
        if (!campaignId) return;
        if (m[2] === "combat") {
          recordCombat(db, campaignId, await c.res.clone().json());
        } else {
          // The AI DM may have changed HP/conditions/inventory through tools.
          publish(campaignId, { type: "character", characterId: null, reason: "dm-turn" });
          syncPartyTokens(db, campaignId);
        }
        return;
      }
      if ((m = p.match(/^\/api\/combat\/([^/]+)\//))) {
        const state = await c.res.clone().json();
        const campaignId = state?.sessionId ? campaignForSession(db, state.sessionId) : null;
        if (campaignId) recordCombat(db, campaignId, state);
      }
    } catch {
      /* realtime is best-effort */
    }
  };
}

export function createTableRoutes(db: Db, registry: CatalogRegistry, sessionSecret: string, ollama: OllamaClient) {
  setVictoryRegistry(registry);
  restoreLiveCombats(db);
  const app = new Hono<{ Variables: { userId: string } }>();
  const auth = requireAuth(sessionSecret);

  app.get("/me", auth, (c) => {
    const u = db.select().from(users).where(eq(users.id, c.get("userId"))).get();
    if (!u) return c.json({ error: "Not found" }, 404);
    return c.json({ id: u.id, email: u.email, displayName: u.displayName, guest: isGuestEmail(u.email) });
  });

  /**
   * Home "Continue" cards: every table you're in with its art, where you left off, when you last
   * played and the latest player-visible recap. Players never see DM prep here.
   */
  app.get("/home", auth, (c) => {
    const userId = c.get("userId");
    const cards = listCampaignsForUser(db, userId).map((camp: any) => {
      const st = getAdventureState(db, camp.id);
      const all = db.select().from(sessions).where(eq(sessions.campaignId, camp.id)).orderBy(desc(sessions.updatedAt)).all();
      let recap: any = null;
      for (const s of all) {
        const r = codexFor(db)?.recapFor(s.id, { isDm: false });
        if (r) {
          recap = { title: r.title, text: String(r.text ?? "").slice(0, 280), artUrl: r.beats?.find((b: any) => b.artUrl)?.artUrl ?? null };
          break;
        }
      }
      const adv = st && !st.adventure.scripted ? summarizeAdventure(st.adventure) : null;
      const scene = st?.sceneId ? st.adventure.scenes.find((x: any) => x.id === st.sceneId) : null;
      const sceneArt = scene && (scene as any).backdrop ? `/api/art/scenes/${(scene as any).backdrop}.webp` : null;
      const party = listCharactersForCampaign(db, camp.id).map((ch: any) => ch.name);
      return {
        id: camp.id,
        name: camp.name,
        catalogId: camp.catalogId,
        isDm: isCampaignDm(db, camp.id, userId),
        adventureTitle: adv?.title ?? (st?.adventure.scripted ? "Tutorial" : null),
        sceneTitle: scene?.title ?? null,
        artUrl: recap?.artUrl ?? sceneArt ?? adv?.coverUrl ?? "/api/art/scenes/campfire-night.webp",
        lastPlayedAt: all[0]?.updatedAt ?? camp.createdAt,
        sessions: all.length,
        party,
        recap,
        summary: String(all[0]?.sceneSummary ?? "").slice(0, 200) || null,
      };
    });
    cards.sort((a: any, b: any) => String(b.lastPlayedAt).localeCompare(String(a.lastPlayedAt)));
    return c.json({ cards });
  });

  /** LAN addresses so the host screen can show a join link a phone on the same Wi-Fi can open. */
  app.get("/lan-info", auth, (c) => c.json({ addresses: lanAddresses(), hostname: os.hostname() }));

  /** Public: what table does this code open? (no secrets — just the name/theme). */
  app.get("/join-preview/:code", (c) => {
    const row = findValidJoinCode(db, c.req.param("code"));
    if (!row) return c.json({ error: "Invalid or expired join code" }, 404);
    const campaign = getCampaign(db, row.campaignId);
    return c.json({
      campaignName: campaign?.name ?? "Table",
      themeId: campaign?.themeId ?? null,
      expiresAt: row.expiresAt,
      seats: campaign ? listGuestSeats(db, campaign.id).map(({ ownerUserId: _o, ...seat }) => seat) : [],
    });
  });

  /** DM: current (or fresh) join code for the QR card. */
  app.post("/campaigns/:id/join-code/current", auth, (c) => {
    const id = c.req.param("id");
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    // Reuse the newest code while it has 2h+ left so the QR on the TV and phones stay in sync.
    const latest = db.select().from(joinCodes).where(eq(joinCodes.campaignId, id)).orderBy(desc(joinCodes.expiresAt)).get();
    if (latest && new Date(latest.expiresAt).getTime() - Date.now() > 2 * 3600_000) return c.json({ code: latest.code, expiresAt: latest.expiresAt });
    return c.json(issueJoinCode(db, id), 201);
  });

  /** Every device at the table shares one live session: reuse the latest active one. */
  app.post("/campaigns/:id/sessions/current", auth, (c) => {
    const id = c.req.param("id");
    const userId = c.get("userId");
    if (!getCampaign(db, id)) return c.json({ error: "Not found" }, 404);
    if (!isCampaignMember(db, id, userId)) return c.json({ error: "Not allowed" }, 403);
    const row = db
      .select()
      .from(sessions)
      .where(and(eq(sessions.campaignId, id), eq(sessions.status, "active")))
      .orderBy(desc(sessions.updatedAt))
      .get();
    const session = row ? getSession(db, row.id)! : createSession(db, id);
    // A fresh session after earlier ones opens with a "Previously on…" recap (prepared in the background).
    if (!row && db.select({ id: sessions.id }).from(sessions).where(eq(sessions.campaignId, id)).all().length > 1) {
      void codexFor(db)?.generateRecap(id, session.id).catch(() => {});
    }
    return c.json({ ...session, isDm: isCampaignDm(db, id, userId) });
  });

  /** Table-screen snapshot: public info only (no inventories, spellbooks, whispers, DM docs). */
  app.get("/campaigns/:id/table-state", auth, (c) => {
    const id = c.req.param("id");
    const campaign = getCampaign(db, id);
    if (!campaign) return c.json({ error: "Not found" }, 404);
    if (!isCampaignMember(db, id, c.get("userId"))) return c.json({ error: "Not allowed" }, 403);
    const party = listCharactersForCampaign(db, id).map(publicCharacter);
    const live = lastCombat.get(id);
    // Exact foe HP is DM-only; ?public=1 asks for the players' view (shared table screen).
    const combat = isCampaignDm(db, id, c.get("userId")) && c.req.query("public") !== "1" ? live : publicCombat(live);
    return c.json({
      campaign: { id: campaign.id, name: campaign.name, themeId: campaign.themeId, catalogId: campaign.catalogId },
      party,
      combat: combat && combat.status !== "ended" ? combat : null,
    });
  });

  /**
   * Dual-screen snapshot. Always the players' view, including when the DM's login opened the
   * TV window. Whitelisted fields only — see buildTableDisplay.
   */
  app.get("/campaigns/:id/table-display", auth, (c) => {
    const id = c.req.param("id");
    const campaign = getCampaign(db, id);
    if (!campaign) return c.json({ error: "Not found" }, 404);
    if (!isCampaignMember(db, id, c.get("userId"))) return c.json({ error: "Not allowed" }, 403);
    const live = lastCombat.get(id);
    const reveal = getTableReveal(db, id);
    return c.json(
      buildTableDisplay({
        campaign: { id: campaign.id, name: campaign.name },
        party: listCharactersForCampaign(db, id),
        combat: live && live.status !== "ended" ? live : null,
        hiddenTokens: getActiveMap(db, id)?.tokens ?? [],
        reveal: reveal ? { kind: reveal.kind, title: reveal.title, imageUrl: reveal.imageUrl, body: reveal.body } : null,
        tableCards: tableCards(listDecks(db, id)),
      }),
    );
  });

  /** DM: put one handout or picture on the table screen, or clear it. */
  app.post("/campaigns/:id/table-reveal", auth, async (c) => {
    const id = c.req.param("id");
    if (!getCampaign(db, id)) return c.json({ error: "Not found" }, 404);
    if (!isCampaignDm(db, id, c.get("userId"))) return c.json({ error: "DM only" }, 403);
    const body = await c.req.json<any>().catch(() => ({}));
    if (body.clear) {
      const cur = getTableReveal(db, id);
      if (cur?.handoutId) {
        try {
          showOnTable(db, cur.handoutId, false, {});
        } catch {
          /* already gone */
        }
      }
      clearTableReveal(db, id);
      publish(id, { type: "reveal" });
      return c.json({ reveal: null });
    }
    if (body.handoutId) {
      const h = getHandout(db, String(body.handoutId));
      if (!h || h.campaignId !== id) return c.json({ error: "Not found" }, 404);
      const next = showOnTable(db, h.id, true, { sessionId: body.sessionId });
      const reveal = {
        kind: "handout" as const,
        title: next.title,
        imageUrl: handoutImageUrl(sessionSecret, next),
        body: next.body || next.item?.text || "",
        handoutId: next.id,
      };
      setTableReveal(db, id, reveal);
      publish(id, { type: "reveal" });
      return c.json({ reveal: { kind: reveal.kind, title: reveal.title, imageUrl: reveal.imageUrl, body: reveal.body || null } });
    }
    const imageUrl = tableImageUrl(body.imageUrl);
    if (!imageUrl) return c.json({ error: "imageUrl must be a local /api/ image" }, 400);
    const title = String(body.title ?? "Art").replace(/\s+/g, " ").trim().slice(0, 120) || "Art";
    setTableReveal(db, id, { kind: "image", title, imageUrl, body: null, handoutId: null });
    publish(id, { type: "reveal" });
    return c.json({ reveal: { kind: "image", title, imageUrl, body: null } });
  });

  /**
   * Server-Sent Events stream for one campaign. The client reads it over POST with the token in
   * the Authorization header: Cloudflare quick tunnels (remote play) buffer GET event streams until
   * they close, but stream POST responses. GET stays for EventSource (token in the query string).
   */
  const streamCampaign = async (c: Context) => {
    const token = c.req.query("token") ?? (c.req.header("authorization") ?? "").replace(/^Bearer\s+/i, "");
    let userId: string;
    try {
      userId = verifyToken(token, sessionSecret).userId;
    } catch {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const id = c.req.param("id") ?? "";
    if (!getCampaign(db, id)) return c.json({ error: "Not found" }, 404);
    if (!isCampaignMember(db, id, userId)) return c.json({ error: "Not allowed" }, 403);
    const viewer = { userId, isDm: isCampaignDm(db, id, userId) };
    // display=1 is the TV window. The DM's token still only receives refetch pokes, never the private payload.
    const display = c.req.query("display") === "1";
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      const queue: RealtimeMessage[] = [];
      let wake: (() => void) | null = null;
      const unsub = subscribe(id, (raw) => {
        const msg = display ? (messageForTableDisplay(raw) as RealtimeMessage | null) : messageForViewer(raw, viewer);
        if (!msg) return;
        queue.push(msg);
        wake?.();
      });
      let open = true;
      stream.onAbort(() => {
        open = false;
        unsub();
        wake?.();
      });
      await stream.writeSSE({ event: "hello", data: JSON.stringify({ type: "hello", campaignId: id, at: new Date().toISOString() }) });
      while (open) {
        while (queue.length && open) {
          const msg = queue.shift()!;
          try {
            await stream.writeSSE({ event: msg.type, data: JSON.stringify(msg) });
          } catch {
            open = false;
          }
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, 20000);
        });
        wake = null;
        if (open && !queue.length) await stream.writeSSE({ event: "ping", data: "{}" }).catch(() => (open = false));
      }
      unsub();
    });
  };
  app.get("/campaigns/:id/stream", streamCampaign);
  app.post("/campaigns/:id/stream", streamCampaign);

  /**
   * Server-side rolls so every screen sees the same result. For checks/saves/skills the
   * modifier comes from the sheet (not the client); Advantage/Disadvantage roll 2d20.
   */
  app.post("/sessions/:id/roll", auth, async (c) => {
    const userId = c.get("userId");
    const session = getSession(db, c.req.param("id"));
    if (!session) return c.json({ error: "Session not found" }, 404);
    if (!isCampaignMember(db, session.campaignId, userId)) return c.json({ error: "Not allowed" }, 403);
    const body = await c.req.json<{
      kind?: "check" | "save" | "skill" | "initiative" | "dice" | "spell_attack" | "spell_damage" | "weapon_attack" | "weapon_damage";
      spell?: string;
      weapon?: string;
      crit?: boolean;
      castLevel?: number;
      ability?: string;
      skill?: string;
      expr?: string;
      mode?: RollMode;
      characterId?: string;
      label?: string;
      /** "dm" — result only for the DM. "self" — the roller and the DM. */
      audience?: "dm" | "self";
    }>();
    const kind = body.kind ?? "dice";
    const mode: RollMode = body.mode === "advantage" || body.mode === "disadvantage" ? body.mode : "normal";
    let ch = body.characterId ? getCharacter(db, body.characterId) : null;
    if (ch && ch.campaignId !== session.campaignId) ch = null;
    if (ch && ch.ownerUserId !== userId && !isCampaignDm(db, session.campaignId, userId)) return c.json({ error: "Not allowed" }, 403);
    const who = ch?.name ?? (db.select().from(users).where(eq(users.id, userId)).get()?.displayName || "Someone");
    let label = "";
    let result: any;
    try {
      if (kind === "dice") {
        const expr = String(body.expr ?? "1d20").replace(/\s+/g, "");
        label = body.label?.slice(0, 60) || expr;
        const d20 = expr.match(/^1d20([+-]\d+)?$/i);
        if (d20 && mode !== "normal") {
          const mod = Number(d20[1] ?? 0);
          const r = rollD20(mod, mode);
          result = { expr, rolls: r.dice, dice: r.dice, kept: r.kept, modifier: mod, total: r.total, mode, nat20: r.nat20, nat1: r.nat1 };
        } else {
          const r = rollDice(expr);
          const nat = /^1d20/i.test(expr) ? r.rolls[0] : null;
          result = { ...r, dice: r.rolls, nat20: nat === 20, nat1: nat === 1 };
        }
      } else {
        if (!ch) return c.json({ error: "characterId required for this roll" }, 400);
        const s = ch.sheet as any;
        let mod = 0;
        if (kind === "skill") {
          const skill = Object.keys(SKILL_ABILITY).find((k) => k.toLowerCase() === String(body.skill ?? "").toLowerCase());
          if (!skill) return c.json({ error: "Unknown skill" }, 400);
          const sb = skillBonus(s, skill);
          mod = sb.bonus;
          label = `${skill} check`;
        } else if (kind === "save") {
          const ab = String(body.ability ?? "").toLowerCase();
          if (!ABILITY_NAMES[ab]) return c.json({ error: "Unknown ability" }, 400);
          const cls = registry.get(ch.catalogId).index.get(`class:${s.classSlug}`) as any;
          mod = saveBonus(s, ab, cls?.data?.savingThrows ?? []).bonus;
          label = `${ABILITY_NAMES[ab]} saving throw`;
        } else if (kind === "spell_attack" || kind === "spell_damage") {
          // Spell attack bonus / damage dice come from the server's spellcasting profile, not the client.
          const sb = spellbookContext(registry, ch as any);
          const spell = sb.spells.get(String(body.spell ?? ""));
          if (!spell) return c.json({ error: "Unknown spell" }, 400);
          const lvl = Number(spell.data?.level ?? 0);
          const castLevel = Math.max(lvl, Math.min(9, Number(body.castLevel) || lvl));
          const m = spellMechanics(spell, castLevel, { level: s.level ?? 1, abilityMod: sb.profile.attackBonus != null ? sb.profile.attackBonus - pbForLevel(s.level ?? 1) : 0 });
          if (kind === "spell_damage") {
            const dmg = String(m.damage ?? m.heal ?? "").replace(/\s+/g, "").replace(/\+mod$/i, "");
            if (!/^\d+d\d+([+-]\d+)?$/i.test(dmg)) return c.json({ error: `${spell.name} has no damage dice to roll` }, 400);
            const r = rollDice(dmg);
            label = `${spell.name} ${m.heal && !m.damage ? "healing" : `damage${m.damageType ? ` (${m.damageType})` : ""}`}`;
            result = { ...r, dice: r.rolls, nat20: false, nat1: false, spell: spell.slug };
            const text = `${who} rolls ${label}: ${result.total} [${result.dice.join(", ")}]`;
            const secretAudience = body.audience === "dm" || body.audience === "self" ? body.audience : null;
            if (secretAudience) {
              const ev = appendEvent(db, session.id, "dm_secret_roll", { userId, characterId: ch.id, characterName: who, kind, label, text, audience: secretAudience, ...result });
              if (secretAudience === "dm" && !isCampaignDm(db, session.campaignId, userId)) return c.json({ secret: true, text: `${who} rolls in secret` }, 201);
              return c.json({ event: ev, roll: result, text, secret: true }, 201);
            }
            const ev = appendEvent(db, session.id, "roll", { userId, characterId: ch.id, characterName: who, kind, label, text, ...result });
            return c.json({ event: ev, roll: result, text }, 201);
          }
          if (sb.profile.attackBonus == null) return c.json({ error: "This character has no spell attack" }, 400);
          mod = sb.profile.attackBonus;
          label = `${spell.name} spell attack`;
        } else if (kind === "weapon_attack" || kind === "weapon_damage") {
          // Weapon from the character's own pack; bonus / dice from SRD data + the sheet, not the client.
          const atk = weaponFor(ch, String(body.weapon ?? ""));
          if (!atk) return c.json({ error: "No such weapon in your pack" }, 400);
          if (kind === "weapon_damage") {
            const expr = body.crit ? critDamage(atk.damage) : atk.damage;
            const r = rollDice(expr);
            label = `${atk.name} damage${atk.damageType ? ` (${atk.damageType})` : ""}${body.crit ? " — critical" : ""}`;
            result = { ...r, expr, dice: r.rolls, nat20: false, nat1: false, weapon: atk.slug };
            const text = `${who} rolls ${label}: ${result.total} [${result.dice.join(", ")}]`;
            const secretAudience = body.audience === "dm" || body.audience === "self" ? body.audience : null;
            if (secretAudience) {
              const ev = appendEvent(db, session.id, "dm_secret_roll", { userId, characterId: ch.id, characterName: who, kind, label, text, audience: secretAudience, ...result });
              if (secretAudience === "dm" && !isCampaignDm(db, session.campaignId, userId)) return c.json({ secret: true, text: `${who} rolls in secret` }, 201);
              return c.json({ event: ev, roll: result, text, secret: true }, 201);
            }
            const ev = appendEvent(db, session.id, "roll", { userId, characterId: ch.id, characterName: who, kind, label, text, ...result });
            return c.json({ event: ev, roll: result, text }, 201);
          }
          mod = atk.attackBonus;
          label = `${atk.name} attack`;
        } else if (kind === "initiative") {
          mod = modOf(s.abilities?.dex);
          label = "Initiative";
        } else {
          const ab = String(body.ability ?? "").toLowerCase();
          if (!ABILITY_NAMES[ab]) return c.json({ error: "Unknown ability" }, 400);
          mod = modOf(s.abilities?.[ab]);
          label = `${ABILITY_NAMES[ab]} check`;
        }
        const r = rollD20(mod, mode);
        result = { expr: `1d20${mod ? fmtMod(mod) : ""}`, rolls: r.dice, dice: r.dice, kept: r.kept, modifier: mod, total: r.total, mode, nat20: r.nat20, nat1: r.nat1 };
      }
    } catch (e: any) {
      return c.json({ error: e.message ?? "Bad roll" }, 400);
    }
    const modeTxt = result.mode && result.mode !== "normal" ? ` with ${result.mode === "advantage" ? "Advantage" : "Disadvantage"}` : "";
    const diceTxt = result.dice.length > 1 && kind !== "dice" ? ` [${result.dice.join(", ")}]` : kind === "dice" ? ` [${result.dice.join(", ")}]` : "";
    const flair = result.nat20 ? " — natural 20!" : result.nat1 ? " — natural 1" : "";
    const text = `${who} rolls ${label}${modeTxt}: ${result.total}${diceTxt}${flair}`;
    const secretAudience = body.audience === "dm" || body.audience === "self" ? body.audience : null;
    if (secretAudience) {
      const ev = appendEvent(db, session.id, "dm_secret_roll", { userId, characterId: ch?.id ?? null, characterName: who, kind, label, text, audience: secretAudience, ...result });
      if (secretAudience === "dm" && !isCampaignDm(db, session.campaignId, userId)) return c.json({ secret: true, text: `${who} rolls in secret` }, 201);
      return c.json({ event: ev, roll: result, text, secret: true }, 201);
    }
    const ev = appendEvent(db, session.id, "roll", { userId, characterId: ch?.id ?? null, characterName: who, kind, label, text, ...result });
    const moment = rollMoment({ nat20: result.nat20, nat1: result.nat1, who, label, kind, characterId: ch?.id ?? null, portraitUrl: ch ? resolvePortraitUrl(ch.sheet as any) : null });
    if (moment) emitMoment(session.campaignId, moment);
    return c.json({ event: ev, roll: result, text }, 201);
  });

  /** Weapon attacks from the character's pack (Sheet → Attacks). */
  const weaponFor = (ch: any, slug: string) => {
    const s = ch.sheet as any;
    if (!(s.inventory ?? []).some((i: any) => i.slug === slug)) return null;
    const { index } = registry.get(ch.catalogId);
    const item = index.get(`item:${slug}`) as any;
    if (!item) return null;
    const cls = index.get(`class:${s.classSlug}`) as any;
    return weaponAttack(s, { slug: item.slug, name: item.name, data: item.data }, cls?.data?.proficiencies ?? []);
  };
  app.get("/characters/:id/attacks", auth, (c) => {
    const ch = getCharacter(db, c.req.param("id"));
    if (!ch) return c.json({ error: "Not found" }, 404);
    if (ch.ownerUserId !== c.get("userId") && !isCampaignDm(db, ch.campaignId, c.get("userId"))) return c.json({ error: "Not allowed" }, 403);
    const seen = new Set<string>();
    const attacks = ((ch.sheet as any).inventory ?? [])
      .filter((i: any) => !seen.has(i.slug) && seen.add(i.slug))
      .map((i: any) => weaponFor(ch, i.slug))
      .filter(Boolean);
    return c.json({ attacks });
  });

  /** Quick damage/heal from the phone sheet; logged so the table and the AI DM see it. */
  app.post("/characters/:id/hp-adjust", auth, async (c) => {
    const userId = c.get("userId");
    const body = await c.req.json<{ amount?: number; kind?: "damage" | "heal"; sessionId?: string }>();
    const amount = Math.floor(Number(body.amount));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 999) return c.json({ error: "amount must be 1–999" }, 400);
    const kind = body.kind === "heal" ? "heal" : "damage";
    try {
      assertCanEditCharacter(db, c.req.param("id"), userId);
      const before = getCharacter(db, c.req.param("id"))!;
      const sheet = updateCharacterHp(db, before.id, kind === "heal" ? amount : -amount);
      const sid = body.sessionId && getSession(db, body.sessionId)?.campaignId === before.campaignId ? body.sessionId : null;
      const text =
        kind === "heal"
          ? `${before.name} heals ${amount} (HP ${sheet.currentHp}/${sheet.maxHp})`
          : `${before.name} takes ${amount} damage (HP ${sheet.currentHp}/${sheet.maxHp})${sheet.currentHp === 0 ? " — down!" : ""}`;
      if (sid) appendEvent(db, sid, "hp_change", { characterId: before.id, delta: kind === "heal" ? amount : -amount, text, byUserId: userId });
      return c.json({ sheet, text });
    } catch (e: any) {
      const msg = e?.message ?? "Failed";
      return c.json({ error: msg }, msg === "Not allowed" ? 403 : msg === "Character not found" ? 404 : 400);
    }
  });

  /**
   * "I'm stuck": 2–3 suggested actions for this character in this scene. Suggestions are
   * returned as chips for the player to choose from; nothing is sent to the DM or logged.
   */
  app.post("/sessions/:id/suggest", auth, async (c) => {
    const userId = c.get("userId");
    const session = getSession(db, c.req.param("id"));
    if (!session) return c.json({ error: "Session not found" }, 404);
    if (!isCampaignMember(db, session.campaignId, userId)) return c.json({ error: "Not allowed" }, 403);
    const body = await c.req.json<{ characterId?: string }>().catch(() => ({}) as { characterId?: string });
    const chars = listCharactersForCampaign(db, session.campaignId);
    const ch = chars.find((x) => x.id === body.characterId && (x.ownerUserId === userId || isCampaignDm(db, session.campaignId, userId))) ?? chars.find((x) => x.ownerUserId === userId) ?? null;
    // The suggestion model only gets what this player could know (no DM-only events or foe HP).
    const viewer = { userId, isDm: isCampaignDm(db, session.campaignId, userId) };
    const events = listEvents(db, session.id)
      .map((ev) => eventForViewer(ev as any, viewer))
      .filter(Boolean) as ReturnType<typeof listEvents>;
    const fight = activeCombat(session.campaignId);
    const campaign = getCampaign(db, session.campaignId);
    const edition = campaign?.catalogId?.includes("srd521") ? "2024" : "2014";
    const out = await suggestActions({ registry, ollama, session, character: ch, events, combat: viewer.isDm ? fight : publicCombat(fight), edition });
    return c.json(out);
  });

  /**
   * Rule help: official SRD text for a term. kind=rule resolves glossary entries by title
   * (SRD 5.2.1 has a Rules Glossary), falling back to rules search (SRD 5.1).
   */
  app.get("/catalogs/:id/term", async (c) => {
    const catalogId = c.req.param("id");
    const kind = c.req.query("kind") ?? "rule";
    const key = (c.req.query("key") ?? "").trim();
    if (!key) return c.json({ error: "key required" }, 400);
    try {
      const cat = registry.get(catalogId);
      if (kind === "condition" || kind === "spell" || kind === "item") {
        const e = cat.index.get(`${kind}:${key}`) as any;
        if (!e) return c.json({ error: "Not found" }, 404);
        const page = e.data?.page;
        return c.json({
          kind,
          key,
          title: e.name,
          text: e.textMarkdown ?? "",
          cite: `${e.data?.source ?? cat.manifest.display_name}${page ? ` p.${page}` : ""}`,
          data: kind === "spell" ? pick(e.data, ["level", "school", "castingTime", "range", "duration", "components", "concentration", "ritual"]) : kind === "item" ? pick(e.data, ["category", "cost", "weight", "damage", "damageType", "properties", "baseAc"]) : {},
          short: kind === "condition" ? glossaryEntry(e.name)?.short ?? null : null,
        });
      }
      if (kind === "monster") {
        const e = cat.index.get(`monster:${key}`) as any;
        if (!e) return c.json({ error: "Not found" }, 404);
        const page = e.data?.page;
        return c.json({ kind, key, title: e.name, text: e.textMarkdown ?? "", cite: `${e.data?.source ?? cat.manifest.display_name}${page ? ` p.${page}` : ""}`, data: pick(e.data, ["ac", "hp", "cr", "speed"]), short: null });
      }
      const rules = registry.rules(catalogId);
      // Exact rules chunk (citations under DM replies carry the chunk id).
      const byId = rules.get(key);
      if (byId) return c.json({ kind: "rule", key, title: byId.title.replace(/\s*\[[^\]]*\]\s*$/, ""), text: byId.text, cite: byId.cite, short: glossaryEntry(byId.title.replace(/\s*\[[^\]]*\]\s*$/, ""))?.short ?? null });
      const g = glossaryEntry(key);
      const want = norm(g?.ruleTitle ?? g?.term ?? key);
      const titled = rules.chunks.filter((ch) => norm(ch.title) === want || norm(lastPath(ch.section)) === want);
      titled.sort((a, b) => glossRank(a.section) - glossRank(b.section));
      let hit = titled[0] ?? null;
      if (!hit) hit = (await rules.search(g?.term ?? key, 1))[0] ?? null;
      if (!hit) return c.json({ error: "No SRD text found" }, 404);
      return c.json({ kind: "rule", key, title: g?.term ?? lastPath(hit.section) ?? key, text: hit.text, cite: hit.cite, short: g?.short ?? null });
    } catch (e: any) {
      return c.json({ error: e.message ?? "Not found" }, 404);
    }
  });

  return app;
}

function pick(o: any, keys: string[]) {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (o?.[k] !== undefined && o?.[k] !== null) out[k] = o[k];
  return out;
}
const norm = (s: string) => s.toLowerCase().replace(/\s*\[[^\]]*\]\s*/g, "").replace(/[^a-z0-9 ]/g, "").trim();
const lastPath = (section: string) => section.split(" > ").pop() ?? section;
const glossRank = (section: string) => (section.startsWith("Rules Glossary") ? 0 : section.startsWith("Appendix A") ? 1 : 2);

/** Public view of a PC for the shared table screen: no inventory, gold, spells, or exact sheet. */
export function publicCharacter(ch: { id: string; name: string; ownerUserId: string; sheet: any }) {
  const s = ch.sheet ?? {};
  const ratio = s.maxHp ? s.currentHp / s.maxHp : 1;
  return {
    id: ch.id,
    name: ch.name,
    classSlug: s.classSlug,
    level: s.level,
    /** Uploaded portrait wins; else the species×class default art. */
    portraitUrl: resolvePortraitUrl({ portraitUrl: s.portraitUrl, speciesSlug: s.speciesSlug, raceSlug: s.raceSlug, classSlug: s.classSlug }),
    speciesSlug: s.speciesSlug ?? s.raceSlug ?? null,
    conditions: s.conditions ?? [],
    status: s.currentHp <= 0 ? "down" : ratio <= 0.5 ? "bloodied" : "healthy",
    concentration: s.spellbook?.concentration?.name ?? null,
  };
}
