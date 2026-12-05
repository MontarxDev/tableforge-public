import { randomUUID } from "node:crypto";
import {
  CANON_KINDS,
  canonKey,
  coinLabel,
  coinsInText,
  ledgerPromptBlock,
  rewardPromisesFromText,
  type CanonEntry,
  type CanonKind,
  type CanonVisibility,
} from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { observeEvents } from "./event-log.js";
import { campaignForSession } from "./realtime.js";
import { registerLoggedTable } from "./ai-log.js";
import { adventureSecrets, getAdventureState, scrubSecretLeaks } from "./adventures.js";
import { getHandout } from "./handouts.js";

/**
 * Canon ledger (Phase 2.1) — host side. One row per fact, keyed per campaign, written ONLY from
 * engine events: tool results, the combat tracker, loot, handouts, adventure reveals and the DM's
 * narration exactly as the table saw it. Injected into every DM turn; recaps are built from it.
 * The DM can view, edit, add and (soft-)delete entries.
 */

const ready = new WeakSet<object>();
function ensure(db: Db) {
  if (ready.has(db)) return;
  db.$client.exec(`CREATE TABLE IF NOT EXISTS canon_ledger (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL,
    key TEXT NOT NULL,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS canon_ledger_key ON canon_ledger(campaign_id, key);`);
  ready.add(db);
}
// Undoing an AI turn reverts the ledger rows it wrote too.
registerLoggedTable("canon_ledger");

const rowTo = (r: { data_json: string }): CanonEntry => JSON.parse(r.data_json);

export function listCanon(db: Db, campaignId: string, opts: { includeDeleted?: boolean; visibility?: CanonVisibility } = {}): CanonEntry[] {
  ensure(db);
  const rows = db.$client.prepare(`SELECT data_json FROM canon_ledger WHERE campaign_id = ? ORDER BY created_at, rowid`).all(campaignId) as { data_json: string }[];
  return rows.map(rowTo).filter((e) => (opts.includeDeleted || !e.deleted) && (!opts.visibility || e.visibility === opts.visibility));
}

export function getCanon(db: Db, campaignId: string, id: string): CanonEntry | null {
  ensure(db);
  const r = db.$client.prepare(`SELECT data_json FROM canon_ledger WHERE campaign_id = ? AND id = ?`).get(campaignId, id) as { data_json: string } | undefined;
  return r ? rowTo(r) : null;
}

function byKey(db: Db, campaignId: string, key: string): CanonEntry | null {
  ensure(db);
  const r = db.$client.prepare(`SELECT data_json FROM canon_ledger WHERE campaign_id = ? AND key = ?`).get(campaignId, key) as { data_json: string } | undefined;
  return r ? rowTo(r) : null;
}

function save(db: Db, e: CanonEntry) {
  ensure(db);
  db.$client
    .prepare(`INSERT INTO canon_ledger (id, campaign_id, key, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET key = excluded.key, data_json = excluded.data_json, updated_at = excluded.updated_at`)
    .run(e.id, e.campaignId, e.key, JSON.stringify(e), e.createdAt, e.updatedAt);
  return e;
}

/**
 * Campaign import (Phase 2 gap closed in Phase 3): copy an exported ledger into a new campaign.
 * Fresh ids, the new campaign id, session links dropped (sessions aren't part of the JSON export);
 * DM edits and soft deletes are kept. Returns how many entries landed.
 */
export function importCanon(db: Db, campaignId: string, entries: unknown): number {
  if (!Array.isArray(entries)) return 0;
  let n = 0;
  const seen = new Set<string>();
  for (const raw of entries.slice(0, 5000)) {
    const e = raw as Partial<CanonEntry>;
    if (!e || typeof e.key !== "string" || typeof e.text !== "string" || typeof e.kind !== "string" || seen.has(e.key)) continue;
    seen.add(e.key);
    const at = new Date().toISOString();
    save(db, {
      id: randomUUID(),
      campaignId,
      sessionId: null,
      kind: e.kind as CanonKind,
      key: e.key.slice(0, 300),
      text: clip(e.text, 600),
      status: e.status ?? null,
      source: String(e.source ?? "import"),
      visibility: e.visibility === "dm" ? "dm" : "table",
      ...(e.dmEdited ? { dmEdited: true } : {}),
      ...(e.deleted ? { deleted: true } : {}),
      ...(e.data && typeof e.data === "object" ? { data: e.data } : {}),
      createdAt: typeof e.createdAt === "string" ? e.createdAt : at,
      updatedAt: typeof e.updatedAt === "string" ? e.updatedAt : at,
    });
    n++;
  }
  return n;
}

