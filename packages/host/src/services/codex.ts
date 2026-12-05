import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  NPC_STYLE_PROMPT,
  baseCreatureName,
  codexKey,
  clampDisposition,
  dispositionLabel,
  findEntities,
  getEntity,
  parseDisposition,
  parseRecapJson,
  pickNpcPortrait,
  playerCodexView,
  recapPlainText,
  templateRecap,
  auditRecapBeats,
  ledgerRecapBeats,
  type CodexEntry,
  type CodexKind,
  type CreatureStats,
  type JournalNote,
  type QuestObjective,
  type QuestStatus,
  type RecapBeat,
  type SceneArt,
  type SessionRecap,
  isPlaceholderName,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import type { OllamaClient } from "../ai/ollama.js";
import type { ImageGenClient } from "./image-gen.js";
import { publish } from "./realtime.js";
import { emitMoment } from "./moments.js";
import { appendEvent, listEvents } from "./event-log.js";
import { getCampaign } from "./campaigns.js";
import { tableCanon } from "./canon.js";
import { getAdventureState, scrubSecretLeaks } from "./adventures.js";
import { listCharactersForCampaign } from "./characters.js";
import { monsterArtFor, defaultArtRoot } from "./art.js";

/**
 * NPCs + journal/codex + session recaps.
 *
 * Entries live in SQLite (codex_entries, journal_notes, session_recaps — created on demand so
 * this module is self-contained). The DM sees everything; players get playerCodexView()
 * (hidden entries removed, DM secrets stripped, creature stats revealed progressively).
 * Clients are told "something changed" over SSE and refetch with their own visibility, so DM
 * secrets never ride the shared stream.
 *
 * NPC portraits: painted in the background (grok-imagine, 3:4 bust) when an image API is
 * configured and the per-session budget allows; otherwise the closest committed generic bust
 * or species × class portrait. DM uploads always win.
 */

export type CodexViewer = { userId: string; isDm: boolean };
export type CodexSettings = { npcPortraits: boolean; maxNpcPortraitsPerSession: number; recapReview: boolean };
export const DEFAULT_CODEX_SETTINGS: CodexSettings = {
  npcPortraits: true,
  /** New recaps are DM-only drafts until the DM plays them (lets them fix a beat first). */
  recapReview: true,
  maxNpcPortraitsPerSession: Math.max(0, Number(process.env.TF_NPC_MAX_PER_SESSION ?? 8) || 8),
};
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

const clean = (s: unknown, max = 600) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const cleanMultiline = (s: unknown, max = 4000) => String(s ?? "").replace(/\r/g, "").trim().slice(0, max);

async function portraitWebp(buf: Buffer): Promise<{ data: Buffer; ext: string }> {
  try {
    const mod = "sharp";
    const sharp = (await import(mod)).default as any;
    const data: Buffer = await sharp(buf).rotate().resize(768, 1024, { fit: "cover", position: "attention" }).webp({ quality: 84 }).toBuffer();
    return { data, ext: "webp" };
  } catch {
    const ext = buf[0] === 0x89 && buf[1] === 0x50 ? "png" : buf.slice(8, 12).toString() === "WEBP" ? "webp" : "jpg";
    return { data: buf, ext };
  }
}

function mimeFor(file: string) {
  const ext = path.extname(file).toLowerCase();
  return ext === ".webp" ? "image/webp" : ext === ".png" ? "image/png" : ext === ".gif" ? "image/gif" : "image/jpeg";
}

type Row = { id: string; campaign_id: string; kind: string; key: string; title: string; data_json: string; hidden: number; created_at: string; updated_at: string };

export type IntroduceNpcInput = {
  name: string;
  species?: string;
  role?: string;
  description?: string;
  location?: string;
  disposition?: unknown;
  important?: boolean;
  secret?: string;
  notes?: string;
  hidden?: boolean;
  /** update_npc: the NPC's real name came out — rename (the old name becomes an alias). */
  newName?: string;
  /** Extra names the party knows them by. */
  aliases?: string[];
};

export type JournalUpdateInput = {
  kind: CodexKind;
  title: string;
  summary?: string;
  notes?: string;
  status?: QuestStatus;
  objectives?: Array<string | { text: string; done?: boolean; hidden?: boolean }>;
  completeObjectives?: string[];
  learned?: string;
  secret?: string;
  hidden?: boolean;
  giver?: string;
  rarity?: string;
  holder?: string;
  knowledge?: number;
  artUrl?: string | null;
};

