import { isCloudLlmUrl } from "../ai/ollama.js";

/**
 * Optional semantic embeddings for rules RAG via a local Ollama (nomic-embed-text).
 * When Ollama/the model is unavailable (e.g. box cloud mode) callers fall back to BM25 only.
 */
export type Embedder = {
  model: string;
  embed: (texts: string[], kind: "document" | "query") => Promise<number[][]>;
};

/** nomic-embed-text expects task prefixes. */
function prefix(model: string, kind: "document" | "query") {
  if (!/nomic/i.test(model)) return "";
  return kind === "query" ? "search_query: " : "search_document: ";
}

export function createOllamaEmbedder(opts: { baseUrl: string; model: string; timeoutMs?: number }): Embedder {
  const base = opts.baseUrl.replace(/\/v1\/?$/, "").replace(/\/$/, "");
  // Rules lookups are local and offline only: a cloud embeddings host is refused up front.
  if (isCloudLlmUrl(base)) throw new Error("Rules embeddings are local-only; refusing a cloud host.");
  return {
    model: opts.model,
    async embed(texts, kind) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 60_000);
      try {
        const res = await fetch(`${base}/api/embed`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: opts.model, input: texts.map((x) => prefix(opts.model, kind) + x) }),
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`embed ${res.status}: ${await res.text()}`);
        const body = (await res.json()) as { embeddings: number[][] };
        return body.embeddings.map(normalize);
      } finally {
        clearTimeout(t);
      }
    },
  };
}

export function normalize(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
  return v.map((x) => x / n);
}

export function dot(a: number[], b: number[]): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

/**
 * Resolve the embedder from env. TF_EMBED=off disables. TF_EMBED_BASE_URL / TF_EMBED_MODEL override.
 * Default: only when the DM LLM itself is a local Ollama (Omarchy), since box cloud mode has no Ollama.
 */
export function embedderFromEnv(llmBaseUrl: string, llmProvider: string): Embedder | null {
  const mode = (process.env.TF_EMBED ?? "auto").toLowerCase();
  if (mode === "off" || mode === "0" || mode === "false") return null;
  const explicit = process.env.TF_EMBED_BASE_URL?.trim();
  const base = explicit || (llmProvider === "ollama" ? llmBaseUrl : "");
  if (!base) return null;
  return createOllamaEmbedder({ baseUrl: base, model: process.env.TF_EMBED_MODEL?.trim() || "nomic-embed-text" });
}
