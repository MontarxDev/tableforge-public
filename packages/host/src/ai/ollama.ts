export type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
};

export type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type OllamaResponse = {
  choices: Array<{
    message: {
      role: string;
      content: string | null;
      tool_calls?: ToolCall[];
    };
  }>;
  /** OpenAI-compat usage block (Ollama fills prompt_tokens = prompt_eval_count). */
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

export type ChatCompletionOpts = {
  messages: ChatMessage[];
  tools?: unknown[];
  model?: string;
  /** Constrained output, e.g. { type: "json_schema", json_schema: { name, schema } } (Ollama ≥0.5 and OpenAI-compat honour it). */
  responseFormat?: unknown;
  temperature?: number;
  /** Output cap (OpenAI max_tokens → Ollama num_predict). The caller trims any cut-off sentence. */
  maxTokens?: number;
  /** Round 9: marks a DM-turn request so the prefix keeper (prefix-cache.ts) can keep its prefix warm. Not sent. */
  prefixRole?: "dm";
  /** How many leading tools belong to that stable prefix (the rest are per-turn extras). Not sent. */
  prefixTools?: number;
};

export type StreamHandlers = {
  /** Raw content delta (reasoning not yet stripped: run it through NarrationStream). */
  onDelta?: (text: string) => void;
  /** The model started emitting a tool call: this round's text will be discarded. */
  onToolCall?: (name?: string) => void;
  /** The request is being retried (e.g. preset model → fallback model): drop any text streamed so far. */
  onRestart?: () => void;
};

export type OllamaClient = {
  chatCompletion: (opts: ChatCompletionOpts) => Promise<OllamaResponse>;
  /** Same request streamed (SSE); resolves to the assembled response. Optional: callers fall back to chatCompletion. */
  chatCompletionStream?: (opts: ChatCompletionOpts, handlers: StreamHandlers) => Promise<OllamaResponse>;
  /** Round 9: the DM turn is over (prefix-cache.ts primes the cached prefix now, if it needs it). Optional. */
  turnDone?: () => void;
};

/** Parse an OpenAI-compatible SSE chat stream into one response, reporting deltas as they arrive. */
export async function readChatStream(body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>, h: StreamHandlers): Promise<OllamaResponse> {
  const dec = new TextDecoder();
  let buf = "";
  let content = "";
  let role = "assistant";
  let sawTool = false;
  let usage: OllamaResponse["usage"];
  const calls: ToolCall[] = [];
  const handle = (line: string) => {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let j: any;
    try {
      j = JSON.parse(data);
    } catch {
      return;
    }
    if (j.usage) usage = j.usage;
    const ch = j.choices?.[0];
    const d = ch?.delta ?? ch?.message;
    if (!d) return;
    if (d.role) role = d.role;
    if (typeof d.content === "string" && d.content) {
      content += d.content;
      h.onDelta?.(d.content);
    }
    for (const tc of d.tool_calls ?? []) {
      if (!sawTool) {
        sawTool = true;
        h.onToolCall?.(tc.function?.name || undefined);
      }
      const idx = typeof tc.index === "number" ? tc.index : calls.length;
      calls[idx] ??= { id: tc.id || `call_${idx}`, type: "function", function: { name: "", arguments: "" } };
      if (tc.id) calls[idx].id = tc.id;
      if (tc.function?.name) calls[idx].function.name += tc.function.name;
      if (tc.function?.arguments != null) calls[idx].function.arguments += typeof tc.function.arguments === "string" ? tc.function.arguments : JSON.stringify(tc.function.arguments);
    }
  };
  for await (const chunk of body as AsyncIterable<Uint8Array>) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      handle(buf.slice(0, i).trim());
      buf = buf.slice(i + 1);
    }
  }
  handle(buf.trim());
  const tool_calls = calls.filter(Boolean);
  return { choices: [{ message: { role, content: stripReasoning(content), ...(tool_calls.length ? { tool_calls } : {}) } }], ...(usage ? { usage } : {}) };
}

