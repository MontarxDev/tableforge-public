import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

/** Shown when /api/health says the model is down, or a send fails with a network error. */
export const LLM_OFFLINE_MESSAGE =
  "The AI DM is offline. Start the model on the host PC (Ollama), then tap Retry. Dice, sheets and chat still work.";

export function looksLikeOfflineLlm(err: unknown): boolean {
  const m = String((err as { message?: string })?.message ?? err ?? "").toLowerCase();
  return /fetch failed|failed to fetch|networkerror|network request failed|load failed|econnrefused|err_connection|network error/.test(m);
}

export type LlmHealth = { llmOk: boolean | null; refresh: () => Promise<boolean> };

/** Poll /api/health so the table can warn before a send, not only after a raw fetch error. */
export function useLlmHealth(intervalMs = 30_000): LlmHealth {
  const [llmOk, setLlmOk] = useState<boolean | null>(null);
  const refresh = useCallback(async () => {
    try {
      const r = await api<{ llm?: { ok?: boolean } }>("/api/health");
      const ok = r.llm?.ok !== false;
      setLlmOk(ok);
      return ok;
    } catch {
      setLlmOk(false);
      return false;
    }
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), intervalMs);
    return () => clearInterval(t);
  }, [refresh, intervalMs]);
  return { llmOk, refresh };
}
