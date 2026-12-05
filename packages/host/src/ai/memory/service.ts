import { asClaim, CLAIM_RX } from "../guard/injection.js";
import type { Db } from "../../db/client.js";
import type { OllamaClient } from "../ollama.js";
import type { Embedder } from "../../rules/embedder.js";
import { appendEvent, observeEvents } from "../../services/event-log.js";
import { campaignForSession } from "../../services/realtime.js";
import { addItem, bumpTurn, listClocks, listItems, upsertClock, type Visibility } from "./store.js";
import { extractFacts, reconcilerFromEnv, recordFacts, type FactReconciler } from "./facts.js";
import { summarizeScene } from "./summaries.js";
import { routerFromEnv, rememberRules, properNouns, type RouteDecision, type TurnRouter } from "./router.js";
import { recall, recalledSection, queryEntities, RECALL_TOOL, runRecallTool } from "./recall.js";
import { digest, partySection, questsSection, recentLines, recentSection, sceneCardSections, synopsisSection, clip } from "./block.js";
import { memoryBudget, sectionSizes, type SectionSizes } from "./tokens.js";
import { listCanon } from "../../services/canon.js";
import { listCharactersForCampaign } from "../../services/characters.js";

/**
 * Glue for the DM loop: build the memory block before a turn, write memory after it, and schedule
 * scene summaries in idle gaps. Module-level config so index.ts can inject the embedder once.
 * TF_MEMORY=off restores the pre-memory prompt (for A/B evals).
 */
let embedder: Embedder | null = null;
let reconciler: FactReconciler | null = null;
let idleMs = Number(process.env.TF_SUMMARY_IDLE_MS) || 4000;
export function configureMemory(opts: { embedder?: Embedder | null; reconciler?: FactReconciler | null; idleMs?: number }) {
  if (opts.embedder !== undefined) embedder = opts.embedder;
  if (opts.reconciler !== undefined) reconciler = opts.reconciler;
  if (opts.idleMs !== undefined) idleMs = opts.idleMs;
}
export const memoryEnabled = () => !/^(off|0|false)$/i.test(process.env.TF_MEMORY ?? "on");
export const memoryEmbedder = () => embedder;
const rec = () => reconciler ?? (reconciler = reconcilerFromEnv());

export const QUEST_CLOCK_TOOL = {
  type: "function",
  function: {
    name: "quest_clock",
    description: "Track a countdown or progress clock (the cult's ritual, the guards' suspicion, the flood rising). Create it with segments (4/6/8), then tick it when the fiction advances it. When it fills, the consequence lands.",
    parameters: { type: "object", properties: { name: { type: "string" }, segments: { type: "integer" }, tick: { type: "integer", description: "segments to fill now (default 1; 0 to just create)" }, quest: { type: "string" }, secret: { type: "boolean", description: "true = only the DM sees it" } }, required: ["name"] },
  },
} as const;
export const MEMORY_TOOLS = [RECALL_TOOL, QUEST_CLOCK_TOOL];

export async function executeMemoryTool(db: Db, campaignId: string, name: string, args: any, viewerUserId: string | null) {
  if (name === "recall") return runRecallTool(db, campaignId, args, viewerUserId, embedder);
  if (name === "quest_clock") {
    const c = upsertClock(db, campaignId, { name: String(args?.name ?? "").slice(0, 80), segments: args?.segments, tick: args?.tick ?? 1, quest: args?.quest ?? null, visibility: args?.secret ? "dm" : "table" });
    return { ok: true, clock: c.name, filled: c.filled, segments: c.segments, full: c.status === "full" };
  }
  return null;
}

export type MemoryBlock = { text: string; sizes: SectionSizes; route: RouteDecision; knownNames: string[]; notes: string };

/**
 * Short, labeled memory notes placed right after the player's question (small models attend to what is
 * near the question far better than to a long system block). Includes the grounded-answer / abstain rule.
 * When the question names someone, only the sentences about that name are kept (newest first, labeled
 * latest/earlier so a moved NPC or changed fact isn't answered with the stale one); when nothing in
 * memory mentions the name, the notes say so explicitly so the model abstains instead of inventing.
 */
