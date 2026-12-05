import type { Db } from "../../db/client.js";
import { listCanon } from "../../services/canon.js";
import { dot, type Embedder } from "../../rules/embedder.js";
import { addItem, invalidateItem, listItems, setEmbedding, type MemoryItem, type Visibility } from "./store.js";

/**
 * Long-session memory M3/M4: structured facts with validity + fact replacement (supersession).
 * A fact is entity · attribute = value. When a new fact is about the same entity + attribute as a live
 * one and either the attribute is single-valued (status, location, holder, disposition, …) or the texts
 * embed close together (nomic-embed-text cosine ≥ 0.82), the old fact is marked replaced
 * (invalidated_at + superseded_by) instead of both being kept.
 * The reconciler is an interface so a Laya "noul" judge can be A/B-tested later (TF_RECONCILER=laya).
 */
export type FactCandidate = { entity: string; attribute: string; value: string; text: string; importance?: number; visibility?: Visibility; source?: string };
export type Replacement = { oldId: string; newText: string; oldText: string; entity: string; attribute: string; reason: "same_slot" | "similar"; conflict: boolean };

export interface FactReconciler {
  readonly name: string;
  /** Which live facts does `cand` replace? */
  replaces(cand: FactCandidate, live: MemoryItem[], candEmbedding: number[] | null): Promise<Array<{ item: MemoryItem; reason: Replacement["reason"] }>>;
}

/** Single-valued attributes: a new value always replaces the old one. */
export const SINGLE_VALUED = new Set(["status", "alive", "location", "holder", "owner", "disposition", "attitude", "leader", "price", "allegiance", "name"]);
export const SIMILAR_COSINE = 0.82;

export class RulesReconciler implements FactReconciler {
  readonly name = "rules";
  async replaces(cand: FactCandidate, live: MemoryItem[], v: number[] | null) {
    const out: Array<{ item: MemoryItem; reason: Replacement["reason"] }> = [];
    for (const it of live) {
      if (it.kind !== "fact" || norm(it.entity) !== norm(cand.entity) || norm(it.attribute) !== norm(cand.attribute)) continue;
      if (SINGLE_VALUED.has(norm(cand.attribute))) out.push({ item: it, reason: "same_slot" });
      else if (v && it.embedding && dot(v, it.embedding) >= SIMILAR_COSINE) out.push({ item: it, reason: "similar" });
    }
    return out;
  }
}

