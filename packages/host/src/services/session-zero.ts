import { CONTENT_CATEGORIES, sanitizeLimit, tableGuidance, MAX_LIMITS, type TableSettings } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { getTableSettings, updateTableSettings } from "./table-settings.js";
import { appendEvent, listEvents } from "./event-log.js";
import { publish } from "./realtime.js";

/**
 * Session zero & safety tools: lines/veils any player may add (anonymously), and the X card —
 * a quiet pause any player can tap; the AI steers away without asking who or why.
 */
function ensure(db: Db) {
  db.$client.exec(`CREATE TABLE IF NOT EXISTS table_safety (campaign_id TEXT PRIMARY KEY, xcard_at TEXT, xcard_context TEXT NOT NULL DEFAULT '', turns_since INTEGER NOT NULL DEFAULT 0, taps INTEGER NOT NULL DEFAULT 0)`);
}

/** The X card stays in force for the next 3 AI turns or 30 minutes, whichever comes first. */
export const XCARD_TURNS = 3;
export const XCARD_MS = 30 * 60 * 1000;

export function xcardState(db: Db, campaignId: string, now = Date.now()): { active: boolean; context: string; at: string | null; taps: number } {
  ensure(db);
  const r = db.$client.prepare("SELECT * FROM table_safety WHERE campaign_id = ?").get(campaignId) as any;
  if (!r?.xcard_at) return { active: false, context: "", at: null, taps: r?.taps ?? 0 };
  const active = r.turns_since < XCARD_TURNS && now - Date.parse(r.xcard_at) < XCARD_MS;
  return { active, context: r.xcard_context, at: r.xcard_at, taps: r.taps };
}

function plain(s: string) {
  return String(s ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

/** Tap the X card. Records what was just on screen (for the AI only) — never who tapped it. */
export function tapXcard(db: Db, campaignId: string, sessionId: string | null) {
  ensure(db);
  let context = "";
  if (sessionId) {
    const evs = listEvents(db, sessionId);
    const last = [...evs].reverse().find((e) => e.kind === "assistant_message" || e.kind === "player_message");
    context = plain((last?.payload as any)?.text ?? "").slice(-240);
  }
  const at = new Date().toISOString();
  db.$client
    .prepare(
      `INSERT INTO table_safety (campaign_id, xcard_at, xcard_context, turns_since, taps) VALUES (?, ?, ?, 0, 1)
       ON CONFLICT(campaign_id) DO UPDATE SET xcard_at = excluded.xcard_at, xcard_context = excluded.xcard_context, turns_since = 0, taps = taps + 1`,
    )
    .run(campaignId, at, context || "the most recent scene");
  // A quiet, anonymous line in the story feed so everyone knows the scene will shift.
  const event = sessionId ? appendEvent(db, sessionId, "safety", { xcard: true, text: "✕ X card — the scene moves on. No questions asked." }) : null;
  publish(campaignId, { type: "safety", action: "xcard", at });
  return { at, event };
}

/** Called after each AI turn so the X card fades after a few beats. */
export function noteAiTurn(db: Db, campaignId: string) {
  ensure(db);
  db.$client.prepare("UPDATE table_safety SET turns_since = turns_since + 1 WHERE campaign_id = ?").run(campaignId);
}

/** Prompt block for the DM loop / referee: tone, rule of cool, humour, lines & veils, live X card. */
export function sessionZeroGuidance(db: Db, campaignId: string): string {
  const s = getTableSettings(db, campaignId);
  const x = xcardState(db, campaignId);
  return tableGuidance(s, { xcard: x.active ? { context: x.context } : null });
}

export class LimitError extends Error {
  status = 400;
}

/** Any member may add a line or veil (anonymously); only the DM removes them. */
export function addLimit(db: Db, campaignId: string, list: "lines" | "veils", raw: unknown): TableSettings {
  const v = sanitizeLimit(raw);
  if (!v) throw new LimitError("Describe the limit in a few words");
  const s = getTableSettings(db, campaignId);
  const other = list === "lines" ? s.veils : s.lines;
  if (s[list].some((x) => x.toLowerCase() === v.toLowerCase())) return s;
  if (s[list].length >= MAX_LIMITS) throw new LimitError(`At most ${MAX_LIMITS} ${list}`);
  const patch: Partial<TableSettings> = { [list]: [...s[list], v] };
  // Promoting a veil to a line replaces it (lines are stricter).
  if (list === "lines") patch.veils = other.filter((x) => x.toLowerCase() !== v.toLowerCase());
  const next = updateTableSettings(db, campaignId, patch);
  publish(campaignId, { type: "safety", action: "limits", at: new Date().toISOString() });
  return next;
}

export function removeLimit(db: Db, campaignId: string, list: "lines" | "veils", value: string): TableSettings {
  const s = getTableSettings(db, campaignId);
  const next = updateTableSettings(db, campaignId, { [list]: s[list].filter((x) => x !== value) } as Partial<TableSettings>);
  publish(campaignId, { type: "safety", action: "limits", at: new Date().toISOString() });
  return next;
}

export { CONTENT_CATEGORIES };