const clip = (s: unknown, n: number) => {
  const t = String(s ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export type CanonUpsert = {
  key: string;
  kind: CanonKind;
  text: string;
  status?: string | null;
  source: string;
  visibility?: CanonVisibility;
  sessionId?: string | null;
  data?: Record<string, unknown>;
};

/**
 * Engine write: insert or update the fact with this key. A DM-deleted fact stays deleted; a
 * DM-edited fact keeps the DM's wording (status/data still follow the engine).
 */
export function upsertCanon(db: Db, campaignId: string, u: CanonUpsert): CanonEntry | null {
  const text = clip(u.text, 400);
  if (!text) return null;
  const now = new Date().toISOString();
  const prev = byKey(db, campaignId, u.key);
  if (prev?.deleted) return prev;
  if (prev) {
    const next: CanonEntry = {
      ...prev,
      text: prev.dmEdited ? prev.text : text,
      status: u.status !== undefined ? u.status : prev.status,
      data: u.data ? { ...(prev.data ?? {}), ...u.data } : prev.data,
      // Visibility only ever widens from engine events (a DM-only fact that becomes public).
      visibility: prev.visibility === "dm" && u.visibility === "table" ? "table" : prev.visibility,
      updatedAt: now,
    };
    if (next.text === prev.text && next.status === prev.status && JSON.stringify(next.data) === JSON.stringify(prev.data) && next.visibility === prev.visibility) return prev;
    return save(db, next);
  }
  return save(db, {
    id: randomUUID(),
    campaignId,
    sessionId: u.sessionId ?? null,
    kind: u.kind,
    key: u.key,
    text,
    status: u.status ?? null,
    source: u.source,
    visibility: u.visibility ?? "table",
    data: u.data,
    createdAt: now,
    updatedAt: now,
  });
}

export class CanonError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
  }
}

const normKind = (k: unknown): CanonKind => {
  const s = String(k ?? "note") as CanonKind;
  if (!CANON_KINDS.includes(s)) throw new CanonError(`kind must be one of ${CANON_KINDS.join(", ")}`);
  return s;
};

/** DM: add a fact by hand. */
export function addCanon(db: Db, campaignId: string, input: { kind?: string; text?: string; status?: string | null; visibility?: string; sessionId?: string | null }): CanonEntry {
  const text = clip(input.text, 400);
  if (!text) throw new CanonError("text required");
  const now = new Date().toISOString();
  return save(db, {
    id: randomUUID(),
    campaignId,
    sessionId: input.sessionId ?? null,
    kind: normKind(input.kind),
    key: `dm:${randomUUID()}`,
    text,
    status: input.status ? clip(input.status, 40) : null,
    source: "dm",
    visibility: input.visibility === "dm" ? "dm" : "table",
    dmEdited: true,
    createdAt: now,
    updatedAt: now,
  });
}

/** DM: correct a fact (wording, status, kind, who may know it). */
export function editCanon(db: Db, campaignId: string, id: string, patch: { text?: string; status?: string | null; kind?: string; visibility?: string }): CanonEntry {
  const e = getCanon(db, campaignId, id);
  if (!e || e.deleted) throw new CanonError("Not found", 404);
  const next: CanonEntry = { ...e, updatedAt: new Date().toISOString() };
  if (patch.text !== undefined) {
    const t = clip(patch.text, 400);
    if (!t) throw new CanonError("text can't be empty");
    next.text = t;
    next.dmEdited = true;
  }
  if (patch.status !== undefined) next.status = patch.status ? clip(patch.status, 40) : null;
  if (patch.kind !== undefined) next.kind = normKind(patch.kind);
  if (patch.visibility !== undefined) next.visibility = patch.visibility === "dm" ? "dm" : "table";
  return save(db, next);
}

