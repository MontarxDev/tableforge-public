import { afterEach, describe, expect, it, vi } from "vitest";
import { createOllamaEmbedder } from "../src/rules/embedder";

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//;

describe("rules lookups are local and offline only", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("the rules embedder only calls a loopback Ollama", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      urls.push(String(u));
      return { ok: true, json: async () => ({ embeddings: [[1, 0]] }) };
    }));
    await createOllamaEmbedder({ baseUrl: "http://127.0.0.1:11434/v1", model: "nomic-embed-text" }).embed(["grapple"], "query");
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(LOOPBACK);
  });

  it("refuses a cloud embeddings host", () => {
    expect(() => createOllamaEmbedder({ baseUrl: "https://api.x.ai/v1", model: "x" })).toThrow(/local-only/);
  });
});
