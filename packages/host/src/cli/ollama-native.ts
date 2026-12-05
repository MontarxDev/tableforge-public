import { stripReasoning, type OllamaClient } from "../ai/ollama.js";

/** Native /api/chat client (num_ctx honoured). `pin` forces one model regardless of presets. Local only. */
export function nativeOllamaClientFor(root: string, model: string, numCtx: number, pin = false): OllamaClient {
  return {
    async chatCompletion(o: any) {
      const messages = o.messages.map((m: any) => ({
        role: m.role,
        content: m.content ?? "",
        ...(m.tool_calls ? { tool_calls: m.tool_calls.map((c: any) => ({ function: { name: c.function.name, arguments: (() => { try { return JSON.parse(c.function.arguments || "{}"); } catch { return {}; } })() } })) } : {}),
      }));
      const body: any = { model: pin ? model : (o.model ?? model), messages, tools: o.tools, stream: false, think: false, keep_alive: "10m", options: { num_ctx: numCtx, ...(process.env.TF_SEED ? { seed: Number(process.env.TF_SEED) } : {}), ...(typeof o.temperature === "number" ? { temperature: o.temperature } : {}) } };
      if (o.responseFormat) body.format = o.responseFormat?.json_schema?.schema ?? "json";
      const res = await fetch(`${root}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`ollama ${res.status}: ${await res.text()}`);
      const j: any = await res.json();
      const calls = (j.message?.tool_calls ?? []).map((c: any, i: number) => ({ id: `n${Date.now()}_${i}`, type: "function" as const, function: { name: c.function.name, arguments: JSON.stringify(c.function.arguments ?? {}) } }));
      return { choices: [{ message: { role: "assistant", content: stripReasoning(j.message?.content ?? ""), ...(calls.length ? { tool_calls: calls } : {}) } }], usage: { prompt_tokens: j.prompt_eval_count, completion_tokens: j.eval_count } };
    },
  };
}
