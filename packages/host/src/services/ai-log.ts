import { randomUUID } from "node:crypto";
import type { Db } from "../db/client.js";
import { appendEvent } from "./event-log.js";
import { publish } from "./realtime.js";

/**
 * DM override: every AI ruling / world effect is logged with the exact rows it changed (before → after) so the DM
 * can undo it (an event-sourced revert of just that ruling's effects) or overrule it with a custom ruling.
 *
 * Effects are captured generically by snapshotting the campaign's mutable state around the ruling and diffing,
 * so new tools / the referee / reactive-world effects are covered without per-tool inverse code.
 */
type Spec = { table: string; key: string[]; where: string };
const SPECS: Spec[] = [
  { table: "characters", key: ["id"], where: "campaign_id = ?" },
  { table: "battle_maps", key: ["id"], where: "campaign_id = ?" },
  { table: "live_combats", key: ["campaign_id"], where: "campaign_id = ?" },
  { table: "codex_entries", key: ["id"], where: "campaign_id = ?" },
  { table: "loot", key: ["id"], where: "campaign_id = ?" },
  { table: "handouts", key: ["id"], where: "campaign_id = ?" },
  { table: "shops", key: ["id"], where: "campaign_id = ?" },
  { table: "campaign_adventures", key: ["campaign_id"], where: "campaign_id = ?" },
  { table: "campaign_audio", key: ["campaign_id"], where: "campaign_id = ?" },
  { table: "reputation", key: ["id"], where: "campaign_id = ?" },
  { table: "deeds", key: ["id"], where: "campaign_id = ?" },
  // Extension point for the reactive world (props, fire, stimuli) — any table with a campaign_id column.
  { table: "world_state", key: ["id"], where: "campaign_id = ?" },
];
export function registerLoggedTable(table: string, key: string[] = ["id"]) {
  if (!SPECS.some((s) => s.table === table)) SPECS.push({ table, key, where: "campaign_id = ?" });
}

export type Snapshot = Map<string, string>; // "table|key" → row JSON
export type Effect = { table: string; key: Record<string, unknown>; before: Record<string, unknown> | null; after: Record<string, unknown> | null };
export type AiLogEntry = {
  id: string;
  campaignId: string;
  sessionId: string | null;
  source: string;
  title: string;
  summary: string[];
  effects: Effect[];
  status: "applied" | "reverted" | "overruled";
  overrule: string;
  eventId: string | null;
  createdAt: string;
  resolvedAt: string | null;
};

function ensure(db: Db) {
  db.$client.exec(`CREATE TABLE IF NOT EXISTS ai_turn_log (
    id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, session_id TEXT, source TEXT NOT NULL, title TEXT NOT NULL,
    summary_json TEXT NOT NULL, effects_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'applied', overrule TEXT NOT NULL DEFAULT '',
    event_id TEXT, created_at TEXT NOT NULL, resolved_at TEXT, resolved_by TEXT);
  CREATE INDEX IF NOT EXISTS ai_turn_log_campaign ON ai_turn_log(campaign_id, created_at);`);
}

function tableExists(db: Db, t: string) {
  return Boolean(db.$client.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t));
}
const rowKey = (spec: Spec, row: any) => `${spec.table}|${spec.key.map((k) => String(row[k])).join("|")}`;

export function snapshotCampaign(db: Db, campaignId: string): Snapshot {
  const snap: Snapshot = new Map();
  for (const spec of SPECS) {
    if (!tableExists(db, spec.table)) continue;
    for (const row of db.$client.prepare(`SELECT * FROM ${spec.table} WHERE ${spec.where}`).all(campaignId) as any[]) snap.set(rowKey(spec, row), JSON.stringify(row));
  }
  return snap;
}

export function diffSnapshots(before: Snapshot, after: Snapshot): Effect[] {
  const out: Effect[] = [];
  for (const k of new Set([...before.keys(), ...after.keys()])) {
    const b = before.get(k) ?? null;
    const a = after.get(k) ?? null;
    if (b === a) continue;
    const [table] = k.split("|");
    const spec = SPECS.find((s) => s.table === table)!;
    const any = JSON.parse((a ?? b)!);
    out.push({ table, key: Object.fromEntries(spec.key.map((c) => [c, any[c]])), before: b ? JSON.parse(b) : null, after: a ? JSON.parse(a) : null });
  }
  return out;
}