const Q_WORDS = new Set(["what", "where", "when", "which", "whom", "whose", "about", "tell", "remind", "know", "gave", "give", "said", "says", "does", "remember", "recall", "there", "that", "this", "with", "from", "have", "were", "they", "them", "now?", "secret", "close", "threat"]);
type NoteHit = { item: { text: string; turn: number; visibility: string; speaker: string | null } };
const sentences = (t: string) => t.replace(/\s+/g, " ").split(/(?<=[.!?]["”']?)\s+(?=[A-Z"“])/).map((x) => x.trim()).filter(Boolean);
export function questionNotes(hits: NoteHit[], level: string, query = "", clocks: string[] = []): string {
  if (level === "none") return "";
  // Clock questions ("how close is the bluefen threat?") get the matching clock lines, not look-alike narration.
  if (clocks.length) {
    return [
      "[MEMORY NOTES for this question — engine-kept, from earlier play]",
      ...clocks.map((c) => `- ${c}`),
      "These clocks are the answer: say how many segments are filled out of how many, in a sentence.",
    ].join("\n");
  }
  // Dedupe and drop players' own questions (they carry no answer and crowd out real hits).
  const seen = new Set<string>();
  const kept = hits.filter((h) => {
    const k = h.item.text.trim().toLowerCase();
    const playerQuestion = !(h.item.speaker ?? "").startsWith("DM") && h.item.text.includes("?");
    if (seen.has(k) || /\?\s*$/.test(k) || playerQuestion) return false;
    seen.add(k);
    return true;
  });
  const priv = (h: NoteHit) => (h.item.visibility.startsWith("player:") ? "(you alone know this — tell this player) " : "");
  const ents = queryEntities(query);
  let lines: string[];
  if (ents.length) {
    const rx = ents.map((e) => new RegExp(`\\b${e}\\b`, "i"));
    const about = kept.filter((h) => rx.some((r) => r.test(h.item.text))).sort((a, b) => b.item.turn - a.item.turn);
    // A present-scene question ("We step into the Old Mill — what do we see?") is answered from the scene, not memory.
    const past = /\b(?:did|was|were|had|told|said|tell us|earlier|before|last time|ago|again|remember|recall)\b/i.test(query);
    if (!about.length && !past) return "";
    if (!about.length) lines = [`- Nothing in memory mentions ${ents.join(" or ")}.`];
    else {
      const facts: string[] = [];
      const dup = new Set<string>();
      // Prefer sentences about what was asked (a "where" question wants the place, not the password).
      const want = /\bwhere\b/i.test(query) ? /\b(?:is|are|was|in|at|to|fled|moved|went|headed|hiding)\b(?: the)? [A-Z]/ : null;
      const topic = (query.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !Q_WORDS.has(w) && !ents.some((e) => e.toLowerCase() === w));
      const secretQ = /\b(?:secret|secretly|only i|do i know|did i (?:see|notice|learn))\b/i.test(query);
      if (secretQ && about.some((h) => h.item.visibility.startsWith("player:"))) about.sort((a, b) => Number(b.item.visibility.startsWith("player:")) - Number(a.item.visibility.startsWith("player:")) || b.item.turn - a.item.turn);
      const fits = (x: string) => secretQ ? /\b(?:secret|secretly|only you)\b/i.test(x) : (want ? want.test(x) : topic.length ? topic.some((w) => x.toLowerCase().includes(w)) : true);
      const pool = about.some((h) => sentences(h.item.text).some((x) => rx.some((r) => r.test(x)) && fits(x))) ? about.filter((h) => sentences(h.item.text).some((x) => rx.some((r) => r.test(x)) && fits(x))) : about;
      // A secret question with no secret in this player's memory: say so (don't offer public facts as "the secret").
      if (secretQ && pool === about) return [
        "[MEMORY NOTES for this question — engine-kept, from earlier play]",
        `- Nothing in memory is a secret you know about ${ents.join(" or ")}.`,
        "Say plainly \"I don't remember that\" — never invent a secret.",
      ].join("\n");
      for (const h of pool) {
        const ss = sentences(h.item.text).filter((x) => rx.some((r) => r.test(x)) && (pool === about || fits(x)));
        const f = clip((ss.length ? ss : [h.item.text]).join(" "), 220);
        if (dup.has(f.toLowerCase())) continue;
        dup.add(f.toLowerCase());
        facts.push(`- ${facts.length === 0 && pool.length > 1 ? "(latest) " : facts.length ? "(earlier) " : ""}${priv(h)}${f}`);
        if (facts.length >= 4) break;
      }
      lines = facts;
    }
  } else lines = kept.slice(0, 6).map((h) => `- ${priv(h)}${clip(h.item.text.replace(/\s+/g, " "), 220)}`);
  const matched = ents.length > 0 && !lines[0]?.startsWith("- Nothing in memory");
  if (matched) {
    // The answer is in the notes: tell the model so (with an abstain clause it sometimes said "I don't remember" anyway).
    return [
      "[MEMORY NOTES for this question — engine-kept, from earlier play]",
      ...lines,
      "The answer is in these notes. State it plainly in your first sentence, repeating the exact name, word or place. If notes disagree, the (latest) one is true now.",
    ].join("\n");
  }
  // Nothing recalled and no name asked about: likely a question about the present scene ("what are the ways
  // out?"). No notes — an abstain instruction here made the DM answer "I don't remember that" to scene questions.
  if (!lines.length) return "";
  if (lines[0].startsWith("- Nothing in memory mentions"))
    return ["[MEMORY NOTES for this question — engine-kept, from earlier play]", ...lines, "Say plainly \"I don't remember that\" — never invent names, passwords, places or what someone said."].join("\n");
  return [
    "[MEMORY NOTES for this question — engine-kept, from earlier play]",
    ...lines,
    "If the question is about the current scene, answer from the scene. If it asks about something earlier, answer from these notes; when they don't cover it, say \"I don't remember that\" — never invent names, passwords, places or what someone said.",
  ].join("\n");
}