/** DM: strike a fact. Soft delete, so the same engine event can't bring it back. */
export function deleteCanon(db: Db, campaignId: string, id: string): CanonEntry {
  const e = getCanon(db, campaignId, id);
  if (!e) throw new CanonError("Not found", 404);
  return save(db, { ...e, deleted: true, updatedAt: new Date().toISOString() });
}

/** Locked adventure secrets never ride along in a table-visible fact. */
function scrubber(db: Db, campaignId: string): (t: string) => string {
  try {
    const st = getAdventureState(db, campaignId);
    if (st && !st.adventure.scripted) return (t) => scrubSecretLeaks(t, st.adventure, st.knownSecrets);
  } catch {
    /* no adventure */
  }
  return (t) => t;
}

/** Facts tied to a journal entry the DM has since hidden (or removed) are no longer table knowledge. */
function hiddenSince(db: Db, e: CanonEntry): boolean {
  const id = e.data?.codexEntryId;
  if (!id) return false;
  try {
    const r = db.$client.prepare(`SELECT hidden FROM codex_entries WHERE id = ?`).get(String(id)) as { hidden: number } | undefined;
    return !r || Boolean(r.hidden);
  } catch {
    return false;
  }
}

/** The compact block injected into every DM turn. */
export function canonPromptBlock(db: Db, campaignId: string, max = 1600): string {
  try {
    const scrub = scrubber(db, campaignId);
    const entries = listCanon(db, campaignId).map((e) => (e.visibility === "table" ? (hiddenSince(db, e) ? { ...e, visibility: "dm" as const } : { ...e, text: scrub(e.text) }) : e));
    return ledgerPromptBlock(entries, { max });
  } catch {
    return "";
  }
}

/** Table-visible facts for recaps (scrubbed of locked secrets). */
export function tableCanon(db: Db, campaignId: string): CanonEntry[] {
  const scrub = scrubber(db, campaignId);
  return listCanon(db, campaignId, { visibility: "table" })
    .filter((e) => !hiddenSince(db, e))
    .map((e) => ({ ...e, text: scrub(e.text) }))
    .filter((e) => e.text.trim());
}

/* ------------------------------------------------------------------ engine observers */

const KNOWN_NAME_KINDS = new Set(["npc"]);

function knownNames(db: Db, campaignId: string): string[] {
  return listCanon(db, campaignId)
    .filter((e) => KNOWN_NAME_KINDS.has(e.kind))
    .map((e) => String(e.data?.name ?? ""))
    .filter(Boolean);
}

function currentPlace(db: Db, campaignId: string): string | null {
  const loc = byKey(db, campaignId, "location");
  return loc && !loc.deleted ? String(loc.data?.title ?? "") || null : null;
}

function recordPromises(db: Db, campaignId: string, sessionId: string | null, text: string, opts: { segments?: any[]; source: string; visibility: CanonVisibility; from?: string }) {
  const promises = rewardPromisesFromText(text, { segments: opts.segments, knownNames: knownNames(db, campaignId) });
  for (const p of promises) {
    const amount = p.coins.map(coinLabel).join(" + ");
    const key = canonKey("reward", p.coins.map(coinLabel).join("+"));
    const prev = byKey(db, campaignId, key);
    const who = p.who ?? (prev?.data?.who as string | undefined) ?? null;
    const lead = who ? `${who} promised ${amount}` : `A reward of ${amount} was offered${opts.from ? ` (${opts.from})` : ""}`;
    upsertCanon(db, campaignId, {
      key,
      kind: "reward",
      text: `${lead} — “${clip(p.quote, 180)}”`,
      status: prev?.status === "paid" ? "paid" : "promised",
      source: opts.source,
      visibility: opts.visibility,
      sessionId,
      data: { who, coins: p.coins },
    });
  }
}

/** Coins handed over (a loot pile, a reward) settle a matching promise. */
function settlePromises(db: Db, campaignId: string, text: string, how: string) {
  const paid = coinsInText(text);
  if (!paid.length) return;
  for (const e of listCanon(db, campaignId).filter((x) => x.kind === "reward" && x.status !== "paid")) {
    const owed = (e.data?.coins as any[]) ?? coinsInText(e.text);
    if (!owed.some((o: any) => paid.some((p) => p.unit === o.unit && p.amount >= o.amount))) continue;
    upsertCanon(db, campaignId, { key: e.key, kind: "reward", text: e.dmEdited ? e.text : `${e.text.replace(/ — paid.*$/, "")} — paid (${clip(how, 80)})`, status: "paid", source: e.source });
  }
}