/** TF_LLM_TIMING=1: one JSON line per model call (latency work, round 7). Never logs message text beyond a short tag. */
function logTiming(t0: number, body: Record<string, unknown>, json: OllamaResponse | null) {
  if (!process.env.TF_LLM_TIMING) return;
  const msgs = (body.messages as any[]) ?? [];
  const chars = msgs.reduce((n, m) => n + String(m?.content ?? "").length, 0);
  const m = json?.choices?.[0]?.message;
  console.log(
    "[llm-timing] " +
      JSON.stringify({
        ms: Date.now() - t0,
        model: body.model,
        msgs: msgs.length,
        chars,
        sysChars: String(msgs[0]?.content ?? "").length,
        tools: Array.isArray(body.tools) ? (body.tools as unknown[]).length : 0,
        fmt: Boolean(body.response_format ?? (body as any).responseFormat),
        prompt: json?.usage?.prompt_tokens,
        out: json?.usage?.completion_tokens,
        toolCalls: (m?.tool_calls ?? []).map((t: any) => t.function?.name),
        tag: String(msgs[0]?.content ?? "").slice(0, 40),
      }),
  );
}

export type LlmClientOptions = {
  baseUrl: string;
  model: string;
  /** When true, include Ollama-only think/reasoning fields. Default: auto from baseUrl. */
  ollamaThinkFields?: boolean;
};

/** Local providers only: Ollama on loopback, or another OpenAI-compatible server the user runs on the LAN (LM Studio, llama.cpp). No cloud provider exists. */
export type LlmProviderId = "ollama" | "openai-compat";

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return baseUrl.toLowerCase();
  }
}

function ipv4Parts(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map((n) => Number(n));
  if (parts.some((n) => n > 255)) return null;
  return parts;
}

