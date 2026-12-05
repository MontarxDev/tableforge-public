import { parseLooseJson } from "../loose-json.js";
import type { ChatMessage } from "../ollama.js";
import { messageTokens, requestTokens, toolsTokens } from "./tokens.js";

/**
 * Long-session memory M0: in-turn overflow guard. Ollama's truncation drops non-system messages from the
 * FRONT when a request overflows num_ctx, and in our layout the first non-system message is the player's
 * request. This guard runs before every model call and keeps the request under budget itself:
 *   1. old tool results → one-line summaries (newest round kept verbatim),
 *   2. the RECALLED section of the memory message is dropped,
 *   3. the RECENT TABLE section is trimmed from its oldest lines,
 *   4. old assistant tool-call arguments are shortened.
 * Pinned, never touched: every system message's static head (index 0), the player's message.
 */
export type GuardResult = { before: number; after: number; actions: string[]; overBudget: boolean };

export function compactToolResult(content: string | null, name?: string): string {
  const raw = content ?? "";
  let ok: unknown = undefined;
  let error: string | undefined;
  let gist = "";
  try {
    const j: any = parseLooseJson(raw);
    if (!j || typeof j !== "object") throw new Error("not an object");
    ok = j?.ok;
    error = typeof j?.error === "string" ? j.error : undefined;
    gist = String(j?.summary ?? j?.text ?? j?.error ?? j?.message ?? j?.total ?? "").slice(0, 120);
  } catch {
    gist = raw.slice(0, 120);
  }
  // Keep `error` so a compacted repair hint can still be read by the model (and by the repair loop).
  return JSON.stringify({ compacted: true, name, ...(ok !== undefined ? { ok } : {}), ...(error ? { error } : {}), gist });
}

function trimSection(text: string, header: string, keepFrac: number): string {
  const i = text.indexOf(header);
  if (i < 0) return text;
  const next = text.indexOf("\n\n## ", i + header.length);
  const end = next < 0 ? text.length : next;
  const body = text.slice(i, end).split("\n");
  const head = body[0];
  const lines = body.slice(1);
  const keep = keepFrac <= 0 ? [] : lines.slice(Math.floor(lines.length * (1 - keepFrac)));
  const replaced = keepFrac <= 0 ? "" : [head, ...keep].join("\n");
  return text.slice(0, i) + replaced + text.slice(end);
}

export function guardRequest(messages: ChatMessage[], tools: unknown[] | undefined, budget: number, pinnedUserIndex: number): GuardResult {
  const before = requestTokens(messages, tools);
  const actions: string[] = [];
  const over = () => requestTokens(messages, tools) > budget;
  if (!over()) return { before, after: before, actions, overBudget: false };

  // 1. compact tool results, oldest first, keeping the newest tool round verbatim.
  let lastAssistant = -1;
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "assistant" && messages[i].tool_calls?.length) { lastAssistant = i; break; }
  for (let i = 0; i < messages.length && over(); i++) {
    const m = messages[i];
    if (m.role !== "tool" || i > lastAssistant || String(m.content).startsWith('{"compacted"')) continue;
    messages[i] = { ...m, content: compactToolResult(m.content, m.name) };
    if (!actions.includes("compact_tool_results")) actions.push("compact_tool_results");
  }
  // Still over: compact the newest round too.
  for (let i = 0; i < messages.length && over(); i++) {
    const m = messages[i];
    if (m.role !== "tool" || String(m.content).startsWith('{"compacted"')) continue;
    messages[i] = { ...m, content: compactToolResult(m.content, m.name) };
    if (!actions.includes("compact_latest_tool_results")) actions.push("compact_latest_tool_results");
  }
  // 2-3. shrink the memory message (a system message after index 0 that carries the memory headers).
  const memIdx = messages.findIndex((m, i) => i > 0 && m.role === "system" && String(m.content).includes("## RECENT TABLE"));
  const memIdx2 = memIdx >= 0 ? memIdx : messages.findIndex((m, i) => i > 0 && m.role === "system" && String(m.content).includes("## SCENE CARD"));
  if (memIdx2 >= 0) {
    if (over() && String(messages[memIdx2].content).includes("## RECALLED")) {
      messages[memIdx2] = { ...messages[memIdx2], content: trimSection(String(messages[memIdx2].content), "## RECALLED", 0) };
      actions.push("drop_recalled");
    }
    for (const frac of [0.5, 0.25, 0]) {
      if (!over()) break;
      messages[memIdx2] = { ...messages[memIdx2], content: trimSection(String(messages[memIdx2].content), "## RECENT TABLE", frac) };
      actions.push(`trim_recent_${frac}`);
    }
  }
  // 4. shorten old assistant tool-call args.
  for (let i = 0; i < messages.length && over(); i++) {
    const m = messages[i];
    if (m.role !== "assistant" || !m.tool_calls?.length || i === lastAssistant) continue;
    messages[i] = { ...m, content: m.content ? String(m.content).slice(0, 200) : m.content, tool_calls: m.tool_calls.map((c) => ({ ...c, function: { ...c.function, arguments: c.function.arguments.length > 160 ? JSON.stringify({ truncated: true }) : c.function.arguments } })) };
    if (!actions.includes("shorten_tool_args")) actions.push("shorten_tool_args");
  }
  void pinnedUserIndex;
  const after = requestTokens(messages, tools);
  return { before, after, actions, overBudget: after > budget };
}

/** Tools a table can't run without: rolls, fights, damage, spells, XP. Never dropped by fitTools. */
export const ESSENTIAL_TOOLS = new Set(["request_check", "roll_dice", "start_encounter", "apply_damage", "next_turn", "end_encounter", "cast_spell", "award_xp", "update_character_hp", "apply_condition"]);

/**
 * Over budget: drop non-essential tool schemas (largest first) before any table memory is trimmed.
 * Returns the tools to offer and the names dropped (the model can still be told about them in prose).
 */
export function fitTools<T extends { function?: { name?: string } }>(messages: ChatMessage[], tools: T[], budget: number, essential: Set<string> = ESSENTIAL_TOOLS): { tools: T[]; dropped: string[] } {
  if (requestTokens(messages, tools) <= budget) return { tools, dropped: [] };
  const kept = [...tools];
  const optional = tools
    .filter((t) => !essential.has(String(t.function?.name ?? "")))
    .map((t) => ({ t, size: toolsTokens([t]) }))
    .sort((a, b) => b.size - a.size);
  const dropped: string[] = [];
  for (const { t } of optional) {
    if (requestTokens(messages, kept) <= budget) break;
    kept.splice(kept.indexOf(t), 1);
    dropped.push(String(t.function?.name ?? "?"));
  }
  return { tools: kept, dropped };
}

export { messageTokens, toolsTokens };
