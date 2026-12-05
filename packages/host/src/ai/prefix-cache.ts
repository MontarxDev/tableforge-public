import type { ChatCompletionOpts, OllamaClient } from "./ollama.js";

/**
 * Round 9 (latency): keep the DM's prompt prefix warm in Ollama's KV cache.
 *
 * Prompt reading dominates a turn (~1500 tok/s over 10–14k tokens). The DM prompt renders as
 * [stable head][tools][memory block][player line]; only the head and the tools are the same every turn.
 * Gemma 4 uses sliding-window attention, so llama.cpp can only reuse a cached prefix from a checkpoint,
 * and checkpoints are made at the end of each prompt. When two DM turns differ in the memory block
 * the whole prompt is read again (measured: 7.7 s), unless a request that ends just after the tools
 * already left a checkpoint there (measured: 1.2–1.9 s).
 *
 * The keeper records the last DM prefix (system head + tools + model). Whenever the slot holds something
 * else — another prompt (referee, summarizer, quest JSON) ran, or the DM prefix changed (a fight started) —
 * it sends one tiny "prime" request [head][tools][(table idle)] with max_tokens 1: right after a DM turn ends
 * (turnDone, from the loop), or once the table has been idle for idleMs. Never between a turn's tool rounds,
 * which continue the same prompt and would lose their cache to a prime.
 *
 * llama.cpp keeps up to 32 checkpoints per slot as long as later requests share the prefix up to them, so one
 * prime per prefix serves every later DM turn until another prompt (or a new head) replaces the slot.
 */
export type PrefixRole = "dm";
export type KeeperOpts = ChatCompletionOpts;

type Prefix = { key: string; system: ChatMessage0; tools: unknown[] | undefined; model?: string };
type ChatMessage0 = ChatCompletionOpts["messages"][number];

export const PRIME_USER = "(table idle)";

/** The stable part of a DM request: model, system head, and the leading prefixTools tools (all when unset). */
export function prefixOf(opts: ChatCompletionOpts): { key: string; tools: unknown[] | undefined } {
  const tools = opts.tools && typeof opts.prefixTools === "number" ? opts.tools.slice(0, opts.prefixTools) : opts.tools;
  return { key: JSON.stringify([opts.model ?? "", opts.messages[0]?.content ?? "", tools ?? []]), tools };
}

export type PrefixKeeper = OllamaClient & {
  turnDone(): void;
  /** Resolves once any scheduled prime has run (tests and shutdown). */
  idle(): Promise<void>;
  stats(): { primes: number; skipped: number };
};

export function withPrefixKeeper(inner: OllamaClient, opts: { idleMs?: number; log?: (line: string) => void } = {}): PrefixKeeper {
  const idleMs = opts.idleMs ?? 1500;
  let turnEnded = false;
  let inflight = 0;
  let last: Prefix | null = null; // the DM prefix the table needs warm
  let warmKey: string | null = null; // the prefix that has a checkpoint in the slot right now
  let timer: ReturnType<typeof setTimeout> | null = null;
  let priming: Promise<void> | null = null;
  let primes = 0;
  let skipped = 0;

  const schedule = (now = false) => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!last || warmKey === last.key) return;
    timer = setTimeout(() => {
      timer = null;
      if (inflight > 0 || !last || warmKey === last.key) {
        skipped++;
        return;
      }
      const p = last;
      inflight++;
      const t0 = Date.now();
      priming = inner
        .chatCompletion({ ...(p.model ? { model: p.model } : {}), messages: [p.system, { role: "user", content: PRIME_USER }], ...(p.tools?.length ? { tools: p.tools } : {}), maxTokens: 1, temperature: 0 })
        .then(() => {
          primes++;
          // Only count it warm if nothing else ran meanwhile and the DM prefix is still the same.
          if (last?.key === p.key) warmKey = p.key;
          opts.log?.(`[prefix-cache] primed ${Date.now() - t0}ms`);
        })
        .catch(() => {
          /* best-effort: the next DM turn just reads the full prompt */
        })
        .finally(() => {
          inflight--;
          priming = null;
          schedule();
        });
    }, now ? 0 : idleMs);
    (timer as any).unref?.();
  };

  const before = (o: KeeperOpts) => {
    inflight++;
    if (timer) (clearTimeout(timer), (timer = null));
    const { prefixRole, prefixTools, ...rest } = o;
    if (prefixRole === "dm" && rest.messages.length) {
      const { key, tools } = prefixOf({ ...rest, prefixTools });
      if (!last || last.key !== key) last = { key, system: rest.messages[0], tools, model: rest.model };
      // The DM request continues the same prefix: a primed checkpoint stays valid.
    } else {
      // Anything else rewrites the single slot from near the start.
      warmKey = null;
    }
    return rest as ChatCompletionOpts;
  };
  const after = () => {
    inflight--;
    if (inflight === 0) {
      schedule(turnEnded);
      turnEnded = false;
    }
  };

  const keeper: PrefixKeeper = {
    chatCompletion: async (o: KeeperOpts) => {
      const req = before(o);
      try {
        return await inner.chatCompletion(req);
      } finally {
        after();
      }
    },
    turnDone: () => {
      if (inflight === 0) schedule(true);
      else turnEnded = true;
    },
    idle: async () => {
      for (let i = 0; i < 50; i++) {
        if (timer) await new Promise((r) => setTimeout(r, Math.min(idleMs, 50) + 5));
        if (priming) await priming;
        if (!timer && !priming) return;
      }
    },
    stats: () => ({ primes, skipped }),
  };
  if (inner.chatCompletionStream) {
    keeper.chatCompletionStream = async (o: KeeperOpts, h) => {
      const req = before(o);
      try {
        return await inner.chatCompletionStream!(req, h);
      } finally {
        after();
      }
    };
  }
  return keeper;
}