/** Loopback, RFC1918, link-local, IPv6 ULA, and mDNS `.local` names. Public hosts are refused. */
export function isLoopbackOrLanHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  const v4 = ipv4Parts(host);
  if (v4) {
    const [a, b] = v4;
    if (a === 127 || a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  if (!host.includes(":")) return false;
  if (host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host);
  if (mapped) return isLoopbackOrLanHost(mapped[1]);
  if (host.startsWith("fe80:")) return true;
  return /^f[cd][0-9a-f]{0,2}:/.test(host);
}

/**
 * True when a base URL is not an allowlisted loopback/LAN host.
 * Any other host (cloud APIs, public IPs, arbitrary DNS names) is refused.
 */
export function isCloudLlmUrl(baseUrl: string): boolean {
  try {
    const u = new URL(baseUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return true;
    return !isLoopbackOrLanHost(u.hostname);
  } catch {
    return true;
  }
}

export function resolveLlmProvider(baseUrl: string): LlmProviderId {
  const host = hostOf(baseUrl);
  if (host === "localhost" || host.endsWith(".localhost") || host === "::1" || host.startsWith("127.")) return "ollama";
  return "openai-compat";
}

export function shouldSendOllamaThinkFields(baseUrl: string, override?: boolean): boolean {
  if (typeof override === "boolean") return override;
  return resolveLlmProvider(baseUrl) === "ollama";
}

/**
 * Native Ollama keep_alive. Unset and "-1" mean stay loaded (JSON number -1).
 * The string "-1" is not a Go duration, so Ollama would reject it on /api.
 * A unit string such as "30m" is passed through. TF_OLLAMA_KEEP_ALIVE overrides.
 */
export function ollamaKeepAlive(raw = process.env.TF_OLLAMA_KEEP_ALIVE): number | string {
  const v = raw?.trim() ?? "";
  if (v === "" || v === "-1") return -1;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}

export function createLlmClient(opts: LlmClientOptions): OllamaClient {
  const baseUrl = opts.baseUrl.replace(/\/$/, "");
  const defaultModel = opts.model;
  const sendThink = shouldSendOllamaThinkFields(baseUrl, opts.ollamaThinkFields);

  const request = async ({ messages, tools, model: overrideModel, responseFormat, temperature, maxTokens }: ChatCompletionOpts, stream: boolean) => {
      const body: Record<string, unknown> = {
        model: overrideModel ?? defaultModel,
        messages,
        tools,
        tool_choice: tools ? "auto" : undefined,
      };
      if (responseFormat) body.response_format = responseFormat;
      if (typeof temperature === "number") body.temperature = temperature;
      if (typeof maxTokens === "number" && maxTokens > 0) body.max_tokens = maxTokens;
      if (sendThink) {
        body.reasoning_effort = "none";
        body.think = false;
      }
      // /v1 may ignore keep_alive; OLLAMA_KEEP_ALIVE on the server is what pins the DM.
      // Native callers still send it. -1 stays loaded until the process unloads the model.
      if (resolveLlmProvider(baseUrl) === "ollama") {
        body.keep_alive = ollamaKeepAlive();
      }

      const headers: Record<string, string> = {
        "content-type": "application/json",
      };
      if (isCloudLlmUrl(baseUrl)) throw new Error("Cloud LLM endpoints are disabled: Tableforge's DM is local-only.");

      if (stream) (body.stream = true, (body.stream_options = { include_usage: true }));
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text();
        const provider = resolveLlmProvider(baseUrl);
        throw new Error(`LLM error (${provider}) ${res.status}: ${text}`);
      }
      return res;
  };

  return {
    async chatCompletion(opts) {
      const t0 = Date.now();
      const res = await request(opts, false);
      const json = (await res.json()) as OllamaResponse;
      logTiming(t0, { ...opts, model: opts.model ?? defaultModel } as any, json);
      for (const ch of json.choices ?? []) {
        const m = ch?.message as { content?: unknown } | undefined;
        if (m && typeof m.content === "string") m.content = stripReasoning(m.content);
      }
      return json;
    },
    async chatCompletionStream(opts, handlers) {
      const t0 = Date.now();
      const res = await request(opts, true);
      // A server that ignores stream:true answers with plain JSON.
      if (!/event-stream/i.test(res.headers.get("content-type") ?? "") || !res.body) {
        const json = (await res.json()) as OllamaResponse;
        const m = json.choices?.[0]?.message;
        if (m && typeof m.content === "string") {
          m.content = stripReasoning(m.content);
          if (m.tool_calls?.length) handlers.onToolCall?.(m.tool_calls[0]?.function?.name);
          else if (m.content) handlers.onDelta?.(m.content);
        }
        return json;
      }
      const out = await readChatStream(res.body, handlers);
      logTiming(t0, { ...opts, model: opts.model ?? defaultModel } as any, out);
      return out;
    },
  };
}

/**
 * Some local models (qwen3 MoE) ignore think:false and prepend their chain of thought, ending in "</think>".
 * Players must never see it: drop <think>…</think> blocks and anything before a stray closing tag.
 */
export function stripReasoning(text: string): string {
  // Gemma 4's thinking channel ("thought\n<channel|>Reply…", "<|channel>thought …<channel|>Reply…"): keep the reply.
  if (/<channel\|>/.test(text)) text = text.slice(text.lastIndexOf("<channel|>") + "<channel|>".length).trim();
  else if (/^\s*<\|channel>/.test(text)) return "";
  if (!/<\/?think>/i.test(text)) return text;
  let out = text.replace(/<think>[\s\S]*?<\/think>/gi, "");
  const close = out.search(/<\/think>/i);
  if (close >= 0) out = out.slice(close + "</think>".length);
  return out.replace(/<think>[\s\S]*$/i, "").trim();
}

/** @deprecated Prefer createLlmClient — kept for Omarchy/local call sites. */
export function createOllamaClient(
  baseUrl: string,
  model: string,
): OllamaClient {
  return createLlmClient({ baseUrl, model });
}
