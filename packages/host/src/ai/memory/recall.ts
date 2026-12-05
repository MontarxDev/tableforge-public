import type { Db } from "../../db/client.js";
import { Bm25Index } from "../../rules/bm25.js";
import { dot, type Embedder } from "../../rules/embedder.js";
import { currentTurn, listItems, visibleOnTurn, type MemoryItem } from "./store.js";
import type { RecallLevel } from "./router.js";
import { estimateTokens } from "./tokens.js";

/**
 * Long-session memory M5: hybrid recall. BM25 (proper nouns: NPC and item names) + nomic-embed-text
 * cosine (no-lexical-overlap needles), fused with Reciprocal Rank Fusion, then Generative-Agents-style
 * scoring: α·recency + β·importance + γ·relevance. Privacy filter runs BEFORE ranking so another player's
 * whisper can never be retrieved on your turn. "deep" expands the query with entities found in the first
 * pass (related characters and places) and searches again.
 */
export type RecallHit = { item: MemoryItem; score: number };
export type RecallOpts = { level: RecallLevel; viewerUserId: string | null; embedder?: Embedder | null; k?: number; budgetTokens?: number; extraEntities?: string[] };

const RRF_K = 60;
const W = { recency: 0.25, importance: 0.3, relevance: 0.45 };

export async function recall(db: Db, campaignId: string, query: string, opts: RecallOpts): Promise<RecallHit[]> {
  if (opts.level === "none" || !query.trim()) return [];
  const all = listItems(db, campaignId).filter((it) => visibleOnTurn(it.visibility, opts.viewerUserId) && it.kind !== "synopsis");
  if (!all.length) return [];
  const now = currentTurn(db, campaignId) || Math.max(...all.map((a) => a.turn));
  const k = opts.k ?? (opts.level === "deep" ? 12 : 6);
  const first = await rank(all, query, opts.embedder ?? null, now, opts.viewerUserId);
  let hits = first;
  if (opts.level === "deep") {
    const ents = new Set<string>(opts.extraEntities ?? []);
    for (const h of first.slice(0, 6)) if (h.item.entity) ents.add(h.item.entity);
    if (ents.size) {
      const second = await rank(all, `${query} ${[...ents].join(" ")}`, opts.embedder ?? null, now, opts.viewerUserId);
      const m = new Map<string, RecallHit>();
      for (const h of [...first, ...second]) m.set(h.item.id, { item: h.item, score: Math.max(h.score, m.get(h.item.id)?.score ?? 0) });
      hits = [...m.values()].sort((a, b) => b.score - a.score);
    }
  }
  const out: RecallHit[] = [];
  let used = 0;
  for (const h of hits) {
    if (out.length >= k) break;
    const t = estimateTokens(h.item.text) + 6;
    if (opts.budgetTokens && used + t > opts.budgetTokens) continue;
    used += t;
    out.push(h);
  }
  return out;
}

/** "What do I know…" on your own turn: your private discoveries are the likeliest answer. */
const OWN = /\b(i|me|my|mine)\b/i;
async function rank(items: MemoryItem[], query: string, embedder: Embedder | null, now: number, viewer: string | null = null): Promise<RecallHit[]> {
  const ownBoost = viewer && OWN.test(query) ? 0.15 : 0.05;
  // Entity disambiguation: when the question names someone ("the password Hesk gave us"), memories that
  // mention that name outrank the many look-alike memories ("Nell: the password is …") that only share words.
  const ents = queryEntities(query).map((e) => new RegExp(`\\b${e}\\b`, "i"));
  const bm = new Bm25Index(items.map((it) => ({ id: it.id, fields: [{ text: it.text, weight: 1 }, { text: it.entity ?? "", weight: 2 }] })));
  const lex = bm.search(query, 50);
  const ranks = new Map<string, number>();
  lex.forEach((h, i) => ranks.set(h.id, (ranks.get(h.id) ?? 0) + 1 / (RRF_K + i + 1)));
  if (embedder) {
    try {
      const [q] = await embedder.embed([query], "query");
      const dense = items.filter((it) => it.embedding).map((it) => ({ id: it.id, s: dot(q, it.embedding!) })).sort((a, b) => b.s - a.s).slice(0, 50);
      dense.forEach((h, i) => h.s > 0.3 && ranks.set(h.id, (ranks.get(h.id) ?? 0) + 1 / (RRF_K + i + 1)));
    } catch {
      /* embeddings optional: BM25 only */
    }
  }
  if (!ranks.size) return [];
  const maxR = Math.max(...ranks.values());
  const byId = new Map(items.map((it) => [it.id, it]));
  return [...ranks.entries()]
    .map(([id, r]) => {
      const it = byId.get(id)!;
      const age = Math.max(0, now - it.turn);
      const recency = Math.pow(0.995, age);
      const own = viewer && it.visibility === `player:${viewer}` ? ownBoost : 0;
      const ent = ents.length && ents.some((rx) => rx.test(it.text) || (it.entity ? rx.test(it.entity) : false)) ? 0.6 : 0;
      return { item: it, score: W.recency * recency + W.importance * it.importance + W.relevance * (r / maxR) + own + ent };
    })
    .sort((a, b) => b.score - a.score);
}

const NOT_ENTITY = /^(What|Who|Whom|Whose|Where|When|Why|How|Which|Lord|Lady|Sir|The|Remind|Do|Does|Did|Can|Could|We|Our|Is|Are|Was|Were|Tell|Have|Has|And|But|So|Ok|Okay|Please|Yes|No)$/;
/** Capitalised names in a question (NPCs, places), minus question words and titles. */
export function queryEntities(query: string): string[] {
  return [...new Set((query.match(/\b[A-Z][a-zA-Z'-]{2,}\b/g) ?? []).filter((w) => !NOT_ENTITY.test(w)))];
}

export function recalledSection(hits: RecallHit[]): string {
  if (!hits.length) return "";
  return ["## RECALLED (from earlier play; the canon ledger wins on any conflict)", ...hits.map((h) => `- [turn ${h.item.turn}${h.item.speaker ? `, ${h.item.speaker}` : ""}${h.item.visibility.startsWith("player:") ? ", private to this player" : ""}] ${h.item.text.slice(0, 300)}`)].join("\n");
}

/** The `recall` tool: the DM asks "what did the blacksmith say in session 1?". */
export const RECALL_TOOL = {
  type: "function",
  function: {
    name: "recall",
    description: "Search the campaign's memory (earlier scenes, promises, names, who said what) when the answer isn't in the memory block. Use sparingly; if nothing comes back, say you aren't sure rather than invent.",
    parameters: { type: "object", properties: { query: { type: "string", description: "What to look for, e.g. 'what the blacksmith promised'" } }, required: ["query"] },
  },
} as const;

export async function runRecallTool(db: Db, campaignId: string, args: any, viewerUserId: string | null, embedder?: Embedder | null) {
  const q = String(args?.query ?? "").trim();
  if (!q) return { ok: false, error: "query required" };
  const hits = await recall(db, campaignId, q, { level: "deep", viewerUserId, embedder, k: 8, budgetTokens: 1200 });
  return { ok: true, found: hits.length, memories: hits.map((h) => ({ turn: h.item.turn, text: h.item.text.slice(0, 300) })), note: hits.length ? undefined : "Nothing in memory: say you aren't sure." };
}
