import type { ChatMessage } from "../ollama.js";

/**
 * Long-session memory M0: token accounting. No tokenizer ships with the host, so we estimate
 * (Gemma-family BPE on English D&D prose + JSON averages ~3.6 chars/token; measured in
 * research/tableforge-long-session-memory.md). Real counts come back from Ollama as usage.prompt_tokens
 * and are logged next to the estimate (llm_usage events) so the ratio can be recalibrated.
 * Round 9 recalibration: on the latency bench (gemma4 12B, 14 DM calls with 6–43 tools) 3.6 over-counted by 10–11%
 * every time (e.g. 15301 estimated vs 13868 real), which dropped tool schemas that fit. 3.9 keeps a ~2% margin.
 */
export const CHARS_PER_TOKEN = 3.9;

export function estimateTokens(text: string | null | undefined): number {
  if (!text) return 0;
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export function messageTokens(m: ChatMessage): number {
  // ~4 tokens of chat-template framing per message.
  return 4 + estimateTokens(typeof m.content === "string" ? m.content : "") + (m.tool_calls ? estimateTokens(JSON.stringify(m.tool_calls)) : 0);
}

export function toolsTokens(tools: unknown[] | undefined): number {
  return tools?.length ? estimateTokens(JSON.stringify(tools)) : 0;
}

export function requestTokens(messages: ChatMessage[], tools?: unknown[]): number {
  return messages.reduce((a, m) => a + messageTokens(m), 0) + toolsTokens(tools);
}

/** Context window the DM runs with (TF_NUM_CTX; 16384 until 32k is VRAM-verified on the host). */
export function contextWindow(): number {
  const n = Number(process.env.TF_NUM_CTX);
  return Number.isFinite(n) && n >= 2048 ? n : 16_384;
}

/** Output tokens kept free for the reply. */
export function outputReserve(ctx = contextWindow()): number {
  return ctx >= 32_000 ? 1_500 : 800;
}

/** Budget for the assembled memory sections (scene card, party, quests, recalled, recent table). */
export function memoryBudget(ctx = contextWindow()): { total: number; recent: number; recalled: number; core: number; synopsis: number; digest: number } {
  return ctx >= 32_000
    ? { total: 11_200, recent: 4_000, recalled: 2_500, core: 3_000, synopsis: 1_200, digest: 1_500 }
    : { total: 6_200, recent: 1_800, recalled: 1_200, core: 1_800, synopsis: 600, digest: 800 };
}

export type SectionSizes = Record<string, number>;
export function sectionSizes(sections: Record<string, string | undefined | null>): SectionSizes {
  const out: SectionSizes = {};
  for (const [k, v] of Object.entries(sections)) if (v) out[k] = estimateTokens(v);
  return out;
}
