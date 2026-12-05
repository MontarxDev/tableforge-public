import type { AiPreset } from "@tableforge/shared";
import { env } from "../env.js";
import type { OllamaClient } from "./ollama.js";

/** Model behind each AI preset. TF_LLM_MODEL stays the fallback when a preset's model is missing or fails. */
export function presetModels() {
  return { smart: env.LLM_MODEL_SMART, smartFallback: env.LLM_MODEL_SMART_FALLBACK, fallback: env.LLM_MODEL };
}

/** Wrap the shared client so a campaign's preset picks the model; a failing preset model falls back once. */
export function withPreset(client: OllamaClient, preset: AiPreset | undefined): OllamaClient {
  const m = presetModels();
  // The table DM is Smart-only: AiPreset has no other member, so a Fast path cannot be written.
  const model: string | undefined = preset === "smart" ? m.smart : m.smart || m.fallback;
  if (!model) return client;
  // A missing/failing Smart model (e.g. tableforge-dm not installed) tries stock Smart before the plain fallback.
  const chain = [model, ...(model === m.smart && m.smartFallback && m.smartFallback !== model ? [m.smartFallback] : []), m.fallback].filter(
    (x, i, a): x is string => !!x && a.indexOf(x) === i,
  );
  const stream = client.chatCompletionStream;
  const turnDone = client.turnDone;
  return {
    // Round 9: the prefix keeper underneath needs the end-of-turn signal.
    ...(turnDone ? { turnDone: () => turnDone.call(client) } : {}),
    chatCompletion: async (opts) => {
      if (opts.model) return client.chatCompletion(opts);
      let err: unknown;
      for (const mdl of chain) {
        try {
          return await client.chatCompletion({ ...opts, model: mdl });
        } catch (e) {
          err = e;
        }
      }
      throw err;
    },
    ...(stream
      ? {
          chatCompletionStream: async (opts, handlers) => {
            if (opts.model) return stream(opts, handlers);
            let err: unknown;
            for (const [i, mdl] of chain.entries()) {
              // The previous model failed: the next one streams from scratch.
              if (i > 0) handlers.onRestart?.();
              try {
                return await stream({ ...opts, model: mdl }, handlers);
              } catch (e) {
                err = e;
              }
            }
            throw err;
          },
        }
      : {}),
  } as OllamaClient;
}
