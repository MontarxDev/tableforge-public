import { describe, it, expect, vi, afterEach } from "vitest";
import {
  createLlmClient,
  isCloudLlmUrl,
  ollamaKeepAlive,
  resolveLlmProvider,
  shouldSendOllamaThinkFields,
} from "../src/ai/ollama";

describe("resolveLlmProvider", () => {
  it("detects local ollama and other local openai-compat servers; there is no cloud provider", () => {
    expect(resolveLlmProvider("http://127.0.0.1:11434/v1")).toBe("ollama");
    expect(resolveLlmProvider("http://localhost:11434/v1")).toBe("ollama");
    expect(resolveLlmProvider("http://192.168.1.20:1234/v1")).toBe("openai-compat");
    expect(isCloudLlmUrl("https://api.x.ai/v1")).toBe(true);
    expect(isCloudLlmUrl("https://api.openai.com/v1")).toBe(true);
    expect(isCloudLlmUrl("https://evil.example.com/v1")).toBe(true);
    expect(isCloudLlmUrl("http://8.8.8.8/v1")).toBe(true);
    expect(isCloudLlmUrl("http://127.0.0.1:11434/v1")).toBe(false);
    expect(isCloudLlmUrl("http://10.1.2.3:11434/v1")).toBe(false);
    expect(isCloudLlmUrl("http://172.16.5.5:11434/v1")).toBe(false);
    expect(isCloudLlmUrl("http://[::1]:11434/v1")).toBe(false);
  });
});

describe("shouldSendOllamaThinkFields", () => {
  it("sends think fields only for local ollama by default", () => {
    expect(shouldSendOllamaThinkFields("http://127.0.0.1:11434/v1")).toBe(true);
    expect(shouldSendOllamaThinkFields("http://192.168.1.20:1234/v1")).toBe(false);
    expect(shouldSendOllamaThinkFields("http://192.168.1.20:1234/v1", true)).toBe(true);
  });
});

describe("createLlmClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("refuses cloud endpoints and never sends a bearer token", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const client = createLlmClient({ baseUrl: "https://api.x.ai/v1", model: "any" });
    await expect(client.chatCompletion({ messages: [{ role: "user", content: "hi" }] })).rejects.toThrow(/local-only/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("includes think fields for ollama without requiring an API key", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { role: "assistant", content: "ok" } }],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = createLlmClient({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "qwen3:8b",
    });
    await client.chatCompletion({
      messages: [{ role: "user", content: "hi" }],
      tools: [{ type: "function", function: { name: "roll_dice" } }],
    });

    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.authorization).toBeUndefined();
    const body = JSON.parse(init.body);
    expect(body.think).toBe(false);
    expect(body.reasoning_effort).toBe("none");
    expect(body.tool_choice).toBe("auto");
  });

  it("sends keep_alive -1 as a number unless TF_OLLAMA_KEEP_ALIVE overrides it", async () => {
    const prev = process.env.TF_OLLAMA_KEEP_ALIVE;
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { role: "assistant", content: "ok" } }] }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = createLlmClient({ baseUrl: "http://127.0.0.1:11434/v1", model: "gemma4:12b" });
    try {
      delete process.env.TF_OLLAMA_KEEP_ALIVE;
      expect(ollamaKeepAlive()).toBe(-1);
      await client.chatCompletion({ messages: [{ role: "user", content: "hi" }] });
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).keep_alive).toBe(-1);
      process.env.TF_OLLAMA_KEEP_ALIVE = "30m";
      expect(ollamaKeepAlive()).toBe("30m");
      await client.chatCompletion({ messages: [{ role: "user", content: "hi" }] });
      expect(JSON.parse(fetchMock.mock.calls[1][1].body).keep_alive).toBe("30m");
      process.env.TF_OLLAMA_KEEP_ALIVE = "-1";
      expect(ollamaKeepAlive()).toBe(-1);
    } finally {
      if (prev === undefined) delete process.env.TF_OLLAMA_KEEP_ALIVE;
      else process.env.TF_OLLAMA_KEEP_ALIVE = prev;
    }
  });
});
