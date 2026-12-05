import { describe, it, expect } from "vitest";
import { withPrefixKeeper, PRIME_USER } from "../src/ai/prefix-cache";
import type { ChatCompletionOpts, OllamaClient } from "../src/ai/ollama";

function fake() {
  const seen: ChatCompletionOpts[] = [];
  const inner: OllamaClient = {
    chatCompletion: async (o) => {
      seen.push(o);
      return { choices: [{ message: { role: "assistant", content: "ok" } }] } as any;
    },
  };
  return { inner, seen };
}
const TOOLS = [{ type: "function", function: { name: "roll_dice" } }, { type: "function", function: { name: "request_check" } }];
const dm = (head: string, mem: string, user: string): ChatCompletionOpts => ({
  messages: [
    { role: "system", content: head },
    { role: "system", content: mem },
    { role: "user", content: user },
  ],
  tools: TOOLS,
  prefixRole: "dm",
});
const referee = (): ChatCompletionOpts => ({ messages: [{ role: "system", content: "You are the REFEREE" }, { role: "user", content: "x" }] });
const primes = (seen: ChatCompletionOpts[]) => seen.filter((o) => o.messages.at(-1)?.content === PRIME_USER);

describe("round 9: prefix keeper (keeps the DM prefix in Ollama's KV cache)", () => {
  it("primes [head][tools][(table idle)] with max_tokens 1 after a new DM prefix, and never sends prefixRole on", async () => {
    const { inner, seen } = fake();
    const k = withPrefixKeeper(inner, { idleMs: 5 });
    await k.chatCompletion(dm("HEAD", "mem 1", "hello"));
    await k.idle();
    const p = primes(seen);
    expect(p).toHaveLength(1);
    expect(p[0].messages).toEqual([{ role: "system", content: "HEAD" }, { role: "user", content: PRIME_USER }]);
    expect(p[0].tools).toEqual(TOOLS);
    expect(p[0].maxTokens).toBe(1);
    expect(seen.every((o) => !("prefixRole" in o))).toBe(true);
  });

  it("DM turns on a warm prefix need no prime even when the memory block changes; a referee call does", async () => {
    const { inner, seen } = fake();
    const k = withPrefixKeeper(inner, { idleMs: 5 });
    await k.chatCompletion(dm("HEAD", "mem 1", "a"));
    await k.idle();
    await k.chatCompletion(dm("HEAD", "mem 2", "b"));
    await k.chatCompletion(dm("HEAD", "mem 3", "c"));
    await k.idle();
    expect(primes(seen)).toHaveLength(1);
    await k.chatCompletion(referee());
    await k.idle();
    expect(primes(seen)).toHaveLength(2);
    expect(k.stats().primes).toBe(2);
  });

  it("a new head (a fight started) is primed; nothing is primed while a request is still running", async () => {
    const { seen } = fake();
    let release!: () => void;
    const slow: OllamaClient = {
      chatCompletion: async (o) => {
        seen.push(o);
        if (o.messages.at(-1)?.content === "slow") await new Promise<void>((r) => (release = r));
        return { choices: [{ message: { role: "assistant", content: "ok" } }] } as any;
      },
    };
    const k = withPrefixKeeper(slow, { idleMs: 5 });
    await k.chatCompletion(dm("HEAD", "m", "a"));
    await k.idle();
    const pending = k.chatCompletion(dm("FIGHT HEAD", "m", "slow"));
    await new Promise((r) => setTimeout(r, 30));
    expect(primes(seen)).toHaveLength(1);
    release();
    await pending;
    await k.idle();
    const p = primes(seen);
    expect(p).toHaveLength(2);
    expect(p[1].messages[0].content).toBe("FIGHT HEAD");
  });

  it("turnDone primes right away (no idle wait); a turn's tool rounds are never interrupted by a prime", async () => {
    const { inner, seen } = fake();
    const k = withPrefixKeeper(inner, { idleMs: 60_000 });
    await k.chatCompletion(dm("HEAD", "m", "round 1"));
    await new Promise((r) => setTimeout(r, 20));
    expect(primes(seen)).toHaveLength(0); // between tool rounds: the idle wait is long, nothing sent
    await k.chatCompletion(dm("HEAD", "m", "round 2"));
    k.turnDone();
    await new Promise((r) => setTimeout(r, 20));
    expect(primes(seen)).toHaveLength(1);
    expect(seen.at(-1)?.messages.at(-1)?.content).toBe(PRIME_USER);
  });

  it("only the leading prefixTools tools are primed and keyed: per-turn extras don't trigger a new prime", async () => {
    const { inner, seen } = fake();
    const k = withPrefixKeeper(inner, { idleMs: 5 });
    const extra = { type: "function", function: { name: "open_shop" } };
    await k.chatCompletion({ ...dm("HEAD", "m", "a"), tools: [...TOOLS, extra], prefixTools: TOOLS.length });
    await k.idle();
    expect(primes(seen)).toHaveLength(1);
    expect(primes(seen)[0].tools).toEqual(TOOLS);
    await k.chatCompletion({ ...dm("HEAD", "m2", "b"), tools: TOOLS, prefixTools: TOOLS.length });
    await k.idle();
    expect(primes(seen)).toHaveLength(1);
  });
});