function onEvent(db: Db, ev: { sessionId: string; kind: string; payload: any }) {
  const campaignId = campaignForSession(db, ev.sessionId);
  if (!campaignId) return;
  const p = ev.payload ?? {};
  const sid = ev.sessionId;
  const privateEv = Boolean(p.private || p.dmOnly || p.whisper || p.to || p.visibility === "dm" || p.visibility === "private");
  switch (ev.kind) {
    case "assistant_message": {
      if (!p.text) return;
      recordPromises(db, campaignId, sid, String(p.text), { segments: Array.isArray(p.segments) ? p.segments : undefined, source: "narration", visibility: privateEv ? "dm" : "table" });
      return;
    }
    case "handout":
    case "dm_handout": {
      const h = p.handoutId ? getHandout(db, String(p.handoutId)) : null;
      const vis: CanonVisibility = ev.kind === "handout" ? "table" : "dm";
      upsertCanon(db, campaignId, {
        key: canonKey("handout", p.handoutId ?? p.title),
        kind: "handout",
        text: `Handout “${clip(p.title, 80)}”${h?.body ? `: ${clip(h.body, 200)}` : ""}${vis === "dm" ? ` (to ${clip((p.text ?? "").replace(/^.*? for /, "").replace(/:.*$/, ""), 60)})` : ""}`,
        source: "handout",
        visibility: vis,
        sessionId: sid,
      });
      if (h?.body) recordPromises(db, campaignId, sid, h.body, { source: "handout", visibility: vis, from: `handout “${clip(h.title, 60)}”` });
      return;
    }
    case "loot_found": {
      upsertCanon(db, campaignId, { key: canonKey("loot", p.lootId), kind: "item", text: String(p.text ?? "").replace(/\s*Divide it from the Loot card\.?$/, ""), source: "loot", sessionId: sid });
      settlePromises(db, campaignId, String(p.text ?? ""), String(p.text ?? "").replace(/:.*$/, ""));
      return;
    }
    case "loot_split": {
      if (!p.lootId) return;
      upsertCanon(db, campaignId, { key: canonKey("loot-split", p.lootId), kind: "item", text: String(p.text ?? ""), source: "loot", sessionId: sid });
      return;
    }
    case "codex_event": {
      const title = clip(p.title, 100);
      if (!title) return;
      if (p.type === "npc") {
        upsertCanon(db, campaignId, { key: canonKey("npc", title), kind: "npc", text: `Met ${title}${p.role ? `, ${clip(p.role, 60)}` : ""}${currentPlace(db, campaignId) ? ` (at ${currentPlace(db, campaignId)})` : ""}.`, source: "journal", sessionId: sid, data: { name: title, ...(p.entryId ? { codexEntryId: p.entryId } : {}) } });
      } else if (p.type === "npc-revealed") {
        upsertCanon(db, campaignId, { key: canonKey("npc", title), kind: "npc", text: clip(p.text || `${title}'s real name came out.`, 200), source: "journal", sessionId: sid, data: { name: title, ...(p.entryId ? { codexEntryId: p.entryId } : {}) } });
      } else if (p.type === "quest") {
        const status = p.status === "completed" || p.status === "failed" ? p.status : "active";
        upsertCanon(db, campaignId, { key: canonKey("quest", title), kind: "quest", text: `${title}${p.summary ? ` — ${clip(p.summary, 160)}` : ""}`, status, source: "journal", sessionId: sid, data: p.entryId ? { codexEntryId: p.entryId } : undefined });
      } else if (p.type === "clue") {
        upsertCanon(db, campaignId, { key: canonKey("clue", title), kind: "secret", text: `Clue: ${title}${p.summary ? ` — ${clip(p.summary, 160)}` : ""}`, source: "journal", sessionId: sid, data: p.entryId ? { codexEntryId: p.entryId } : undefined });
      } else if (p.type === "item") {
        upsertCanon(db, campaignId, { key: canonKey("item", title), kind: "item", text: `${p.holder ? `${clip(p.holder, 40)} has` : "The party found"} ${title}${p.summary ? ` — ${clip(p.summary, 120)}` : ""}`, source: "journal", sessionId: sid, data: p.entryId ? { codexEntryId: p.entryId } : undefined });
      } else if (p.type === "place") {
        noteLocation(db, campaignId, sid, title, "journal");
      }
      return;
    }
    case "tool_result": {
      const r = p.result ?? {};
      if (r.ok === false) return;
      const a = p.args ?? {};
      if (p.name === "introduce_npc" || p.name === "update_npc") {
        const name = clip(a.new_name || a.name, 100);
        if (!name) return;
        const oldKey = canonKey("npc", a.name);
        const key = canonKey("npc", name);
        const prev = byKey(db, campaignId, key) ?? byKey(db, campaignId, oldKey);
        if (!prev && p.name === "update_npc") return;
        const disp = typeof a.disposition === "string" ? clip(a.disposition, 30).toLowerCase() : undefined;
        if (prev && prev.key !== key && a.new_name) {
          upsertCanon(db, campaignId, { key: prev.key, kind: "npc", text: `${prev.text.replace(/\.$/, "")} — revealed as ${name}.`, status: disp ?? prev.status, source: "tool:update_npc", data: { name } });
          return;
        }
        const role = clip(a.role, 60);
        const where = clip(a.location, 60) || currentPlace(db, campaignId);
        upsertCanon(db, campaignId, {
          key,
          kind: "npc",
          text: prev ? prev.text : `Met ${name}${role ? `, ${role}` : ""}${where ? ` (at ${where})` : ""}.`,
          status: disp ?? prev?.status ?? null,
          source: `tool:${p.name}`,
          sessionId: sid,
          visibility: a.hidden ? "dm" : "table",
          data: { name, ...(a.location ? { location: clip(a.location, 60) } : {}) },
        });
        return;
      }
      if (p.name === "adventure_reveal") {
        const newly: string[] = Array.isArray(r.data?.newly) ? r.data.newly : [];
        if (!newly.length) return;
        const st = getAdventureState(db, campaignId);
        const labels = new Map((st ? adventureSecrets(st.adventure) : []).map((s) => [s.id, s.label] as const));
        for (const id of newly) {
          const label = labels.get(id) ?? id.replace(/^clue:/, "").replace(/-/g, " ");
          upsertCanon(db, campaignId, { key: canonKey("secret", id), kind: "secret", text: `Discovered ${label}${a.reason ? ` — ${clip(a.reason, 160)}` : ""}.`, source: "adventure", sessionId: sid, data: { secretId: id } });
        }
        return;
      }
      if (p.name === "adventure_scene") {
        const title = clip(r.data?.scene, 100);
        if (title) noteLocation(db, campaignId, sid, title, "adventure", String(a.scene_id ?? ""));
        return;
      }
      return;
    }
    case "scene_travel": {
      if (p.title) noteLocation(db, campaignId, sid, clip(p.title, 100), "adventure", String(p.sceneId ?? ""));
      return;
    }
    case "xp_award":
      return;
    default:
      return;
  }
}