export function createCodexService(opts: {
  db: Db;
  uploadRoot: string;
  imageGen?: ImageGenClient | null | (() => ImageGenClient | null);
  registry?: CatalogRegistry;
  ollama?: OllamaClient;
  artRoot?: string;
}) {
  const { db } = opts;
  const sql = db.$client;
  const resolveImageGen = (): ImageGenClient | null => {
    const g = opts.imageGen;
    if (typeof g === "function") return g();
    return g ?? null;
  };
  const artRoot = opts.artRoot ?? defaultArtRoot();
  const pendingJobs = new Set<Promise<unknown>>();
  const recapInflight = new Map<string, Promise<SessionRecap>>();

  sql.exec(`
    CREATE TABLE IF NOT EXISTS codex_entries (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      key TEXT NOT NULL,
      title TEXT NOT NULL,
      data_json TEXT NOT NULL,
      hidden INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (campaign_id, kind, key)
    );
    CREATE TABLE IF NOT EXISTS journal_notes (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      entry_id TEXT,
      user_id TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS session_recaps (
      session_id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      recap_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS codex_settings (
      campaign_id TEXT PRIMARY KEY,
      settings_json TEXT NOT NULL,
      budget_json TEXT NOT NULL DEFAULT '{}'
    );
  `);

  const q = {
    byKey: sql.prepare("SELECT * FROM codex_entries WHERE campaign_id = ? AND kind = ? AND key = ?"),
    byId: sql.prepare("SELECT * FROM codex_entries WHERE campaign_id = ? AND id = ?"),
    list: sql.prepare("SELECT * FROM codex_entries WHERE campaign_id = ? ORDER BY updated_at DESC"),
    insert: sql.prepare("INSERT INTO codex_entries (id, campaign_id, kind, key, title, data_json, hidden, created_at, updated_at) VALUES (@id, @campaign_id, @kind, @key, @title, @data_json, @hidden, @created_at, @updated_at)"),
    update: sql.prepare("UPDATE codex_entries SET title = @title, data_json = @data_json, hidden = @hidden, updated_at = @updated_at WHERE id = @id"),
    del: sql.prepare("DELETE FROM codex_entries WHERE campaign_id = ? AND id = ?"),
    notesFor: sql.prepare("SELECT * FROM journal_notes WHERE campaign_id = ? AND user_id = ? ORDER BY created_at ASC"),
    noteById: sql.prepare("SELECT * FROM journal_notes WHERE id = ?"),
    noteInsert: sql.prepare("INSERT INTO journal_notes (id, campaign_id, entry_id, user_id, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"),
    noteUpdate: sql.prepare("UPDATE journal_notes SET text = ?, updated_at = ? WHERE id = ?"),
    noteDel: sql.prepare("DELETE FROM journal_notes WHERE id = ?"),
    recapGet: sql.prepare("SELECT * FROM session_recaps WHERE session_id = ?"),
    recapPut: sql.prepare("INSERT OR REPLACE INTO session_recaps (session_id, campaign_id, recap_json, created_at) VALUES (?, ?, ?, ?)"),
    settingsGet: sql.prepare("SELECT * FROM codex_settings WHERE campaign_id = ?"),
    settingsPut: sql.prepare("INSERT OR REPLACE INTO codex_settings (campaign_id, settings_json, budget_json) VALUES (?, ?, ?)"),
    sessionsFor: sql.prepare("SELECT id, status, created_at FROM sessions WHERE campaign_id = ? ORDER BY created_at ASC"),
    npcs: sql.prepare("SELECT * FROM codex_entries WHERE campaign_id = ? AND kind = 'npc'"),
    rekey: sql.prepare("UPDATE codex_entries SET key = ?, title = ? WHERE id = ?"),
    notesMove: sql.prepare("UPDATE journal_notes SET entry_id = ? WHERE entry_id = ?"),
  };

  function rowToEntry(r: Row): CodexEntry {
    const d = JSON.parse(r.data_json);
    return { ...d, id: r.id, campaignId: r.campaign_id, kind: r.kind as CodexKind, key: r.key, title: r.title, hidden: Boolean(r.hidden), createdAt: r.created_at, updatedAt: r.updated_at };
  }
  function save(e: CodexEntry, isNew: boolean) {
    const { id, campaignId, kind, key, title, hidden, createdAt, updatedAt, ...data } = e;
    const row = { id, campaign_id: campaignId, kind, key, title, data_json: JSON.stringify(data), hidden: hidden ? 1 : 0, created_at: createdAt, updated_at: updatedAt };
    if (isNew) q.insert.run(row);
    else q.update.run(row);
  }
  function changed(campaignId: string, e: CodexEntry | { id: string; kind: CodexKind }, action: "upsert" | "delete" = "upsert") {
    // Only ids go over the shared stream; clients refetch with their own visibility.
    publish(campaignId, { type: "codex", entryId: e.id, kind: e.kind, action });
  }
  function logEvent(sessionId: string | null | undefined, e: CodexEntry, type: string, extra: Record<string, unknown> = {}) {
    if (!sessionId || e.hidden) return;
    try {
      appendEvent(db, sessionId, "codex_event", {
        type,
        entryId: e.id,
        title: e.title,
        summary: e.summary,
        artUrl: e.artUrl ?? null,
        role: e.npc?.role,
        status: e.quest?.status,
        holder: e.item?.holder,
        text: codexEventText(type, e),
        ...extra,
      });
    } catch {
      /* session may be gone (tests) */
    }
  }
  function codexEventText(type: string, e: CodexEntry) {
    switch (type) {
      case "npc":
        return `Met ${e.title}${e.npc?.role ? `, ${e.npc.role}` : ""}.`;
      case "place":
        return `Arrived at ${e.title}.`;
      case "creature":
        return `Encountered ${e.title}.`;
      case "creature-defeated":
        return `Defeated ${e.title}.`;
      case "quest":
        return e.quest?.status === "completed" ? `Quest completed: ${e.title}.` : e.quest?.status === "failed" ? `Quest failed: ${e.title}.` : `Quest: ${e.title}.`;
      case "item":
        return `Item of note: ${e.title}.`;
      default:
        return `Journal: ${e.title}.`;
    }
  }

  function getByKey(campaignId: string, kind: CodexKind, key: string) {
    const r = q.byKey.get(campaignId, kind, key) as Row | undefined;
    return r ? rowToEntry(r) : null;
  }
  /** NPC by name, npc id or any alias. */
  function findNpcAny(campaignId: string, name: string): CodexEntry | null {
    const key = codexKey(name);
    const direct = getByKey(campaignId, "npc", key);
    if (direct) return direct;
    for (const r of q.npcs.all(campaignId) as Row[]) {
      const e = rowToEntry(r);
      if (e.npc?.npcId === key || (e.npc?.aliases ?? []).some((a) => codexKey(a) === key)) return e;
    }
    return null;
  }
  function addAliases(e: CodexEntry, names: Array<string | undefined | null>) {
    if (!e.npc) return;
    const keys = new Set([codexKey(e.title)]);
    const out = [...(e.npc.aliases ?? [])];
    for (const a of out) keys.add(codexKey(a));
    for (const raw of names) {
      const a = clean(raw, 80);
      if (!a || keys.has(codexKey(a))) continue;
      keys.add(codexKey(a));
      out.push(a);
    }
    e.npc.aliases = out.slice(-8);
    if (!e.npc.aliases.length) delete e.npc.aliases;
  }
  /** Rename in place: new title/key; the old name becomes an alias. */
  function renameEntry(e: CodexEntry, newName: string) {
    const old = e.title;
    const name = clean(newName, 120);
    if (!name || codexKey(name) === codexKey(old)) return false;
    e.title = name;
    e.key = codexKey(name);
    if (e.npc?.aliases) e.npc.aliases = e.npc.aliases.filter((a) => codexKey(a) !== e.key);
    addAliases(e, [old]);
    q.rekey.run(e.key, e.title, e.id);
    return true;
  }
  function logOutcome(sessionId: string | null | undefined, result: string, text: string, c: any, combatId: string) {
    if (!sessionId) return;
    try {
      const art = c && !c.isPc ? c.artUrl || monsterArtFor({ monsterSlug: c.monsterSlug ?? "", creatureType: c.creatureType ?? "", name: c.name }, artRoot) : null;
      appendEvent(db, sessionId, "combat_outcome", { combatId, result, name: c?.name ?? null, isPc: Boolean(c?.isPc), title: c?.name ?? "The fight", text, artUrl: art });
    } catch {
      /* session may be gone */
    }
  }
  function getById(campaignId: string, id: string) {
    const r = q.byId.get(campaignId, id) as Row | undefined;
    return r ? rowToEntry(r) : null;
  }
  function newEntry(campaignId: string, kind: CodexKind, title: string, sessionId?: string | null, key?: string): CodexEntry {
    const now = new Date().toISOString();
    return { id: randomUUID(), campaignId, kind, key: key ?? codexKey(title), title: clean(title, 120), summary: "", hidden: false, firstSessionId: sessionId ?? null, createdAt: now, updatedAt: now };
  }
  function touch(e: CodexEntry) {
    e.updatedAt = new Date().toISOString();
  }
  function appendText(prev: string | undefined, add: string | undefined, max = 4000) {
    const a = cleanMultiline(add, 1200);
    if (!a) return prev;
    // Skip restatements (the DM often re-sends the same note with tiny casing/punctuation changes).
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (prev && norm(prev).includes(norm(a))) return prev;
    return (prev ? `${prev}\n${a}` : a).slice(-max);
  }

  /* ---------------- settings & budget ---------------- */
  function settingsRow(campaignId: string) {
    const r = q.settingsGet.get(campaignId) as { settings_json: string; budget_json: string } | undefined;
    return {
      settings: { ...DEFAULT_CODEX_SETTINGS, ...(r ? JSON.parse(r.settings_json) : {}) } as CodexSettings,
      budget: (r ? JSON.parse(r.budget_json || "{}") : {}) as Record<string, number>,
    };
  }
  function saveSettings(campaignId: string, settings: CodexSettings, budget: Record<string, number>) {
    q.settingsPut.run(campaignId, JSON.stringify(settings), JSON.stringify(budget));
  }
  function takeBudget(campaignId: string, sessionId: string | null | undefined): boolean {
    const { settings, budget } = settingsRow(campaignId);
    if (!settings.npcPortraits) return false;
    const k = sessionId || "no-session";
    if ((budget[k] ?? 0) >= settings.maxNpcPortraitsPerSession) return false;
    budget[k] = (budget[k] ?? 0) + 1;
    saveSettings(campaignId, settings, budget);
    return true;
  }
  function refundBudget(campaignId: string, sessionId: string | null | undefined) {
    const { settings, budget } = settingsRow(campaignId);
    const k = sessionId || "no-session";
    budget[k] = Math.max(0, (budget[k] ?? 1) - 1);
    saveSettings(campaignId, settings, budget);
  }

  /* ---------------- NPC portraits ---------------- */
  function npcDir(campaignId: string) {
    if (!SAFE_ID.test(campaignId)) throw new Error("bad campaign id");
    return path.join(opts.uploadRoot, "npcs", campaignId);
  }
  function npcPrompt(e: CodexEntry) {
    const bits = [
      `Subject: ${e.title}`,
      e.npc?.species && `species: ${e.npc.species}`,
      e.npc?.role && `role: ${e.npc.role}`,
      e.summary && `appearance and bearing: ${e.summary}`,
    ].filter(Boolean);
    return `${NPC_STYLE_PROMPT} ${bits.join("; ")}. Make the species and role instantly recognizable.`;
  }

  /** Paint an NPC bust in the background. Resolves to the new art URL (or null on failure). */
  function paintPortrait(campaignId: string, entryId: string, sessionId: string | null | undefined, force = false): Promise<string | null> | null {
    if (!resolveImageGen()) return null;
    if (!takeBudget(campaignId, sessionId)) {
      if (!force) return null;
    }
    const e0 = getById(campaignId, entryId);
    if (!e0?.npc) return null;
    e0.npc.portraitPending = true;
    save(e0, false);
    const job = (async () => {
      try {
        const raw = await resolveImageGen()!.generate(npcPrompt(e0), { aspectRatio: "3:4", resolution: "1k" });
        const { data, ext } = await portraitWebp(raw);
        const d = npcDir(campaignId);
        fs.mkdirSync(d, { recursive: true });
        const file = `${e0.key.slice(0, 40)}-${randomUUID().slice(0, 8)}.${ext}`;
        fs.writeFileSync(path.join(d, file), data);
        const e = getById(campaignId, entryId);
        if (!e?.npc) return null;
        e.npc.portraitPending = false;
        // A DM upload that landed meanwhile wins.
        if (e.npc.portraitSource !== "upload") {
          e.artUrl = `/api/npc-art/${campaignId}/${file}`;
          e.npc.portraitSource = "generated";
        }
        touch(e);
        save(e, false);
        changed(campaignId, e);
        return e.artUrl ?? null;
      } catch {
        refundBudget(campaignId, sessionId);
        const e = getById(campaignId, entryId);
        if (e?.npc) {
          e.npc.portraitPending = false;
          save(e, false);
          changed(campaignId, e);
        }
        return null;
      }
    })();
    pendingJobs.add(job);
    void job.finally(() => pendingJobs.delete(job));
    return job;
  }

  /** Name card right away with the current face (preset); clients crossfade to the painting. */
  function introCard(e: CodexEntry) {
    emitMoment(e.campaignId, {
      entryId: e.id,
      kind: "npc-intro",
      title: e.title,
      line: [e.npc?.role && e.npc.role.charAt(0).toUpperCase() + e.npc.role.slice(1), e.npc?.location].filter(Boolean).join(" · ") || e.summary.slice(0, 120),
      artUrl: e.artUrl || "/api/art/npcs/commoner-man.webp",
      insetUrl: null,
      characterId: null,
    });
  }

  /* ---------------- public API ---------------- */
  const service = {
    imageGenAvailable: Boolean(resolveImageGen()),

    list(campaignId: string, viewer: CodexViewer) {
      const entries = (q.list.all(campaignId) as Row[]).map(rowToEntry);
      const visible = viewer.isDm ? entries : (entries.map(playerCodexView).filter(Boolean) as CodexEntry[]);
      const notes = (q.notesFor.all(campaignId, viewer.userId) as any[]).map(
        (n): JournalNote => ({ id: n.id, entryId: n.entry_id, userId: n.user_id, text: n.text, createdAt: n.created_at, updatedAt: n.updated_at }),
      );
      return { entries: visible, notes, settings: viewer.isDm ? settingsRow(campaignId).settings : undefined, imageGen: Boolean(resolveImageGen()) };
    },

    get: getById,
    getByKey,

    /** NPC record by name (or npcId). */
    findNpc(campaignId: string, name: string) {
      return findNpcAny(campaignId, name);
    },

    introduceNpc(campaignId: string, sessionId: string | null | undefined, input: IntroduceNpcInput) {
      const name = clean(input.name, 80);
      if (!name) throw new Error("name required");
      const key = codexKey(name);
      let e = findNpcAny(campaignId, name);
      const created = !e;
      if (!e) {
        e = newEntry(campaignId, "npc", name, sessionId, key);
        e.npc = { npcId: key, disposition: 0 };
      }
      const npc = e.npc!;
      // A speaker auto-recorded from tagged dialogue gets its proper introduction now.
      const promoted = !created && Boolean(npc.auto);
      if (promoted) delete npc.auto;
      if (input.aliases?.length) addAliases(e, input.aliases);
      if (input.species) npc.species = clean(input.species, 60);
      if (input.role) npc.role = clean(input.role, 80);
      if (input.location) npc.location = clean(input.location, 80);
      const disp = parseDisposition(input.disposition);
      if (disp !== undefined) npc.disposition = disp;
      // Omitted importance: an NPC with a hidden agenda is story-relevant by definition.
      const important = input.important ?? ((created || promoted) && input.secret ? true : undefined);
      if (important != null) npc.important = Boolean(important) || Boolean(npc.important);
      if (input.description) e.summary = clean(input.description, 500);
      if (input.notes) e.notes = appendText(e.notes, input.notes);
      if (input.secret) e.secret = appendText(e.secret, input.secret);
      if (input.hidden != null) e.hidden = Boolean(input.hidden);
      let portrait: "existing" | "painting" | "preset" = "existing";
      if (!e.artUrl) {
        const pick = pickNpcPortrait({ name, species: npc.species, role: npc.role, description: e.summary });
        e.artUrl = pick.url;
        npc.portraitSource = "preset";
        portrait = "preset";
      }
      touch(e);
      save(e, created);
      let job: Promise<string | null> | null = null;
      if (created || (npc.portraitSource === "preset" && !npc.portraitPending)) {
        job = paintPortrait(campaignId, e.id, sessionId);
        if (job) portrait = "painting";
      }
      const fresh = getById(campaignId, e.id)!;
      changed(campaignId, fresh);
      if (created) logEvent(sessionId, fresh, "npc");
      if ((created || promoted) && fresh.npc?.important && !fresh.hidden) introCard(fresh);
      return { entry: fresh, created, portrait };
    },

    updateNpc(campaignId: string, sessionId: string | null | undefined, input: Partial<IntroduceNpcInput> & { name: string }) {
      let e = findNpcAny(campaignId, input.name);
      if (!e) {
        // Unknown under the old name but known under the new one: just update that record.
        e = input.newName ? findNpcAny(campaignId, input.newName) : null;
        if (!e) return this.introduceNpc(campaignId, sessionId, { ...input, name: input.newName || input.name } as IntroduceNpcInput);
      }
      if (input.newName && codexKey(input.newName) !== codexKey(e.title)) {
        const other = findNpcAny(campaignId, input.newName);
        if (other && other.id !== e.id) e = this.mergeNpc(campaignId, e.id, other.id, sessionId)!;
        else {
          const old = e.title;
          renameEntry(e, input.newName);
          touch(e);
          save(e, false);
          logEvent(sessionId, e, "npc-revealed", { text: `${old} is revealed as ${e.title}.` });
        }
      }
      const { newName: _n, ...rest } = input;
      return this.introduceNpc(campaignId, sessionId, { ...rest, name: e.title });
    },

    /**
     * Merge a duplicate/placeholder NPC (`fromId`, e.g. "Scarred Man") into the real record
     * (`intoId`): names become aliases, notes/secrets are combined, private journal notes move.
     */
    mergeNpc(campaignId: string, fromId: string, intoId: string, sessionId?: string | null): CodexEntry | null {
      if (fromId === intoId) return getById(campaignId, intoId);
      const from = getById(campaignId, fromId);
      const into = getById(campaignId, intoId);
      if (!from?.npc || !into?.npc) return null;
      addAliases(into, [from.title, ...(from.npc.aliases ?? [])]);
      into.summary = into.summary || from.summary;
      into.notes = appendText(into.notes, from.notes);
      into.secret = appendText(into.secret, from.secret);
      const n = into.npc;
      n.species ??= from.npc.species;
      n.role ??= from.npc.role;
      n.location ??= from.npc.location;
      n.traits ??= from.npc.traits;
      n.important = Boolean(n.important || from.npc.important);
      if (n.auto && !from.npc.auto) delete n.auto;
      // Keep the better face: an upload or painting beats a preset.
      const rank = (s?: string) => (s === "upload" ? 3 : s === "generated" ? 2 : 1);
      if (from.artUrl && rank(from.npc.portraitSource) > rank(n.portraitSource)) {
        into.artUrl = from.artUrl;
        n.portraitSource = from.npc.portraitSource;
      }
      into.hidden = Boolean(into.hidden && from.hidden);
      touch(into);
      save(into, false);
      q.notesMove.run(into.id, from.id);
      q.del.run(campaignId, from.id);
      changed(campaignId, from, "delete");
      changed(campaignId, into);
      if (!from.hidden) logEvent(sessionId ?? null, into, "npc-revealed", { text: `${from.title} is revealed as ${into.title}.` });
      return getById(campaignId, into.id);
    },

    /**
     * Lightweight NPC records for tagged dialogue speakers the DM named without introduce_npc.
     * `exclude` holds PC names, combatants and bestiary names (never NPCs).
     */
    noteSpeakers(campaignId: string, sessionId: string | null | undefined, segments: Array<{ kind: string; name?: string; traits?: string }> | null | undefined, exclude: string[] = []) {
      const skip = new Set(exclude.flatMap((n) => [codexKey(n), codexKey(baseCreatureName(n))]));
      for (const r of q.list.all(campaignId) as Row[]) if (r.kind === "creature") skip.add(r.key);
      const made: CodexEntry[] = [];
      const seen = new Set<string>();
      for (const s of segments ?? []) {
        if (s.kind !== "npc") continue;
        const name = clean(s.name, 80);
        const key = codexKey(name);
        if (!name || name.length < 2 || seen.has(key) || skip.has(key) || skip.has(codexKey(baseCreatureName(name)))) continue;
        seen.add(key);
        if (/^(narrator|dm|someone|voice|stranger|crowd|unknown|npc)$/i.test(name)) continue;
        if (findNpcAny(campaignId, name)) continue;
        const e = newEntry(campaignId, "npc", name, sessionId, key);
        const traits = clean(s.traits, 120);
        e.npc = { npcId: key, disposition: 0, auto: true, traits: traits || undefined };
        e.summary = traits ? traits.charAt(0).toUpperCase() + traits.slice(1) + "." : "";
        e.artUrl = pickNpcPortrait({ name, description: traits }).url;
        e.npc.portraitSource = "preset";
        save(e, true);
        logEvent(sessionId, e, "npc");
        changed(campaignId, e);
        made.push(e);
      }
      return made;
    },

    /** Generic add/update for quests, places, creatures, items and clues (also NPC notes). */
    journalUpdate(campaignId: string, sessionId: string | null | undefined, input: JournalUpdateInput) {
      const kind = input.kind;
      if (!["quest", "npc", "place", "creature", "item", "clue"].includes(kind)) throw new Error("bad kind");
      const title = clean(input.title, 120);
      if (!title) throw new Error("title required");
      if (kind === "npc") return this.introduceNpc(campaignId, sessionId, { name: title, description: input.summary, notes: input.notes ?? input.learned, secret: input.secret, hidden: input.hidden });
      const key = kind === "creature" ? codexKey(baseCreatureName(title)) : codexKey(title);
      let e = getByKey(campaignId, kind, key);
      const created = !e;
      if (!e) e = newEntry(campaignId, kind, kind === "creature" ? baseCreatureName(title) : title, sessionId, key);
      const prevStatus = e.quest?.status;
      if (input.summary) e.summary = clean(input.summary, 600);
      if (input.notes) e.notes = appendText(e.notes, input.notes);
      if (input.secret) e.secret = appendText(e.secret, input.secret);
      if (input.hidden != null) e.hidden = Boolean(input.hidden);
      if (input.artUrl !== undefined) e.artUrl = input.artUrl;
      if (kind === "quest") {
        const qd = (e.quest ??= { status: "active", objectives: [] });
        if (input.giver) qd.giver = clean(input.giver, 80);
        for (const o of input.objectives ?? []) {
          const text = clean(typeof o === "string" ? o : o.text, 200);
          if (!text) continue;
          const hit = qd.objectives.find((x) => x.text.toLowerCase() === text.toLowerCase());
          if (hit) {
            if (typeof o !== "string" && o.done != null) hit.done = Boolean(o.done);
            if (typeof o !== "string" && o.hidden != null) hit.hidden = Boolean(o.hidden);
          } else qd.objectives.push({ id: randomUUID().slice(0, 8), text, done: typeof o === "string" ? false : Boolean(o.done), hidden: typeof o === "string" ? undefined : o.hidden || undefined } as QuestObjective);
        }
        for (const t of input.completeObjectives ?? []) {
          const tt = clean(t, 200).toLowerCase();
          const hit = qd.objectives.find((x) => x.text.toLowerCase() === tt) ?? qd.objectives.find((x) => x.text.toLowerCase().includes(tt) || tt.includes(x.text.toLowerCase()));
          if (hit) hit.done = true;
          else if (tt) qd.objectives.push({ id: randomUUID().slice(0, 8), text: clean(t, 200), done: true });
        }
        if (input.status && ["active", "completed", "failed"].includes(input.status)) qd.status = input.status;
        if (!e.artUrl) e.artUrl = "/api/art/moments/rare-loot.webp";
      }
      if (kind === "creature") {
        const cd = (e.creature ??= { knowledge: 1, encountered: 0, defeated: 0, learned: [] });
        if (input.learned) {
          const l = clean(input.learned, 240);
          if (l && !cd.learned.includes(l)) cd.learned.push(l);
        }
        if (input.knowledge) cd.knowledge = Math.max(cd.knowledge, Math.min(3, Math.max(1, Math.round(input.knowledge)))) as 1 | 2 | 3;
        if (!cd.stats || !e.artUrl) enrichCreature(campaignId, e, undefined, e.title);
      } else if (input.learned) e.notes = appendText(e.notes, input.learned);
      if (kind === "item") {
        const it = (e.item ??= {});
        if (input.rarity) it.rarity = clean(input.rarity, 40);
        if (input.holder) it.holder = clean(input.holder, 80);
        if (!e.artUrl) e.artUrl = "/api/art/moments/rare-loot.webp";
      }
      if (kind === "place") {
        e.place ??= { visits: 0 };
      }
      if (kind === "clue" && !e.artUrl) e.artUrl = null;
      touch(e);
      save(e, created);
      changed(campaignId, e);
      if (created) logEvent(sessionId, e, kind);
      else if (kind === "quest" && prevStatus !== e.quest?.status) logEvent(sessionId, e, "quest");
      return { entry: e, created };
    },

    /** Auto: a scene was set → the place is in the journal with its scene art. */
    notePlace(campaignId: string, sessionId: string | null | undefined, scene: SceneArt) {
      const key = codexKey(scene.key || scene.title);
      let e = getByKey(campaignId, "place", key);
      const created = !e;
      if (!e) e = newEntry(campaignId, "place", scene.title || scene.key, sessionId, key);
      e.place ??= { visits: 0 };
      e.place.sceneKey = scene.key;
      const isNewVisit = created || Date.now() - Date.parse(e.updatedAt) > 10 * 60_000;
      if (isNewVisit) e.place.visits += 1;
      if (scene.description && !e.summary) e.summary = clean(scene.description, 400);
      // Art follows the scene (preset first, painted image when it lands, DM upload wins).
      if (scene.url && (!e.artUrl || e.artUrl.startsWith("/api/art/scenes/") || scene.source !== "preset")) e.artUrl = scene.url;
      touch(e);
      save(e, created);
      changed(campaignId, e);
      if (created) logEvent(sessionId, e, "place");
      return e;
    },

    /** Auto: combat started/changed → bestiary entries; a foe dropped → defeated (more revealed). */
    observeCombat(campaignId: string, prev: any, next: any) {
      if (!next?.combatants) return;
      const before = new Map<string, any>((prev?.combatants ?? []).map((c: any) => [c.id, c]));
      const sessionId = next.sessionId ?? null;
      // Confirmed outcomes from the combat state (the recap trusts these over narration).
      if (prev && prev.id === next.id) {
        const nowIds = new Set((next.combatants as any[]).map((c) => c.id));
        for (const c of next.combatants as any[]) {
          const old = before.get(c.id);
          if (!old || !(old.hp > 0) || c.hp > 0) continue;
          logOutcome(sessionId, c.isPc ? "down" : "slain", c.isPc ? `${c.name} fell unconscious.` : `${c.name} was slain.`, c, next.id);
        }
        for (const old of prev.combatants as any[]) {
          if (nowIds.has(old.id) || !(old.hp > 0)) continue;
          logOutcome(sessionId, "fled", `${old.name} ${old.isPc ? "withdrew from" : "fled"} the fight.`, old, next.id);
        }
        if (prev.status === "active" && next.status === "ended") {
          const standing = (next.combatants as any[]).filter((c) => !c.isPc && c.side !== "ally" && c.hp > 0).map((c) => c.name);
          logOutcome(sessionId, "ended", standing.length ? `The fight ended with ${standing.join(", ")} still standing.` : "The fight ended with every foe down.", null, next.id);
        }
      }
      for (const c of next.combatants as any[]) {
        if (c.isPc) continue;
        const name = baseCreatureName(c.name);
        const key = c.monsterSlug ? codexKey(c.monsterSlug) : codexKey(name);
        let e = getByKey(campaignId, "creature", key);
        const old = before.get(c.id);
        const created = !e;
        let dirty = false;
        if (!e) {
          e = newEntry(campaignId, "creature", name, sessionId, key);
          e.creature = { monsterSlug: c.monsterSlug ?? undefined, knowledge: 2, encountered: 0, defeated: 0, learned: [] };
          enrichCreature(campaignId, e, c.monsterSlug, name, c);
          dirty = true;
        }
        const cd = e.creature!;
        if (!old) {
          cd.encountered += 1;
          if (cd.knowledge < 2) cd.knowledge = 2;
          dirty = true;
        }
        if (old && old.hp > 0 && c.hp <= 0) {
          cd.defeated += 1;
          const wasFirst = cd.knowledge < 3;
          cd.knowledge = 3;
          dirty = true;
          if (wasFirst) {
            touch(e);
            save(e, created);
            logEvent(sessionId, e, "creature-defeated");
            changed(campaignId, e);
            continue;
          }
        }
        if (dirty) {
          touch(e);
          save(e, created);
          if (created) logEvent(sessionId, e, "creature");
          changed(campaignId, e);
        }
      }
    },

    /** Auto: a notable (rare+) item changed hands publicly. */
    noteItem(campaignId: string, sessionId: string | null | undefined, item: { name: string; slug?: string; rarity?: string; holder?: string; summary?: string }) {
      const out = this.journalUpdate(campaignId, sessionId, { kind: "item", title: item.name, rarity: item.rarity, holder: item.holder, summary: item.summary });
      if (item.slug && out.entry.item && !out.entry.item.slug) {
        out.entry.item.slug = item.slug;
        save(out.entry, false);
      }
      return out;
    },

    /** DM edit. Accepts any public/secret field; kind-specific objects are merged. */
    update(campaignId: string, id: string, patch: any) {
      const e = getById(campaignId, id);
      if (!e) return null;
      let renamedFrom: string | null = null;
      if (patch.title != null && clean(patch.title, 120) && clean(patch.title, 120) !== e.title) {
        const next = clean(patch.title, 120);
        if (e.npc) {
          const other = findNpcAny(campaignId, next);
          if (other && other.id !== e.id) throw new Error(`${other.title} is already in the journal: merge instead`);
          renamedFrom = e.title;
          renameEntry(e, next);
        } else e.title = next;
      }
      if (patch.summary != null) e.summary = clean(patch.summary, 600);
      if (patch.notes != null) e.notes = cleanMultiline(patch.notes);
      if (patch.secret != null) e.secret = cleanMultiline(patch.secret);
      if (patch.hidden != null) e.hidden = Boolean(patch.hidden);
      if (patch.artUrl !== undefined && (patch.artUrl === null || /^\/api\//.test(String(patch.artUrl)))) e.artUrl = patch.artUrl;
      if (e.npc && patch.npc) {
        const n = patch.npc;
        if (n.species != null) e.npc.species = clean(n.species, 60);
        if (n.role != null) e.npc.role = clean(n.role, 80);
        if (n.location != null) e.npc.location = clean(n.location, 80);
        if (n.disposition != null) e.npc.disposition = clampDisposition(n.disposition);
        if (n.important != null) e.npc.important = Boolean(n.important);
        if (Array.isArray(n.aliases)) {
          e.npc.aliases = [];
          addAliases(e, [...n.aliases, renamedFrom]);
        }
      }
      if (e.quest && patch.quest) {
        if (patch.quest.status && ["active", "completed", "failed"].includes(patch.quest.status)) e.quest.status = patch.quest.status;
        if (Array.isArray(patch.quest.objectives))
          e.quest.objectives = patch.quest.objectives
            .map((o: any) => ({ id: String(o.id ?? randomUUID().slice(0, 8)).slice(0, 12), text: clean(o.text, 200), done: Boolean(o.done), hidden: o.hidden ? true : undefined }))
            .filter((o: any) => o.text);
        if (patch.quest.giver != null) e.quest.giver = clean(patch.quest.giver, 80);
      }
      if (e.creature && patch.creature) {
        if (patch.creature.knowledge != null) e.creature.knowledge = Math.min(3, Math.max(1, Math.round(Number(patch.creature.knowledge)))) as 1 | 2 | 3;
        if (Array.isArray(patch.creature.learned)) e.creature.learned = patch.creature.learned.map((x: any) => clean(x, 240)).filter(Boolean);
      }
      if (e.item && patch.item) {
        if (patch.item.rarity != null) e.item.rarity = clean(patch.item.rarity, 40);
        if (patch.item.holder != null) e.item.holder = clean(patch.item.holder, 80);
      }
      touch(e);
      save(e, false);
      changed(campaignId, e);
      return e;
    },

    remove(campaignId: string, id: string) {
      const e = getById(campaignId, id);
      if (!e) return false;
      q.del.run(campaignId, id);
      changed(campaignId, e, "delete");
      return true;
    },

    create(campaignId: string, sessionId: string | null | undefined, input: JournalUpdateInput & { npc?: IntroduceNpcInput }) {
      if (input.kind === "npc") return this.introduceNpc(campaignId, sessionId, { ...(input.npc ?? {}), name: input.title, description: input.summary, secret: input.secret, hidden: input.hidden, notes: input.notes } as IntroduceNpcInput);
      return this.journalUpdate(campaignId, sessionId, input);
    },

    async uploadPortrait(campaignId: string, id: string, bytes: Buffer, mime: string) {
      const e = getById(campaignId, id);
      if (!e) throw new Error("Not found");
      if (!/^image\/(png|jpe?g|webp|gif)$/.test(mime)) throw new Error("Unsupported image type (use JPEG, PNG, WebP, or GIF)");
      if (bytes.length > 6 * 1024 * 1024) throw new Error("Image too large (max 6 MB)");
      const { data, ext } = e.kind === "npc" ? await portraitWebp(bytes) : { data: bytes, ext: mime.split("/")[1].replace("jpeg", "jpg") };
      const d = npcDir(campaignId);
      fs.mkdirSync(d, { recursive: true });
      const file = `upload-${e.key.slice(0, 32)}-${randomUUID().slice(0, 8)}.${ext}`;
      fs.writeFileSync(path.join(d, file), data);
      e.artUrl = `/api/npc-art/${campaignId}/${file}`;
      if (e.npc) e.npc.portraitSource = "upload";
      touch(e);
      save(e, false);
      changed(campaignId, e);
      return e;
    },

    regeneratePortrait(campaignId: string, id: string, sessionId: string | null | undefined) {
      const e = getById(campaignId, id);
      if (!e?.npc) throw new Error("Not an NPC");
      if (!resolveImageGen()) return { ok: false as const, reason: "offline" as const };
      if (e.npc.portraitSource === "upload") {
        e.npc.portraitSource = "preset";
        save(e, false);
      }
      const job = paintPortrait(campaignId, id, sessionId);
      if (!job) return { ok: false as const, reason: "budget" as const };
      return { ok: true as const };
    },

    readArt(campaignId: string, file: string) {
      if (!SAFE_ID.test(campaignId) || !/^[A-Za-z0-9._-]{1,120}$/.test(file) || file.startsWith(".")) return null;
      const p = path.join(npcDir(campaignId), file);
      if (!fs.existsSync(p)) return null;
      return { path: p, mime: mimeFor(p) };
    },

    updateSettings(campaignId: string, patch: Partial<CodexSettings>) {
      const { settings, budget } = settingsRow(campaignId);
      if (patch.npcPortraits != null) settings.npcPortraits = Boolean(patch.npcPortraits);
      if (patch.recapReview != null) settings.recapReview = Boolean(patch.recapReview);
      if (patch.maxNpcPortraitsPerSession != null) settings.maxNpcPortraitsPerSession = Math.max(0, Math.min(50, Math.round(Number(patch.maxNpcPortraitsPerSession) || 0)));
      saveSettings(campaignId, settings, budget);
      return settings;
    },

    /* ---------------- personal notes (private to their author) ---------------- */
    addNote(campaignId: string, userId: string, entryId: string | null, text: string): JournalNote {
      const t = cleanMultiline(text, 2000);
      if (!t) throw new Error("text required");
      if (entryId && !getById(campaignId, entryId)) throw new Error("entry not found");
      const now = new Date().toISOString();
      const id = randomUUID();
      q.noteInsert.run(id, campaignId, entryId, userId, t, now, now);
      return { id, entryId, userId, text: t, createdAt: now, updatedAt: now };
    },
    updateNote(userId: string, id: string, text: string) {
      const n = q.noteById.get(id) as any;
      if (!n || n.user_id !== userId) return null;
      const t = cleanMultiline(text, 2000);
      const now = new Date().toISOString();
      if (!t) q.noteDel.run(id);
      else q.noteUpdate.run(t, now, id);
      return { id, text: t };
    },
    deleteNote(userId: string, id: string) {
      const n = q.noteById.get(id) as any;
      if (!n || n.user_id !== userId) return false;
      q.noteDel.run(id);
      return true;
    },

    /** Compact codex digest for the AI DM's system prompt (DM view: includes secrets, hidden). */
    dmSummary(campaignId: string, max = 1800): string {
      const entries = (q.list.all(campaignId) as Row[]).map(rowToEntry);
      const npcs = entries.filter((e) => e.kind === "npc").slice(0, 14);
      const quests = entries.filter((e) => e.kind === "quest" && e.quest?.status === "active").slice(0, 6);
      const places = entries.filter((e) => e.kind === "place").slice(0, 8);
      const lines: string[] = [];
      if (npcs.length)
        lines.push(
          "Known NPCs (reuse these names; call update_npc when attitude/location changes or a real name is revealed):\n" +
            npcs
              .map((n) => `- ${n.title}${n.npc?.aliases?.length ? ` (aka ${n.npc.aliases.join(", ")})` : ""}${n.npc?.species ? ` (${n.npc.species}` : " ("}${n.npc?.role ? `${n.npc?.species ? ", " : ""}${n.npc.role}` : ""}) — ${dispositionLabel(n.npc?.disposition)}${n.npc?.location ? `, at ${n.npc.location}` : ""}${n.hidden ? " [hidden from players]" : ""}${isPlaceholderName(n.title) ? ` [placeholder: the moment their real name is spoken, call update_npc name="${n.title}" new_name=<real name>]` : ""}${n.npc?.auto ? " [auto-recorded speaker: introduce_npc to flesh out]" : ""}${n.secret ? ` [secret: ${n.secret.slice(0, 120)}]` : ""}`.replace(" ()", ""))
              .join("\n"),
        );
      if (quests.length)
        lines.push(
          "Active quests:\n" +
            quests.map((qq) => `- ${qq.title}: ${qq.quest!.objectives.map((o) => `${o.done ? "[x]" : "[ ]"} ${o.text}`).join("; ") || qq.summary}`).join("\n"),
        );
      if (places.length) lines.push(`Places visited: ${places.map((p) => p.title).join(", ")}`);
      return lines.join("\n").slice(0, max);
    },

    /* ---------------- session recaps ---------------- */
    getRecap(sessionId: string): SessionRecap | null {
      const r = q.recapGet.get(sessionId) as any;
      return r ? (JSON.parse(r.recap_json) as SessionRecap) : null;
    },
    /** Recap as this viewer may see it: drafts are DM-only; art of entries hidden later is dropped. */
    recapFor(sessionId: string, viewer: { isDm: boolean }): SessionRecap | null {
      const r = this.getRecap(sessionId);
      if (!r) return null;
      if (viewer.isDm) return r;
      if (r.status === "draft") return null;
      const beats = r.beats.map((b) => {
        if (!b.entryId) return b;
        const e = getById(r.campaignId, b.entryId);
        return e && !e.hidden ? b : { ...b, artUrl: "/api/art/scenes/campfire-night.webp", entryId: null };
      });
      return { ...r, beats };
    },

    /** DM edits a beat/title before playing. */
    editRecap(sessionId: string, patch: { title?: string; beats?: Array<{ title?: string; text?: string; artUrl?: string | null }> }) {
      const r = this.getRecap(sessionId);
      if (!r) return null;
      if (patch.title != null && clean(patch.title, 120)) r.title = clean(patch.title, 120);
      if (Array.isArray(patch.beats)) {
        const beats: RecapBeat[] = [];
        patch.beats.slice(0, 10).forEach((b, i) => {
          const prev = r.beats[i];
          const title = clean(b.title ?? prev?.title, 80);
          const text = cleanMultiline(b.text ?? prev?.text, 600);
          if (!title && !text) return; // emptied → removed
          const artUrl = b.artUrl !== undefined && (b.artUrl === null || /^\/api\//.test(String(b.artUrl))) ? b.artUrl : prev?.artUrl;
          beats.push({ ...(prev ?? {}), title: title || "…", text, artUrl, entryId: artUrl === prev?.artUrl ? prev?.entryId ?? null : null });
        });
        if (beats.length) r.beats = beats;
      }
      r.text = recapPlainText(r);
      r.editedAt = new Date().toISOString();
      q.recapPut.run(sessionId, r.campaignId, JSON.stringify(r), r.createdAt);
      if (r.status !== "draft") publish(r.campaignId, { type: "recap", sessionId, recap: this.recapFor(sessionId, { isDm: false }), pending: false, edited: true });
      return r;
    },

    /** Publish the recap and play it on every table screen. */
    playRecap(sessionId: string) {
      const r = this.getRecap(sessionId);
      if (!r) return null;
      r.status = "published";
      q.recapPut.run(sessionId, r.campaignId, JSON.stringify(r), r.createdAt);
      publish(r.campaignId, { type: "recap", sessionId, recap: this.recapFor(sessionId, { isDm: false }), pending: false, play: true });
      return r;
    },

    recapGenerating(sessionId: string) {
      return recapInflight.has(sessionId);
    },

    /**
     * Build the "Previously on…" recap for `sessionId` from the previous session's events (or
     * this session's so far when it is the first). LLM-written when a model is reachable,
     * otherwise a template from the logged events. Persisted and broadcast.
     */
    generateRecap(campaignId: string, sessionId: string, o: { force?: boolean } = {}): Promise<SessionRecap> {
      const existing = this.getRecap(sessionId);
      if (existing && !o.force) return Promise.resolve(existing);
      const inflight = recapInflight.get(sessionId);
      if (inflight) return inflight;
      publish(campaignId, { type: "recap", sessionId, recap: null, pending: true });
      const job = (async () => {
        const sessions = q.sessionsFor.all(campaignId) as Array<{ id: string; status: string; created_at: string }>;
        const idx = sessions.findIndex((s) => s.id === sessionId);
        const prior = idx > 0 ? sessions.slice(0, idx).slice(-2) : [];
        const sources = prior.length ? prior.map((s) => s.id) : [sessionId];
        const events = publicRecapEvents(campaignId, sources.flatMap((sid) => listEvents(db, sid)));
        const campaign = getCampaign(db, campaignId);
        // Canon ledger (Phase 2.1): the recap is built from recorded facts + the session log only.
        const target = sessions[idx];
        const ledger = (() => {
          try {
            const all = tableCanon(db, campaignId);
            if (!prior.length) return all;
            const from = new Set(sources);
            return all.filter((e) => (e.sessionId ? from.has(e.sessionId) || (target && e.createdAt < target.created_at) : !target || e.createdAt < target.created_at));
          } catch {
            return [];
          }
        })();
        const scrub = recapScrubber(campaignId);
        const narr = events.filter((e) => e.kind === "assistant_message" && e.payload?.text).map((e) => scrub(String(e.payload.text)));
        const tpl = templateRecap(events, { campaignName: campaign?.name });
        let title = tpl.title;
        let beats: RecapBeat[] = ledger.length
          ? (ledgerRecapBeats(ledger, { firstNarration: narr[0], lastNarration: narr[narr.length - 1] }) as RecapBeat[])
          : tpl.beats.map((b) => ({ ...b, text: scrub(b.text) })).filter((b) => b.text);
        let source: SessionRecap["source"] = ledger.length ? "ledger" : "template";
        let audit: SessionRecap["audit"] = { dropped: [], added: [], ledgerEntries: ledger.length };
        const artPool = recapArtPool(campaignId, events);
        if (opts.ollama && events.some((e) => e.kind === "assistant_message")) {
          try {
            const llm = await llmRecap(opts.ollama, events, artPool, campaign?.name ?? "the campaign", ledger.map((e) => `- ${e.status ? `[${e.status}] ` : ""}${e.text}`));
            if (llm) {
              let pcNames: string[] = [];
              try {
                pcNames = listCharactersForCampaign(db, campaignId).flatMap((ch) => [ch.name, ...String(ch.name).split(/\s+/)]);
              } catch {
                /* no characters */
              }
              const checked = auditRecapBeats(llm.beats, {
                ledger,
                corpus: [llm.log, campaign?.name ?? "", artPool.map((a) => a.label).join(" ")].join("\n"),
                knownNames: pcNames,
                scrub,
              });
              audit = checked.audit;
              if (checked.beats.length >= 3) {
                title = llm.title || title;
                beats = checked.beats as RecapBeat[];
                source = "llm";
              } else audit.dropped.push({ title: "(recap)", text: "", reason: "too few honest beats left — used the ledger recap instead" });
            }
          } catch {
            /* fall back to the ledger / template */
          }
        }
        // Every beat gets art: its own, else a rotating pick from places/NPCs/foes seen.
        const byUrl = new Map(artPool.map((a) => [a.url, a.entryId] as const));
        beats = beats.map((b, i) => {
          const fallback = artPool.length ? artPool[i % artPool.length] : null;
          const url = b.artUrl || fallback?.url || "/api/art/scenes/campfire-night.webp";
          return { ...b, artUrl: url, entryId: b.entryId ?? byUrl.get(url) ?? null };
        });
        const review = settingsRow(campaignId).settings.recapReview;
        const recap: SessionRecap = {
          sessionId,
          campaignId,
          fromSessionIds: sources,
          title,
          beats,
          text: recapPlainText({ title, beats }),
          source,
          audit,
          createdAt: new Date().toISOString(),
          status: review ? "draft" : "published",
        };
        q.recapPut.run(sessionId, campaignId, JSON.stringify(recap), recap.createdAt);
        // Drafts stay off the shared stream (only "a draft is ready"); the DM fetches it to review.
        if (review) publish(campaignId, { type: "recap", sessionId, recap: null, pending: false, draft: true });
        else publish(campaignId, { type: "recap", sessionId, recap, pending: false });
        return recap;
      })();
      recapInflight.set(sessionId, job);
      void job.finally(() => recapInflight.delete(sessionId)).catch(() => {});
      return job;
    },

    async flush() {
      while (pendingJobs.size) await Promise.allSettled([...pendingJobs]);
      while (recapInflight.size) await Promise.allSettled([...recapInflight.values()]);
    },
  };

  /** Locked adventure secrets never reach a recap, whatever the log or the model says. */
  function recapScrubber(campaignId: string): (t: string) => string {
    try {
      const st = getAdventureState(db, campaignId);
      if (st && !st.adventure.scripted) return (t) => scrubSecretLeaks(t, st.adventure, st.knownSecrets);
    } catch {
      /* no adventure */
    }
    return (t) => t;
  }

  /** Art candidates for recap beats: places (scene art), NPC faces, foes, in event order. */
  function recapArtPool(campaignId: string, events: Array<{ kind: string; payload: any }>) {
    const out: Array<{ id: string; label: string; url: string; entryId: string | null }> = [];
    const seen = new Set<string>();
    for (const ev of events) {
      if (ev.kind !== "codex_event") continue;
      const p = ev.payload ?? {};
      const e = p.entryId ? getById(campaignId, p.entryId) : null;
      if (p.entryId && (!e || e.hidden)) continue; // removed or hidden since: never in a recap
      const url = e?.artUrl ?? p.artUrl;
      if (!url || seen.has(url)) continue;
      seen.add(url);
      out.push({ id: `a${out.length + 1}`, label: `${p.type}: ${e?.title ?? p.title}`, url, entryId: e?.id ?? null });
    }
    return out.slice(0, 16);
  }

  /**
   * Only what the whole table saw: narration, player lines, public journal events (entries that
   * are still visible), confirmed combat outcomes, cinematic moments and public table logs.
   * DM-only, whispered and private events never reach a recap.
   */
  function publicRecapEvents(campaignId: string, events: Array<{ kind: string; payload: any }>) {
    const KINDS = new Set(["assistant_message", "player_message", "codex_event", "combat_outcome", "moment", "spell_cast", "rest", "deed", "dm_override"]);
    return events.filter((ev) => {
      if (!KINDS.has(ev.kind)) return false;
      const p = ev.payload ?? {};
      if (p.private || p.dmOnly || p.secret || p.whisper || p.visibility === "dm" || p.visibility === "private" || p.to) return false;
      if (ev.kind === "codex_event" || (ev.kind === "moment" && p.entryId)) {
        const e = p.entryId ? getById(campaignId, p.entryId) : null;
        if (p.entryId && (!e || e.hidden)) return false;
      }
      return true;
    });
  }

  function enrichCreature(campaignId: string, e: CodexEntry, monsterSlug: string | undefined, name: string, combatant?: any) {
    const cd = (e.creature ??= { knowledge: 1, encountered: 0, defeated: 0, learned: [] });
    try {
      const campaign = getCampaign(db, campaignId);
      if (opts.registry && campaign) {
        const cat = opts.registry.get(campaign.catalogId);
        let ent: any = null;
        if (monsterSlug) {
          try {
            ent = getEntity(cat.index, campaign.catalogId, "monster", monsterSlug);
          } catch {
            ent = null;
          }
        }
        if (!ent) {
          const hit = findEntities(cat.index, "monster", name, 1)[0];
          if (hit && codexKey(hit.name) === codexKey(name)) ent = hit;
        }
        if (ent) {
          const d = ent.data ?? {};
          cd.monsterSlug = ent.slug;
          const stats: CreatureStats = {
            size: d.size,
            type: d.type,
            cr: d.cr != null ? String(d.cr) : undefined,
            ac: d.ac,
            hp: d.hp,
            speed: d.speed && typeof d.speed === "object" ? Object.entries(d.speed).map(([k, v]) => (k === "walk" ? String(v) : `${k} ${v}`)).join(", ") : d.speed,
            traits: (d.traits ?? []).map((t: any) => t?.name).filter(Boolean).slice(0, 6),
            actions: (d.actions ?? []).map((t: any) => t?.name).filter(Boolean).slice(0, 6),
          };
          cd.stats = stats;
        }
      }
    } catch {
      /* stats are optional */
    }
    if (!e.artUrl) {
      e.artUrl = combatant?.artUrl || monsterArtFor({ monsterSlug: cd.monsterSlug ?? monsterSlug ?? "", creatureType: combatant?.creatureType ?? cd.stats?.type ?? "", name }, artRoot);
    }
  }

  return service;
}

async function llmRecap(ollama: OllamaClient, events: Array<{ kind: string; payload: any }>, art: Array<{ id: string; label: string; url: string; entryId: string | null }>, campaignName: string, ledger: string[] = []) {
  const lines: string[] = [];
  for (const e of events) {
    const p = e.payload ?? {};
    if (e.kind === "assistant_message" && p.text) lines.push(`DM: ${String(p.text).replace(/<[^>]+>/g, "").slice(0, 600)}`);
    else if (e.kind === "player_message" && p.text) lines.push(`Player: ${String(p.text).slice(0, 240)}`);
    else if (e.kind === "codex_event" && p.text) lines.push(`[${p.text}]`);
    else if (e.kind === "combat_outcome" && p.text) lines.push(`[Outcome: ${p.text}]`);
    else if (e.kind === "moment" && p.title) lines.push(`[Moment: ${p.title}${p.line ? ` — ${p.line}` : ""}]`);
    else if (["spell_cast", "rest"].includes(e.kind) && p.text) lines.push(`(${String(p.text).slice(0, 160)})`);
    else if (e.kind === "deed" && p.text) lines.push(`[Deed: ${String(p.text).slice(0, 160)}${p.rumor ? ` — word is: "${String(p.rumor).slice(0, 140)}"` : ""}]`);
  }
  // Keep the log within a modest prompt: the start and (mostly) the end of the session.
  let log = lines.join("\n");
  if (log.length > 9000) log = `${log.slice(0, 2500)}\n…\n${log.slice(-6500)}`;
  const res = await ollama.chatCompletion({
    messages: [
      {
        role: "system",
        content:
          "You write the 'Previously on…' recap read aloud at the start of a tabletop RPG session. Output ONLY JSON: {\"title\": string, \"beats\": [{\"title\": string (2-5 words), \"text\": string (one or two vivid sentences, past tense, second person plural 'you'), \"art\": string (optional id from the art list)}]}. 4 to 8 beats in story order; the last beat is where the party left off, ending on suspense. Use only facts from the CANON LEDGER and the log; the ledger is authoritative (rewards, fight outcomes, who was met, what was discovered) — include every promised reward and fight outcome it lists, with the exact amounts. Never invent a reward, a death, a rout, a name or a secret. [Outcome: …] lines are the confirmed result of each fight: never say a creature died, fled or escaped unless an Outcome line says so, and when narration and an Outcome line disagree, the Outcome line wins. Don't mention anyone or anything not in the log. No rules talk, no dice numbers, no real people.",
      },
      {
        role: "user",
        content: `Campaign: ${campaignName}\n\nCANON LEDGER (engine-recorded facts):\n${ledger.join("\n") || "(empty)"}\n\nArt list (id: label):\n${art.map((a) => `${a.id}: ${a.label}`).join("\n") || "(none)"}\n\nSession log:\n${log}`,
      },
    ],
  });
  const raw = res.choices[0]?.message?.content ?? "";
  const parsed = parseRecapJson(raw);
  if (!parsed) return null;
  const byId = new Map(art.map((a) => [a.id, a.url]));
  return {
    log,
    title: parsed.title && /previously/i.test(parsed.title) ? parsed.title : `Previously in ${campaignName}…`,
    beats: parsed.beats.slice(0, 8).map((b) => ({ title: b.title, text: b.text, artUrl: b.art ? byId.get(b.art) ?? null : null, entryId: b.art ? art.find((a) => a.id === b.art)?.entryId ?? null : null, artKind: "llm" })),
  };
}

export type CodexService = ReturnType<typeof createCodexService>;

/** Per-database registry so tools and middleware can reach the codex without extra wiring. */
const services = new WeakMap<object, CodexService>();
export function registerCodexService(db: Db, svc: CodexService) {
  services.set(db, svc);
}
export function codexFor(db: Db | undefined | null): CodexService | null {
  return db ? services.get(db) ?? null : null;
}