/** Human-readable effect lines for the DM's ruling log. */
export function describeEffects(effects: Effect[]): string[] {
  const out: string[] = [];
  for (const e of effects) {
    const b: any = e.before, a: any = e.after;
    if (e.table === "characters" && b && a) {
      const sb = JSON.parse(b.sheet_json ?? "{}"), sa = JSON.parse(a.sheet_json ?? "{}");
      const bits: string[] = [];
      if (sb.currentHp !== sa.currentHp) bits.push(`HP ${sb.currentHp}→${sa.currentHp}`);
      const cb: string[] = sb.conditions ?? [], ca: string[] = sa.conditions ?? [];
      for (const c of ca) if (!cb.includes(c)) bits.push(`+${c}`);
      for (const c of cb) if (!ca.includes(c)) bits.push(`−${c}`);
      if (JSON.stringify(sb.spellState ?? sb.spellbook ?? null) !== JSON.stringify(sa.spellState ?? sa.spellbook ?? null)) bits.push("spell slots / concentration");
      if (JSON.stringify(sb.coins ?? sb.gold) !== JSON.stringify(sa.coins ?? sa.gold)) bits.push("coins");
      if (JSON.stringify(sb.inventory ?? []) !== JSON.stringify(sa.inventory ?? [])) bits.push("inventory");
      if (sb.xp !== sa.xp || sb.level !== sa.level || sb.pendingLevels !== sa.pendingLevels) bits.push("xp / level");
      out.push(`${a.name}: ${bits.join(", ") || "sheet changed"}`);
    } else if (e.table === "live_combats") out.push(!b ? "Fight started" : !a ? "Fight ended" : "Initiative tracker changed");
    else if (e.table === "battle_maps") out.push(!b ? "Battle map created" : "Battle map changed (tokens, fog or light)");
    else if (e.table === "codex_entries") out.push(`${!b ? "Journal +" : "Journal ~"} ${(a ?? b).title}`);
    else if (e.table === "loot") out.push(!b ? "Treasure pile created" : "Treasure pile changed");
    else if (e.table === "handouts") out.push(!b ? `Handout: ${(a ?? b).title}` : "Handout changed");
    else if (e.table === "shops") out.push(!b ? `Shop opened: ${(a ?? b).name}` : `Shop changed: ${(a ?? b).name}`);
    else if (e.table === "reputation") out.push(!b ? `Reputation: ${a.name} ${a.score}` : a ? `Reputation: ${a.name} ${b.score}→${a.score}${a.wanted !== b.wanted ? `, wanted ${b.wanted}→${a.wanted}` : ""}` : `Reputation removed: ${b.name}`);
    else if (e.table === "deeds") out.push(!b ? `Deed: ${a.text}` : "Deed changed");
    else if (e.table === "campaign_audio") out.push("Scene mood changed");
    else if (e.table === "campaign_adventures") out.push("Adventure scene advanced");
    else if (e.table === "canon_ledger") out.push(`${!b ? "Canon +" : "Canon ~"} ${String(JSON.parse(String((a ?? b).data_json ?? "{}")).text ?? "").slice(0, 60)}`);
    else out.push(`${e.table} changed`);
  }
  return out;
}

const rowToRuling = (r: any): AiLogEntry => ({
  id: r.id,
  campaignId: r.campaign_id,
  sessionId: r.session_id,
  source: r.source,
  title: r.title,
  summary: JSON.parse(r.summary_json),
  effects: JSON.parse(r.effects_json),
  status: r.status,
  overrule: r.overrule,
  eventId: r.event_id,
  createdAt: r.created_at,
  resolvedAt: r.resolved_at,
});

export function logAiTurn(db: Db, input: { campaignId: string; sessionId: string | null; source: string; title: string; effects: Effect[]; eventId?: string | null; extraSummary?: string[] }): AiLogEntry | null {
  ensure(db);
  if (!input.effects.length && !input.extraSummary?.length) return null;
  const id = randomUUID();
  const summary = [...(input.extraSummary ?? []), ...describeEffects(input.effects)];
  db.$client
    .prepare("INSERT INTO ai_turn_log (id, campaign_id, session_id, source, title, summary_json, effects_json, status, event_id, created_at) VALUES (?,?,?,?,?,?,?,'applied',?,?)")
    .run(id, input.campaignId, input.sessionId, input.source, input.title.slice(0, 160), JSON.stringify(summary), JSON.stringify(input.effects), input.eventId ?? null, new Date().toISOString());
  publish(input.campaignId, { type: "override", entryId: id, action: "logged" });
  return getAiLogEntry(db, input.campaignId, id);
}

/** Wrap any AI/referee/world effect: everything `fn` changes becomes one undoable ruling. */
export async function withAiLog<T>(db: Db, meta: { campaignId: string; sessionId: string | null; source: string; title: string }, fn: () => Promise<T> | T): Promise<{ result: T; ruling: AiLogEntry | null }> {
  const before = snapshotCampaign(db, meta.campaignId);
  const result = await fn();
  const effects = diffSnapshots(before, snapshotCampaign(db, meta.campaignId));
  return { result, ruling: logAiTurn(db, { ...meta, effects }) };
}