function noteLocation(db: Db, campaignId: string, sessionId: string | null, title: string, source: string, sceneId?: string) {
  const prev = byKey(db, campaignId, "location");
  if (prev && !prev.deleted && String(prev.data?.title ?? "").toLowerCase() === title.toLowerCase()) return;
  const from = prev && !prev.deleted ? String(prev.data?.title ?? "") : "";
  upsertCanon(db, campaignId, {
    key: "location",
    kind: "place",
    text: `The party is at ${title}${from ? ` (came from ${from})` : ""}.`,
    status: "current",
    source,
    sessionId,
    data: { title, ...(sceneId ? { sceneId } : {}) },
  });
  upsertCanon(db, campaignId, { key: canonKey("visited", title), kind: "place", text: `Visited ${title}.`, status: "visited", source, sessionId, data: { title } });
}

/* ------------------------------------------------------------------ combat tracker */

const baseName = (n: string) => String(n ?? "").replace(/\s+\d+$/, "").trim();

function foeGroups(names: string[]) {
  const m = new Map<string, number>();
  for (const n of names) m.set(baseName(n), (m.get(baseName(n)) ?? 0) + 1);
  return [...m].map(([n, c]) => (c > 1 ? `${n} ×${c}` : n)).join(", ");
}

function combatText(d: any): string {
  const vs = `Fight vs ${d.foes?.length ? foeGroups(d.foes.map((f: any) => f.name)) : "foes"}${d.where ? ` at ${d.where}` : ""}`;
  const bits: string[] = [];
  if (d.slain?.length) bits.push(`${d.slain.join(", ")} ${d.slain.length > 1 ? "were" : "was"} slain`);
  if (d.fled?.length) bits.push(`${d.fled.join(", ")} fled`);
  if (d.downPcs?.length) bits.push(`${d.downPcs.join(", ")} fell unconscious`);
  if (d.status === "ended") {
    const standing: any[] = d.standing ?? [];
    if (!standing.length) bits.push("ended with every foe down");
    else {
      const untouched = standing.filter((s) => !(s.maxHp > 0) || s.hp >= s.maxHp).map((s) => s.name);
      const hurt = standing.filter((s) => s.maxHp > 0 && s.hp < s.maxHp).map((s) => `${s.name} wounded (${s.hp}/${s.maxHp} HP)`);
      bits.push(`ended with ${[untouched.length ? `${untouched.join(", ")} untouched` : "", hurt.join(", ")].filter(Boolean).join(" and ")} still standing — no foe fled`);
    }
  } else bits.push("still under way");
  return `${vs}: ${bits.join("; ")}.`;
}

