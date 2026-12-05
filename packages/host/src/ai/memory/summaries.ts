import type { Db } from "../../db/client.js";
import type { OllamaClient } from "../ollama.js";
import { addItem, listItems, resetSinceSummary } from "./store.js";
import { contradictions, recordFacts, type Contradiction, type FactCandidate, type FactReconciler, type Replacement } from "./facts.js";
import { recentLines, clip } from "./block.js";
import type { Embedder } from "../../rules/embedder.js";

/**
 * Long-session memory M4: scene-boundary summaries + rolling session synopsis, written by the same local
 * model at low temperature with a JSON schema, in idle gaps (never while a DM turn is running).
 * Every extracted fact is checked against the canon ledger first: ledger wins, conflicts are flagged
 * to the human DM in co-pilot mode (event dm_memory_conflict) and silently dropped otherwise.
 */
export const SUMMARY_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    facts: { type: "array", items: { type: "object", properties: { entity: { type: "string" }, attribute: { type: "string" }, value: { type: "string" }, text: { type: "string" } }, required: ["entity", "attribute", "value"] } },
    open_threads: { type: "array", items: { type: "string" } },
  },
  required: ["summary", "facts"],
};

export const SUMMARY_PROMPT = [
  "You are the table's record keeper, not the DM. Summarize the scene below for the DM's memory.",
  "Return JSON: summary (3-5 sentences: where, who, what was decided, what changed), facts (entity/attribute/value for lasting changes:",
  "attribute is one of status, location, holder, disposition, allegiance, promised_reward, price, name, other), open_threads (unresolved hooks).",
  "Only state what the transcript says. Never invent outcomes. Player-private whispers are not in the transcript and must not be guessed.",
].join(" ");

export type SummaryResult = { summary: string; facts: FactCandidate[]; conflicts: Contradiction[]; replaced: Replacement[]; synopsis: string };

export async function summarizeScene(
  db: Db,
  ollama: OllamaClient,
  input: { campaignId: string; sessionId: string; dmMode: string; reason: string; reconciler?: FactReconciler; embedder?: Embedder | null; flag?: (kind: string, payload: unknown) => void },
): Promise<SummaryResult | null> {
  // Table-visible transcript only (viewer null → no whispers), since the last summary.
  const lastSummaryTurn = Math.max(0, ...listItems(db, input.campaignId, { kinds: ["summary"] }).map((s) => s.turn));
  const lines = recentLines(db, input.sessionId, input.campaignId, null, { maxEvents: 300 }).slice(-60);
  if (lines.length < 2) return null;
  const transcript = lines.map((l) => `${l.who}: ${clip(l.text.replace(/\s+/g, " "), 500)}`).join("\n");
  let parsed: any;
  try {
    const res = await ollama.chatCompletion({
      messages: [
        { role: "system", content: SUMMARY_PROMPT },
        { role: "user", content: `Scene ended (${input.reason}). Transcript:\n${transcript}` },
      ],
      responseFormat: { type: "json_schema", json_schema: { name: "scene_summary", schema: SUMMARY_SCHEMA } },
      temperature: 0.2,
    });
    const raw = res.choices[0]?.message?.content ?? "";
    parsed = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
  } catch {
    return null;
  }
  const summary = clip(String(parsed?.summary ?? "").trim(), 1200);
  if (!summary) return null;
  const facts: FactCandidate[] = (Array.isArray(parsed.facts) ? parsed.facts : [])
    .filter((f: any) => f?.entity && f?.attribute && f?.value)
    .slice(0, 12)
    .map((f: any) => ({ entity: String(f.entity), attribute: String(f.attribute).toLowerCase(), value: String(f.value), text: String(f.text || `${f.entity} ${f.attribute} ${f.value}`), importance: 0.6, source: "summary" }));
  const conflicts = contradictions(db, input.campaignId, facts);
  const bad = new Set(conflicts.map((c) => c.claim));
  for (const c of conflicts) {
    input.flag?.("dm_memory_conflict", { reason: "summary_vs_ledger", claim: c.claim.text, ledger: c.ledger, source: c.source, kept: "ledger", flagged: input.dmMode === "human_copilot" });
  }
  // A summary claim that contradicts the ledger is cut out of the summary text too.
  const valueRx = (v: string) => (/^(dead|slain|killed)$/i.test(v) ? /\b(dead|died|dies|slain|killed|perish\w*)\b/i : /^alive$/i.test(v) ? /\b(alive|survive\w*|lives)\b/i : new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
  const cleanSummary = conflicts.length
    ? summary.split(/(?<=[.!?])\s+/).filter((s) => !conflicts.some((c) => s.toLowerCase().includes(c.claim.entity.toLowerCase().split(" ")[0]) && valueRx(c.claim.value).test(s))).join(" ")
    : summary;
  addItem(db, { campaignId: input.campaignId, sessionId: input.sessionId, kind: "summary", text: cleanSummary || summary, importance: 0.7, tag: input.reason });
  const replaced = await recordFacts(db, input.campaignId, input.sessionId, facts.filter((f) => !bad.has(f)), { reconciler: input.reconciler, embedder: input.embedder });
  for (const r of replaced.filter((r) => r.conflict)) input.flag?.("dm_memory_conflict", { reason: "fact_replaced", old: r.oldText, new: r.newText, flagged: input.dmMode === "human_copilot" });
  const synopsis = await rollSynopsis(db, ollama, input.campaignId, input.sessionId, cleanSummary || summary);
  resetSinceSummary(db, input.campaignId);
  void lastSummaryTurn;
  return { summary: cleanSummary || summary, facts, conflicts, replaced, synopsis };
}

/** synopsis = summarize(prev synopsis + new scene summary), capped ~800 tokens (~2,900 chars). */
export async function rollSynopsis(db: Db, ollama: OllamaClient | null, campaignId: string, sessionId: string, sceneSummary: string): Promise<string> {
  const prev = [...listItems(db, campaignId, { kinds: ["synopsis"] })].pop();
  let text = prev ? `${prev.text} ${sceneSummary}` : sceneSummary;
  if (text.length > 2900 && ollama) {
    try {
      const res = await ollama.chatCompletion({
        messages: [
          { role: "system", content: "Condense this campaign story-so-far to under 400 words. Keep every named NPC still relevant, every open promise, quest and debt. Never add events." },
          { role: "user", content: text },
        ],
        temperature: 0.2,
      });
      const out = res.choices[0]?.message?.content?.trim();
      if (out) text = out;
    } catch {
      /* fall through to a hard clip */
    }
  }
  text = text.length > 2900 ? "…" + text.slice(-2899) : text;
  const row = addItem(db, { campaignId, sessionId, kind: "synopsis", text, importance: 0.8 });
  if (prev) db.$client.prepare(`UPDATE memory_items SET invalidated_at = ?, superseded_by = ? WHERE id = ?`).run(row.turn, row.id, prev.id);
  return text;
}
