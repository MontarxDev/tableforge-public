/**
 * Small in-memory sliding-window limiter (one host process serves a table). Used for login,
 * registration and join-code guessing; counts only what the caller records (usually failures).
 */
export function createLimiter(opts: { windowMs: number; max: number }) {
  const hits = new Map<string, number[]>();
  const prune = (key: string, now: number) => {
    const list = (hits.get(key) ?? []).filter((t) => now - t < opts.windowMs);
    if (list.length) hits.set(key, list);
    else hits.delete(key);
    return list;
  };
  return {
    /** Seconds until another attempt is allowed, or 0 when allowed now. */
    blockedFor(key: string, now = Date.now()) {
      const list = prune(key, now);
      return list.length >= opts.max ? Math.max(1, Math.ceil((opts.windowMs - (now - list[0])) / 1000)) : 0;
    },
    hit(key: string, now = Date.now()) {
      const list = prune(key, now);
      list.push(now);
      hits.set(key, list);
      if (hits.size > 10_000) for (const k of [...hits.keys()].slice(0, 2000)) hits.delete(k); // bound memory
    },
    reset(key: string) {
      hits.delete(key);
    },
    size: () => hits.size,
  };
}
export type Limiter = ReturnType<typeof createLimiter>;