/** Words that only occur in a player's private memories (not anywhere table-visible). */
const STOP = new Set(["only", "notice", "secretly", "about", "there", "their", "which", "while", "would", "could", "whisper", "private"]);
const words = (t: string) => t.toLowerCase().match(/[a-z][a-z'-]{3,}/g) ?? [];
/**
 * Privacy: if a DM reply on `viewer`'s turn repeats something only `viewer` privately knows, return the
 * scope "player:<viewer>" so the reply (chat log line, narration memory, extracted facts) is never shown
 * on another player's turn. Root cause of the 47.7% leak: replies quoting a whisper were stored as table memory.
 */
export function privateScopeFor(db: Db, campaignId: string, viewer: string | null, reply: string): Visibility | null {
  if (!viewer || !reply) return null;
  const items = listItems(db, campaignId);
  const mine = items.filter((i) => i.visibility === `player:${viewer}`);
  if (!mine.length) return null;
  const table = new Set<string>();
  for (const i of items) if (i.visibility === "table" || i.visibility === "dm") for (const w of words(i.text)) table.add(w);
  const secret = new Set<string>();
  for (const i of mine) for (const w of words(i.text)) if (!table.has(w) && !STOP.has(w)) secret.add(w);
  const r = new Set(words(reply));
  for (const w of secret) if (r.has(w)) return `player:${viewer}`;
  return null;
}

export function knownNamesFor(db: Db, campaignId: string): string[] {
  const out = new Set<string>();
  try {
    for (const e of listCanon(db, campaignId)) {
      const n = (e.data as any)?.name ?? (e.data as any)?.title;
      if (n) out.add(String(n));
    }
  } catch {
    /* no ledger */
  }
  try {
    for (const p of listCharactersForCampaign(db, campaignId)) out.add(p.name);
  } catch {
    /* no characters */
  }
  return [...out];
}

/** True when `text` overlaps a DM reply scoped private to someone other than `viewer`. */
function hiddenReply(db: Db, sessionId: string, viewer: string | null, text?: string): boolean {
  if (!text) return false;
  try {
    const rows = db.$client.prepare(`SELECT payload_json FROM event_log WHERE session_id = ? AND kind = 'assistant_message' AND payload_json LIKE '%"privateTo"%' ORDER BY seq DESC LIMIT 50`).all(sessionId) as any[];
    const probe = text.slice(0, 120);
    return rows.some((r) => {
      const p = JSON.parse(r.payload_json);
      return p.privateTo !== viewer && typeof p.text === "string" && (p.text.includes(probe) || probe.includes(p.text.slice(0, 120)));
    });
  } catch {
    return false;
  }
}

export async function buildMemoryBlock(
  db: Db,
  input: { campaignId: string; sessionId: string; userId: string | null; characterId: string | null; playerText: string; quiet?: boolean; mood?: string | null; lastBeat?: string; dmMode: string; inCombat?: boolean; hasAdventure?: boolean; router?: TurnRouter },
): Promise<MemoryBlock> {
  const budget = memoryBudget();
  const knownNames = knownNamesFor(db, input.campaignId);
  const route = await (input.router ?? routerFromEnv()).route({ text: input.playerText, quiet: input.quiet, inCombat: input.inCombat, hasAdventure: input.hasAdventure, dmMode: input.dmMode, knownNames });
  const viewer = input.quiet ? null : input.userId;
  const lines = recentLines(db, input.sessionId, input.campaignId, viewer);
  // Last beat comes from the viewer-filtered window, so a DM reply private to another player can't surface here.
  const lastDm = [...lines].reverse().find((l) => l.who.startsWith("DM") && !l.who.includes("whisper"));
  const scene = sceneCardSections(db, input.campaignId, input.sessionId, { mood: input.mood, lines, lastBeat: lastDm ? lastDm.text : hiddenReply(db, input.sessionId, viewer, input.lastBeat) ? undefined : input.lastBeat });
  const party = partySection(db, input.campaignId, input.characterId);
  const quests = questsSection(db, input.campaignId, viewer);
  const synopsis = synopsisSection(db, input.campaignId, viewer);
  const hits = route.recall === "none" ? [] : await recall(db, input.campaignId, input.playerText, { level: route.recall, k: route.recall === "deep" ? 16 : 12, viewerUserId: viewer, embedder, budgetTokens: budget.recalled, extraEntities: route.recall === "deep" ? scene.npcNames.filter((n) => scene.present.includes(n)) : [] });
  const recalled = recalledSection(hits);
  const recent = recentSection(lines, budget.recent, input.quiet ? undefined : input.playerText);
  void recalled;
  const clockHits = route.recall === "none" ? [] : clocksFor(db, input.campaignId, viewer, input.playerText);
  const notes = questionNotes(hits, route.recall, input.playerText, clockHits);
  const sections = { scene: scene.card, present: scene.present, party, quests, synopsis, recalled: notes, recent };
  const text = ["MEMORY (engine-kept; ledger facts win over summaries; if something isn't here, say you don't know rather than invent)", ...[scene.card, scene.present, party, quests, synopsis, recent].filter(Boolean)].join("\n\n");
  return { text, sizes: sectionSizes(sections), route, knownNames, notes };
}

export { digest };

/** Visible clocks whose name shares a distinctive word with a "how close / how long / clock" question. */
export function clocksFor(db: Db, campaignId: string, viewer: string | null, question: string): string[] {
  if (!/\b(?:how close|how long|how near|how much time|clock|threat|countdown|until)\b/i.test(question)) return [];
  const q = new Set((question.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !["close", "threat", "clock", "remind", "long", "near", "much", "time", "until", "what", "there"].includes(w)));
  return listClocks(db, campaignId, viewer)
    .filter((c) => (c.name.toLowerCase().match(/[a-z]{4,}/g) ?? []).some((w) => q.has(w) && w !== "clock"))
    .map((c) => `Clock "${c.name}": ${c.filled} of ${c.segments} segments filled${c.status === "full" ? " (FULL — the consequence lands)" : ""}`);
}

// ---- write path ----
const content = (t: string) => new Set(t.toLowerCase().match(/[a-z][a-z'-]{3,}/g) ?? []);
/** Sentences of `text` that don't restate an existing memory item (≤60% word overlap with every item) and aren't abstentions. */
export function novelSentences(db: Db, campaignId: string, text: string, question = ""): string {
  // Sentences about whoever the question named are the answer restated (often paraphrased), not new play.
  const qEnts = queryEntities(question).map((e) => new RegExp(`\\b${e}\\b`, "i"));
  const items = listItems(db, campaignId).map((i) => content(i.text));
  return sentences(text.replace(/<[^>]+>/g, ""))
    .filter((x) => !/\b(?:don'?t|do not|can'?t) (?:remember|recall|know)\b|not sure|no record/i.test(x))
    .filter((x) => !qEnts.some((r) => r.test(x)) && !/MEMORY NOTES|answer is in these notes|state it plainly|engine-kept/i.test(x))
    .filter((x) => {
      const w = [...content(x)];
      if (w.length < 2) return false;
      return !items.some((it) => w.filter((v) => it.has(v)).length / w.length > 0.6);
    })
    .join(" ");
}
const active = new Map<string, number>();
const pending = new Map<string, { reason: string; timer: ReturnType<typeof setTimeout> | null; dmMode: string; sessionId: string }>();
export function turnStarted(campaignId: string) {
  active.set(campaignId, (active.get(campaignId) ?? 0) + 1);
}
export function turnEnded(campaignId: string) {
  active.set(campaignId, Math.max(0, (active.get(campaignId) ?? 1) - 1));
}

const SCENE_END = new Set(["set_scene", "adventure_scene", "end_encounter", "take_rest"]);
export const SUMMARY_EVERY = 25;

export async function afterTurn(
  db: Db,
  ollama: OllamaClient | null,
  input: { campaignId: string; sessionId: string; userId: string | null; speaker: string | null; playerText: string; quiet?: boolean; assistantText: string; toolNames: string[]; route?: RouteDecision; knownNames?: string[]; dmMode: string; privateTo?: Visibility | null },
): Promise<{ turn: number; summaryScheduled: string | null; replaced: number }> {
  const { turn, sinceSummary } = bumpTurn(db, input.campaignId);
  const scope: Visibility = input.privateTo ?? (input.quiet ? null : privateScopeFor(db, input.campaignId, input.userId, input.assistantText)) ?? "table";
  const names = input.knownNames ?? knownNamesFor(db, input.campaignId);
  if (!input.quiet && input.route?.remember.keep) {
    // A player's claim about themselves ("I own the castle") is stored as their claim, never as a fact.
    const claim = !!input.speaker && CLAIM_RX.test(input.playerText);
    addItem(db, { campaignId: input.campaignId, sessionId: input.sessionId, kind: "turn", text: clip(claim ? asClaim(input.playerText, input.speaker) : input.playerText, 800), tag: input.route.remember.tag, importance: input.route.remember.importance, speaker: input.speaker, turn });
  }
  // A memory question's answer restates memory (or is a "don't know"): storing it would duplicate needles,
  // crowd real hits out of recall and could copy private memory into table memory. Skip it.
  // But keep the reply's genuinely new sentences: a player can ask "do we remember the mill?" while the DM
  // also advances the fiction ("Rusk fled to the Sunken Road") — dropping the whole reply lost that fact.
  const answering = !!input.route && input.route.recall !== "none";
  const dmText = answering ? novelSentences(db, input.campaignId, input.assistantText, input.playerText) : input.assistantText;
  const cands = [...extractFacts(dmText, names), ...(!input.quiet && input.route?.remember.tag === "decision" ? extractFacts(input.playerText, names).map((f: any) => (CLAIM_RX.test(String(f.text ?? "")) ? { ...f, text: asClaim(String(f.text), input.speaker) } : f)) : [])];
  // Remember filter on the DM side too: atmosphere-only narration ("rain needles the shutters") isn't stored.
  if (dmText) {
    const r = rememberRules(dmText.replace(/<[^>]+>/g, ""), names);
    const worth = cands.length > 0 || /["“]/.test(dmText) || properNouns(dmText).length > 0 || /\d/.test(dmText);
    if (worth && r.tag !== "smalltalk") addItem(db, { campaignId: input.campaignId, sessionId: input.sessionId, kind: "turn", text: clip(dmText, 800), tag: "narration", importance: Math.max(0.35, Math.min(0.8, r.importance)), speaker: "DM", turn, visibility: scope });
  }
  const replaced = await recordFacts(db, input.campaignId, input.sessionId, cands, { reconciler: rec(), embedder, turn, visibility: scope });
  for (const r of replaced.filter((x) => x.conflict)) {
    try {
      appendEvent(db, input.sessionId, "dm_memory_conflict", { reason: "fact_replaced", old: r.oldText, new: r.newText, flagged: input.dmMode === "human_copilot" });
    } catch {
      /* best-effort */
    }
  }
  let reason: string | null = input.toolNames.find((n) => SCENE_END.has(n)) ?? null;
  if (!reason && sinceSummary >= SUMMARY_EVERY) reason = `every_${SUMMARY_EVERY}_turns`;
  if (reason && ollama) scheduleSummary(db, ollama, { campaignId: input.campaignId, sessionId: input.sessionId, reason, dmMode: input.dmMode });
  return { turn, summaryScheduled: reason, replaced: replaced.length };
}

/** Run the summary when the table is idle (no DM turn running for idleMs). With OLLAMA_NUM_PARALLEL=1 it queues behind play, never beside it. */
export const summariesEnabled = () => !/^(off|0|false)$/i.test(process.env.TF_MEMORY_SUMMARIES ?? "on");
export function scheduleSummary(db: Db, ollama: OllamaClient, p: { campaignId: string; sessionId: string; reason: string; dmMode: string }) {
  if (!summariesEnabled()) return;
  const prev = pending.get(p.campaignId);
  if (prev?.timer) clearTimeout(prev.timer);
  const entry = { ...p, timer: null as ReturnType<typeof setTimeout> | null };
  const attempt = () => {
    if ((active.get(p.campaignId) ?? 0) > 0) {
      entry.timer = setTimeout(attempt, idleMs);
      return;
    }
    pending.delete(p.campaignId);
    void summarizeScene(db, ollama, { ...p, reconciler: rec(), embedder, flag: (kind, payload) => { try { appendEvent(db, p.sessionId, kind, payload); } catch { /* best-effort */ } } }).catch(() => {});
  };
  entry.timer = setTimeout(attempt, idleMs);
  (entry.timer as any)?.unref?.();
  pending.set(p.campaignId, entry);
}
export async function flushSummaries(db: Db, ollama: OllamaClient) {
  for (const [cid, p] of [...pending.entries()]) {
    if (p.timer) clearTimeout(p.timer);
    pending.delete(cid);
    await summarizeScene(db, ollama, { campaignId: cid, sessionId: p.sessionId, reason: p.reason, dmMode: p.dmMode, reconciler: rec(), embedder, flag: (kind, payload) => appendEvent(db, p.sessionId, kind, payload) });
  }
}

/** Whispers and secret-box discoveries become player-private memories (shown only on that player's turns). */
const watched = new WeakSet<object>();
export function watchPrivateMemories(db: Db) {
  if (watched.has(db)) return;
  watched.add(db);
  observeEvents(db, (e) => {
    if (e.kind !== "dm_whisper" || !e.payload?.toUserId || !e.payload?.text) return;
    try {
      const cid = campaignForSession(db, e.sessionId);
      if (cid) addItem(db, { campaignId: cid, sessionId: e.sessionId, kind: "turn", text: clip(String(e.payload.text), 800), tag: "whisper", importance: 0.7, visibility: `player:${e.payload.toUserId}`, speaker: "DM (whisper)" });
    } catch {
      /* best-effort */
    }
  });
}