/** Optional Laya judge (yes/no per pair, CPU sidecar). Falls back to rules on any error. */
export class LayaReconciler implements FactReconciler {
  readonly name = "laya";
  private rules = new RulesReconciler();
  constructor(private baseUrl = "http://127.0.0.1:8765", private fetchImpl: typeof fetch = fetch) {}
  async replaces(cand: FactCandidate, live: MemoryItem[], v: number[] | null) {
    const same = live.filter((it) => it.kind === "fact" && norm(it.entity) === norm(cand.entity) && norm(it.attribute) === norm(cand.attribute));
    if (!same.length) return [];
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/v1/systemone/batch`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "english", states: same.map((s) => ({ body: `OLD: ${s.text}\nNEW: ${cand.text}` })), questions: { replaces: { type: "noul", instructions: "Does the NEW fact make the OLD fact no longer true?" } } }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const j: any = await res.json();
      return same.flatMap((it, i) => {
        const a = j.results?.[i]?.answers?.replaces;
        const p = typeof a?.noul === "number" ? a.noul : typeof a?.probability === "number" ? a.probability : a?.answer === "yes" ? 1 : 0;
        return p >= 0.5 ? [{ item: it, reason: "similar" as const }] : [];
      });
    } catch {
      return this.rules.replaces(cand, live, v);
    }
  }
}

export function reconcilerFromEnv(): FactReconciler {
  return (process.env.TF_RECONCILER ?? "rules").toLowerCase() === "laya" ? new LayaReconciler(process.env.TF_LAYA_URL?.trim() || "http://127.0.0.1:8765") : new RulesReconciler();
}

const norm = (s: string | null | undefined) => String(s ?? "").trim().toLowerCase();

/**
 * Deterministic fact extraction from a line of narration / a player decision. Conservative on purpose:
 * only patterns that name an entity and a slot. Everything else is remembered as a turn, not a fact.
 */
export function extractFacts(text: string, knownNames: string[]): FactCandidate[] {
  const out: FactCandidate[] = [];
  const names = [...new Set(knownNames.filter((n) => n && n.length > 2))].sort((a, b) => b.length - a.length);
  const nameRx = names.length ? names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") : "[A-Z][a-z]+(?: [A-Z][a-z]+)?";
  const add = (entity: string, attribute: string, value: string, sentence: string, importance: number) => out.push({ entity: entity.trim(), attribute, value: value.trim(), text: sentence.trim(), importance });
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    let m: RegExpMatchArray | null;
    const s = sentence.replace(/<[^>]+>/g, "");
    if ((m = s.match(new RegExp(`\\b(${nameRx})\\b[^.!?]*?\\b(?:is|was|lies|falls)\\s+(dead|slain|killed|alive|unconscious|captured|missing|freed|rescued)\\b`, "i")))) add(m[1], "status", m[2].toLowerCase().replace(/slain|killed/, "dead"), s, 0.9);
    else if ((m = s.match(new RegExp(`\\b(${nameRx})\\b\\s+(?:dies|has died|is slain|was slain|was killed|is killed)\\b`, "i")))) add(m[1], "status", "dead", s, 0.9);
    if ((m = s.match(new RegExp(`\\b(${nameRx})\\b\\s+(?:is|waits|lives|hides|stays|went|has gone|moved|fled)\\s+(?:in|at|to|into|inside|near)\\s+(?:the\\s+)?([A-Z][\\w' -]{2,40}|[a-z][\\w' -]{2,30})`, "i")))) add(m[1], "location", m[2].replace(/[,;].*$/, ""), s, 0.6);
    if ((m = s.match(new RegExp(`\\b(${nameRx})\\b\\s+(?:now\\s+)?(?:has|holds|carries|keeps|took|takes|stole)\\s+(?:the\\s+)?([\\w' -]{3,40})`, "i")))) add(m[2].replace(/[,;].*$/, ""), "holder", m[1], s, 0.6);
    if ((m = s.match(new RegExp(`\\b(${nameRx})\\b[^.!?]*?\\b(?:betray(?:s|ed)|turns? on|double-cross(?:es|ed))\\b`, "i")))) add(m[1], "allegiance", "betrayed the party", s, 0.85);
    if ((m = s.match(new RegExp(`\\b(${nameRx})\\b[^.!?]*?\\b(?:promise[sd]?|offer(?:s|ed)?|will pay)\\b[^.!?]*?(\\d+\\s*(?:gp|gold|sp|silver|pp))`, "i")))) add(m[1], "promised_reward", m[2], s, 0.8);
  }
  return out;
}

/** Store facts with replacement; returns what was replaced (conflicts = an old value the canon ledger/table already saw). */
export async function recordFacts(
  db: Db,
  campaignId: string,
  sessionId: string | null,
  cands: FactCandidate[],
  opts: { reconciler?: FactReconciler; embedder?: Embedder | null; turn?: number; visibility?: Visibility } = {},
): Promise<Replacement[]> {
  if (!cands.length) return [];
  const rec = opts.reconciler ?? new RulesReconciler();
  const out: Replacement[] = [];
  let vecs: number[][] | null = null;
  if (opts.embedder) {
    try {
      vecs = await opts.embedder.embed(cands.map((c) => c.text), "document");
    } catch {
      vecs = null;
    }
  }
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    const live = listItems(db, campaignId, { kinds: ["fact"] });
    // Exact duplicate of a live fact: nothing to do.
    if (live.some((it) => norm(it.entity) === norm(c.entity) && norm(it.attribute) === norm(c.attribute) && norm(it.text.split(" = ")[1]) === norm(c.value))) continue;
    const v = vecs?.[i] ?? null;
    const hits = await rec.replaces(c, live, v);
    const row = addItem(db, { campaignId, sessionId, kind: "fact", entity: c.entity, attribute: c.attribute, text: `${c.entity} · ${c.attribute} = ${c.value} — ${c.text}`.slice(0, 400), importance: c.importance ?? 0.6, visibility: c.visibility ?? opts.visibility ?? "table", tag: c.source ?? "fact", turn: opts.turn, embedding: v });
    for (const h of hits) {
      invalidateItem(db, h.item.id, row.turn, row.id);
      const oldVal = h.item.text.split(" = ")[1]?.split(" — ")[0] ?? "";
      out.push({ oldId: h.item.id, oldText: h.item.text, newText: row.text, entity: c.entity, attribute: c.attribute, reason: h.reason, conflict: norm(oldVal) !== norm(c.value) && h.item.visibility !== "dm" });
    }
  }
  return out;
}

/** Live facts' embeddings get filled lazily (idle time). */
export async function backfillEmbeddings(db: Db, campaignId: string, embedder: Embedder, max = 64): Promise<number> {
  const need = listItems(db, campaignId).filter((it) => !it.embedding).slice(0, max);
  if (!need.length) return 0;
  const v = await embedder.embed(need.map((n) => n.text), "document");
  need.forEach((n, i) => setEmbedding(db, n.id, v[i]));
  return need.length;
}

/**
 * Contradiction check for a summary/extracted claim against the canon ledger (source of truth) and live
 * facts: same entity + same single-valued slot with a different value → conflict. Ledger wins.
 */
export type Contradiction = { claim: FactCandidate; ledger: string; source: "canon" | "fact" };
const CANON_STATUS: Record<string, string> = { dead: "dead", slain: "dead", killed: "dead", alive: "alive" };
export function contradictions(db: Db, campaignId: string, claims: FactCandidate[]): Contradiction[] {
  const out: Contradiction[] = [];
  let canon: ReturnType<typeof listCanon> = [];
  try {
    canon = listCanon(db, campaignId);
  } catch {
    canon = [];
  }
  const live = listItems(db, campaignId, { kinds: ["fact"] });
  for (const c of claims) {
    const ent = norm(c.entity);
    if (c.attribute === "status") {
      for (const e of canon) {
        if (!norm(e.text).includes(ent)) continue;
        const txt = norm(e.text) + " " + norm(e.status);
        const ledgerSays = /\b(dead|slain|killed|died)\b/.test(txt) ? "dead" : /\b(alive|survived|rescued|freed)\b/.test(txt) ? "alive" : null;
        const claimSays = CANON_STATUS[norm(c.value)] ?? norm(c.value);
        if (ledgerSays && (claimSays === "dead" || claimSays === "alive") && ledgerSays !== claimSays) out.push({ claim: c, ledger: e.text, source: "canon" });
      }
    }
    if (!SINGLE_VALUED.has(c.attribute)) continue;
    for (const f of live) {
      if (norm(f.entity) !== ent || norm(f.attribute) !== norm(c.attribute)) continue;
      const val = norm(f.text.split(" = ")[1]?.split(" — ")[0]);
      if (val && val !== norm(c.value)) out.push({ claim: c, ledger: f.text, source: "fact" });
    }
  }
  return out;
}
