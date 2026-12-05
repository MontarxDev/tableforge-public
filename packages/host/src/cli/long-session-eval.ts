/**
 * Six-Hour Table eval CLI.
 *   tsx src/cli/long-session-eval.ts                       # stub DM, memory on vs off, rules router
 *   tsx src/cli/long-session-eval.ts --router laya          # + Laya CPU sidecar (TF_LAYA_URL, default 127.0.0.1:8765)
 *   tsx src/cli/long-session-eval.ts --real tableforge-dm   # fast replay: probe turns hit the local Ollama model
 * Real-model runs need an idle GPU (never during training). Local Ollama only; no cloud keys are read.
 */
import { runSixHourTable } from "../eval/six-hour-table.js";
import { RulesRouter, LayaRouter } from "../ai/memory/router.js";
import { stripReasoning, type OllamaClient } from "../ai/ollama.js";
import { contextWindow } from "../ai/memory/tokens.js";

/**
 * Eval client on Ollama's native /api/chat so num_ctx is actually applied (the /v1 OpenAI-compat
 * endpoint ignores it and runs at the server default). Local only.
 */
export function nativeOllamaClient(root: string, model: string, numCtx: number): OllamaClient {
  return {
    async chatCompletion(o) {
      const messages = o.messages.map((m: any) => ({
        role: m.role,
        content: m.content ?? "",
        ...(m.tool_calls ? { tool_calls: m.tool_calls.map((c: any) => ({ function: { name: c.function.name, arguments: (() => { try { return JSON.parse(c.function.arguments || "{}"); } catch { return {}; } })() } })) } : {}),
      }));
      const body: any = { model: o.model ?? model, messages, tools: o.tools, stream: false, think: false, keep_alive: "10m", options: { num_ctx: numCtx, ...(typeof o.temperature === "number" ? { temperature: o.temperature } : {}) } };
      if (o.responseFormat) body.format = (o.responseFormat as any)?.json_schema?.schema ?? "json";
      const res = await fetch(`${root}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`ollama ${res.status}: ${await res.text()}`);
      const j: any = await res.json();
      const calls = (j.message?.tool_calls ?? []).map((c: any, i: number) => ({ id: `n${Date.now()}_${i}`, type: "function" as const, function: { name: c.function.name, arguments: JSON.stringify(c.function.arguments ?? {}) } }));
      return { choices: [{ message: { role: "assistant", content: stripReasoning(j.message?.content ?? ""), ...(calls.length ? { tool_calls: calls } : {}) } }], usage: { prompt_tokens: j.prompt_eval_count, completion_tokens: j.eval_count } };
    },
  };
}

const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const turns = Number(arg("--turns") ?? 900);
const routerKind = arg("--router") ?? "rules";
const router = routerKind === "laya" ? new LayaRouter({ baseUrl: process.env.TF_LAYA_URL ?? "http://127.0.0.1:8765", timeoutMs: 3000 }) : new RulesRouter();
const realName = arg("--real");
const base = (process.env.TF_EVAL_OLLAMA ?? "http://127.0.0.1:11434").replace(/\/v1\/?$/, "");
if (realName && !/^(http:\/\/)?(127\.0\.0\.1|localhost)/.test(base)) throw new Error("real-model eval is local Ollama only");
const realModel = realName ? nativeOllamaClient(base, realName, contextWindow()) : null;
const out: any = {};
if (!arg("--only-on")) out.off = await runSixHourTable({ turns, memory: false, router });
out.on = await runSixHourTable({ turns, memory: true, router, realModel });
console.log(JSON.stringify(out, null, 2));
