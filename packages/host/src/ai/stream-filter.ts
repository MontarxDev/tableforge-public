/**
 * Incremental "what may the table see yet" filter for streamed DM narration. It is fed the raw token stream of one
 * model round and returns the visible text so far, so no chain of thought, tool-call markup or half-written tag
 * ever flashes on a screen. Pure (no imports): scripts/llm-eval bundles it to measure time-to-first-visible-word.
 *
 * - `<think>…</think>` (complete or still open) and anything before a stray `</think>` are dropped.
 * - A round that opens like reasoning ("Okay, the user wants…", "Let me…", "I'll call…") or talks about
 *   functions/JSON/the user in its first sentence is held for the whole round; the final reply still arrives.
 * - Tool-call markup (`<tool_call>`, `[TOOL_CALLS]`, a leading `{`) cuts the visible text at the marker.
 * - Complete markup tags (`<npc name="…">`) are removed, a trailing partial `<np` is cut.
 * - `holdFirstSentence` (rounds that may still turn into tool rounds): nothing shows until the first sentence is
 *   complete (or ~120 characters), so "The door swings open and" followed by a tool call never flashes.
 * - `lead` is the first complete narrator sentence (before any `<npc>` dialogue), released once a little more text
 *   follows it, so text-to-speech can start before the turn finishes.
 */
const META_OPEN = /^(okay|ok\b|alright|all right|let me|let's see|let us|the user|the player|the dm|i need|i should|i'll|i will|i must|i think|first,|wait|hmm|so,? (the|i|we)|now,? (i|let)|thinking|we need|we should|according to|based on the|step \d|plan:|analysis)/i;
const META_ANY = /\b(function|tool[ _]?calls?|json|system prompt|the user|as an ai|language model|assistant)\b|\b[a-z]+_[a-z_]+\b/i;
const TOOL_MARK = /<tool_call>|<\|tool|\[TOOL_CALLS\]|\{\s*"name"\s*:|```json/i;
const MIN_DECIDE = 14;
const HOLD_MAX = 120;

export type StreamView = { text: string; lead: string | null; held: boolean };

export function stripTags(s: string): string {
  return s.replace(/<\/?[a-zA-Z][^<>]*>/g, "").replace(/<[^<>]*$/, "");
}

function sansThinking(raw: string): string {
  // Gemma 4's thinking channel: hide "thought" / "<|channel>…" until the closing "<channel|>", then show what follows.
  const ch = raw.lastIndexOf("<channel|>");
  if (ch >= 0) raw = raw.slice(ch + "<channel|>".length);
  else if (/^\s*(?:<\|channel>|thought\s*(?:\n|<|$))/i.test(raw)) return "";
  const close = raw.search(/<\/think>(?![\s\S]*<\/think>)/i);
  let s = close >= 0 ? raw.slice(close + 8) : raw;
  const open = s.search(/<think>/i);
  if (open >= 0) s = s.slice(0, open);
  return s;
}

function firstSentence(s: string): { sentence: string; rest: string } | null {
  const m = /^\s*([\s\S]*?[.!?…]["”’')\]]*)(\s+)([\s\S]*)$/.exec(s);
  if (!m || m[1].trim().length < 12) return null;
  return { sentence: m[1].trim(), rest: m[3] };
}

export class NarrationStream {
  /** Hold everything until the first sentence is complete (see header). */
  holdFirstSentence: boolean;
  private released = false;
  constructor(opts: { holdFirstSentence?: boolean } = {}) {
    this.holdFirstSentence = !!opts.holdFirstSentence;
  }
  private raw = "";
  private held = false;
  private lead: string | null = null;
  /** Narration shown before a later sentence turned meta: frozen there for the rest of the round. */
  private frozen = "";

  /** Feed the next raw delta; returns the full visible text so far. */
  push(delta: string): StreamView {
    this.raw += delta;
    return this.view();
  }

  /** The round ended in tool calls (its text is discarded): start over. */
  reset() {
    this.raw = "";
    this.held = false;
    this.lead = null;
    this.frozen = "";
    this.released = false;
  }

  get rawText() {
    return this.raw;
  }

  view(): StreamView {
    if (this.held) return { text: this.frozen, lead: this.lead, held: true };
    let s = sansThinking(this.raw);
    const tm = s.search(TOOL_MARK);
    if (tm >= 0) s = s.slice(0, tm);
    const lead0 = s.trimStart();
    if (/^[{[]/.test(lead0) && !/^\[[^\]]*\]\s/.test(lead0)) return { text: "", lead: null, held: false };
    const plain = stripTags(s).replace(/^\s+/, "");
    // Decide meta vs narration once there is enough to judge (or a sentence ended).
    const first = firstSentence(plain);
    if (plain.length < MIN_DECIDE && !first) return { text: "", lead: null, held: false };
    if (META_OPEN.test(plain) || META_ANY.test(first ? first.sentence : plain.slice(0, 160))) {
      this.held = true;
      return { text: "", lead: null, held: true };
    }
    // A later sentence that talks about functions / snake_case tool names: freeze before it.
    const parts = plain.split(/(?<=[.!?…]["”’')\]]*)\s+/);
    for (let i = 1; i < parts.length; i++)
      if (META_ANY.test(parts[i]) || META_OPEN.test(parts[i])) {
        this.frozen = parts.slice(0, i).join(" ").trimEnd();
        this.held = true;
        return { text: this.frozen, lead: this.lead, held: true };
      }
    if (this.holdFirstSentence && !this.released) {
      if (!first && plain.length < HOLD_MAX) return { text: "", lead: null, held: false };
      this.released = true;
    }
    if (!this.lead) {
      const beforeNpc = s.split(/<npc\b/i)[0];
      const f = firstSentence(stripTags(beforeNpc).replace(/^\s+/, ""));
      if (f && (f.rest.trim().length >= 24 || /<npc\b/i.test(s))) this.lead = f.sentence;
    }
    // Hold a just-started sentence for a few characters so a meta sentence never flashes its first word.
    const tail = parts[parts.length - 1];
    const text = parts.length > 1 && tail.length < MIN_DECIDE && !/[.!?…]["”’')\]]*$/.test(tail) ? plain.slice(0, plain.lastIndexOf(tail)) : plain;
    return { text: text.trimEnd(), lead: this.lead, held: false };
  }
}

/** Convenience: index of the first visible word given cumulative raw chunks (eval harness). */
export function firstVisibleAt(chunks: string[]): number {
  const f = new NarrationStream();
  for (let i = 0; i < chunks.length; i++) if (/\w/.test(f.push(chunks[i]).text)) return i;
  return -1;
}