export function getAiLogEntry(db: Db, campaignId: string, id: string): AiLogEntry | null {
  ensure(db);
  const r = db.$client.prepare("SELECT * FROM ai_turn_log WHERE campaign_id = ? AND id = ?").get(campaignId, id);
  return r ? rowToRuling(r) : null;
}
export function listAiLog(db: Db, campaignId: string, limit = 30): AiLogEntry[] {
  ensure(db);
  return (db.$client.prepare("SELECT * FROM ai_turn_log WHERE campaign_id = ? ORDER BY created_at DESC LIMIT ?").all(campaignId, limit) as any[]).map(rowToRuling);
}

function currentRow(db: Db, e: Effect): Record<string, unknown> | null {
  if (!tableExists(db, e.table)) return null;
  const cols = Object.keys(e.key);
  return (db.$client.prepare(`SELECT * FROM ${e.table} WHERE ${cols.map((c) => `${c} = ?`).join(" AND ")}`).get(...cols.map((c) => e.key[c])) as any) ?? null;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Merge object fields: fields the ruling changed go back (if untouched since); later changes to other fields stay. */
function mergeObj(b: any, a: any, c: any): { ok: boolean; v: any } {
  const out: any = { ...c };
  for (const k of new Set([...Object.keys(b ?? {}), ...Object.keys(a ?? {})])) {
    if (same(b?.[k], a?.[k])) continue; // the ruling didn't touch it
    if (same(c?.[k], a?.[k])) {
      if (b?.[k] === undefined) delete out[k];
      else out[k] = b[k];
    } else return { ok: false, v: null }; // both the ruling and someone later changed this field
  }
  return { ok: true, v: out };
}
export function mergeBack(before: Record<string, unknown> | null, after: Record<string, unknown> | null, cur: Record<string, unknown> | null): { ok: boolean; row: Record<string, unknown> | null } {
  if (!before || !after || !cur) return { ok: false, row: null };
  const row: Record<string, unknown> = { ...cur };
  for (const col of Object.keys(after)) {
    if (same(before[col], after[col])) continue;
    if (same(cur[col], after[col])) row[col] = before[col];
    else if (col === "updated_at") row[col] = new Date().toISOString();
    else if (col.endsWith("_json") && typeof before[col] === "string" && typeof after[col] === "string" && typeof cur[col] === "string") {
      let m: { ok: boolean; v: any };
      try {
        m = mergeObj(JSON.parse(before[col] as string), JSON.parse(after[col] as string), JSON.parse(cur[col] as string));
      } catch {
        return { ok: false, row: null };
      }
      if (!m.ok) return { ok: false, row: null };
      row[col] = JSON.stringify(m.v);
    } else return { ok: false, row: null };
  }
  return { ok: true, row };
}

export class AiLogError extends Error {
  constructor(msg: string, public status = 400) {
    super(msg);
  }
}

/**
 * Revert one ruling: each row it touched goes back to its "before" state — unless something else changed that row
 * since (then it's reported as a conflict and left alone, or overwritten with force). Runs in one transaction.
 */
/** Light-weight undo for stores that aren't snapshotted (long-session memory soft-deletes by turn). */
const revertListeners: Array<(db: Db, campaignId: string, entryId: string) => void> = [];
export function onAiRevert(fn: (db: Db, campaignId: string, entryId: string) => void) {
  if (!revertListeners.includes(fn)) revertListeners.push(fn);
}

export function revertAiEntry(db: Db, campaignId: string, id: string, opts: { force?: boolean; userId: string; status?: "reverted" | "overruled"; overrule?: string }) {
  const r = getAiLogEntry(db, campaignId, id);
  if (!r) throw new AiLogError("Not found", 404);
  if (r.status !== "applied") throw new AiLogError(`Already ${r.status}`, 409);
  const reverted: Effect[] = [];
  const conflicts: Array<{ table: string; key: Record<string, unknown>; label: string }> = [];
  const tx = db.$client.transaction(() => {
    for (const e of [...r.effects].reverse()) {
      const cur = currentRow(db, e);
      const cols = Object.keys(e.key);
      const where = cols.map((c) => `${c} = ?`).join(" AND ");
      let target: Record<string, unknown> | null;
      if (same(cur, e.after) || opts.force) target = e.before;
      else {
        // Something else touched this row since: undo only this ruling's field changes (3-way merge).
        const m = mergeBack(e.before, e.after, cur);
        if (!m.ok) {
          conflicts.push({ table: e.table, key: e.key, label: describeEffects([e])[0] });
          continue;
        }
        target = m.row;
      }
      if (!target) db.$client.prepare(`DELETE FROM ${e.table} WHERE ${where}`).run(...cols.map((c) => e.key[c]));
      else {
        const names = Object.keys(target);
        db.$client.prepare(`INSERT OR REPLACE INTO ${e.table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).run(...names.map((n) => (target as any)[n]));
      }
      reverted.push(e);
    }
    db.$client
      .prepare("UPDATE ai_turn_log SET status = ?, overrule = ?, resolved_at = ?, resolved_by = ? WHERE id = ?")
      .run(opts.status ?? "reverted", (opts.overrule ?? "").slice(0, 600), new Date().toISOString(), opts.userId, id);
  });
  tx();
  for (const fn of revertListeners) {
    try {
      fn(db, campaignId, id);
    } catch {
      /* listeners never block an undo */
    }
  }
  return { ruling: getAiLogEntry(db, campaignId, id)!, reverted, conflicts };
}

/** After a revert, in-memory mirrors (live combat) and every screen must catch up. */
export type RevertHooks = { reloadCombat?: (campaignId: string) => void };

export function undoAiEntry(db: Db, campaignId: string, id: string, opts: { force?: boolean; userId: string; hooks?: RevertHooks }) {
  const out = revertAiEntry(db, campaignId, id, { ...opts, status: "reverted" });
  afterRevert(db, campaignId, out.ruling, out.reverted, opts.hooks);
  if (out.ruling.sessionId) appendEvent(db, out.ruling.sessionId, "ai_undone", { entryId: id, text: `↶ The DM undid that ruling (${out.ruling.title.slice(0, 80)}) — it didn't happen.` });
  publish(campaignId, { type: "override", entryId: id, action: "reverted" });
  return out;
}

/** Overrule: optionally roll the effects back, then post the DM's own ruling — canon from here on. */
export function overruleAiEntry(db: Db, campaignId: string, id: string, opts: { text: string; revert?: boolean; force?: boolean; userId: string; hooks?: RevertHooks }) {
  const text = String(opts.text ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 600);
  if (!text) throw new AiLogError("Write your ruling");
  let out: ReturnType<typeof revertAiEntry>;
  if (opts.revert !== false) {
    out = revertAiEntry(db, campaignId, id, { force: opts.force, userId: opts.userId, status: "overruled", overrule: text });
    afterRevert(db, campaignId, out.ruling, out.reverted, opts.hooks);
  } else {
    const r = getAiLogEntry(db, campaignId, id);
    if (!r) throw new AiLogError("Not found", 404);
    if (r.status !== "applied") throw new AiLogError(`Already ${r.status}`, 409);
    db.$client.prepare("UPDATE ai_turn_log SET status = 'overruled', overrule = ?, resolved_at = ?, resolved_by = ? WHERE id = ?").run(text, new Date().toISOString(), opts.userId, id);
    out = { ruling: getAiLogEntry(db, campaignId, id)!, reverted: [], conflicts: [] };
  }
  if (out.ruling.sessionId) appendEvent(db, out.ruling.sessionId, "ai_overruled", { entryId: id, text: `DM ruling: ${text}`, ruling: text });
  publish(campaignId, { type: "override", entryId: id, action: "overruled" });
  return out;
}

function afterRevert(db: Db, campaignId: string, r: AiLogEntry, reverted: Effect[], hooks?: RevertHooks) {
  const tables = new Set(reverted.map((e) => e.table));
  if (tables.has("live_combats")) hooks?.reloadCombat?.(campaignId);
  if (tables.has("characters")) publish(campaignId, { type: "character", characterId: null, reason: "ruling-undo" });
  if (tables.has("battle_maps")) {
    const active = db.$client.prepare("SELECT id FROM battle_maps WHERE campaign_id = ? AND active = 1").get(campaignId) as any;
    publish(campaignId, { type: "battlemap", mapId: active?.id ?? null, version: Date.now(), active: Boolean(active), reason: "ruling-undo" });
  }
  for (const e of reverted.filter((x) => x.table === "codex_entries")) publish(campaignId, { type: "codex", entryId: String(e.key.id), kind: String((e.after ?? e.before as any)?.kind ?? "npc"), action: e.before ? "upsert" : "delete" });
  if (tables.has("reputation") || tables.has("deeds")) publish(campaignId, { type: "consequences", at: new Date().toISOString() });
  void r;
}

/** Overrules/undos since the DM last spoke, for the AI's context (canon from the human DM). */
export function overrideContext(db: Db, campaignId: string, max = 4): string {
  ensure(db);
  const rows = (db.$client.prepare("SELECT * FROM ai_turn_log WHERE campaign_id = ? AND status != 'applied' ORDER BY resolved_at DESC LIMIT ?").all(campaignId, max) as any[]).map(rowToRuling);
  if (!rows.length) return "";
  return [
    "DM overrides (the human DM's word is final — never contradict these, and don't re-apply undone effects):",
    ...rows.map((r) => (r.status === "overruled" ? `- Overruled your ruling on "${r.title}": ${r.overrule}` : `- Undid your ruling on "${r.title}" — those effects did not happen.`)),
  ].join("\n");
}