/** Called from recordCombat next to the codex: fight start, deaths, flights and the end state. */
export function observeCombatCanon(db: Db, campaignId: string, prev: any, next: any) {
  if (!next?.id || !Array.isArray(next.combatants)) return;
  try {
    const key = canonKey("combat", next.id);
    const old = byKey(db, campaignId, key);
    const d: any = { ...(old?.data ?? {}) };
    const foes = (next.combatants as any[]).filter((c) => !c.isPc);
    d.foes = d.foes?.length ? d.foes : foes.map((c) => ({ id: c.id, name: c.name, maxHp: c.maxHp ?? null }));
    for (const f of foes) if (!d.foes.some((x: any) => x.id === f.id)) d.foes.push({ id: f.id, name: f.name, maxHp: f.maxHp ?? null });
    d.where ??= currentPlace(db, campaignId);
    d.slain ??= [];
    d.fled ??= [];
    d.downPcs ??= [];
    if (prev && prev.id === next.id) {
      const before = new Map<string, any>((prev.combatants ?? []).map((c: any) => [c.id, c]));
      const nowIds = new Set((next.combatants as any[]).map((c) => c.id));
      for (const c of next.combatants as any[]) {
        const o = before.get(c.id);
        if (!o || !(o.hp > 0) || c.hp > 0) continue;
        if (c.isPc) d.downPcs.includes(c.name) || d.downPcs.push(c.name);
        else d.slain.includes(c.name) || d.slain.push(c.name);
      }
      for (const o of prev.combatants as any[]) if (!nowIds.has(o.id) && o.hp > 0 && !o.isPc && !d.fled.includes(o.name)) d.fled.push(o.name);
    }
    d.status = next.status === "ended" ? "ended" : "active";
    if (d.status === "ended") d.standing = foes.filter((c) => c.hp > 0).map((c) => ({ name: c.name, hp: c.hp, maxHp: c.maxHp ?? null }));
    if (!old && d.status === "ended" && !(prev && prev.id === next.id)) return; // a stale ended fight replayed at boot
    upsertCanon(db, campaignId, { key, kind: "combat", text: combatText(d), status: d.status, source: "combat", sessionId: next.sessionId ?? null, data: d });
  } catch {
    /* the ledger never breaks combat */
  }
}

/** Wire the ledger to a database's event log (once per db). */
const wired = new WeakSet<object>();
export function registerCanon(db: Db) {
  if (wired.has(db)) return;
  wired.add(db);
  ensure(db);
  observeEvents(db, (ev) => onEvent(db, ev));
}
