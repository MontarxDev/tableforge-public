import path from "node:path";
import { isCloudLlmUrl, resolveLlmProvider, type LlmProviderId } from "./ai/ollama.js";

const DEFAULT_OLLAMA_BASE = "http://127.0.0.1:11434/v1";
/** Last-resort model when no preset model answers. Smart-only product rule: this is the stock Smart model, never a Fast one. */
const DEFAULT_OLLAMA_MODEL = "gemma4:12b";

/**
 * Tableforge is local and offline: the DM never talks to a cloud LLM and never reads a cloud API key.
 * A cloud base URL (e.g. api.x.ai) is ignored and the local Ollama default is used instead.
 */
function resolveBaseUrl(): string {
  const raw =
    process.env.TF_LLM_BASE_URL?.trim() ||
    process.env.TF_OLLAMA_BASE_URL?.trim() ||
    process.env.TABLEFORGE_LLM_BASE_URL?.trim() ||
    DEFAULT_OLLAMA_BASE;
  if (isCloudLlmUrl(raw)) {
    console.warn(`[env] Ignoring cloud LLM base URL ${safeHost(raw)}; Tableforge's DM is local-only (${DEFAULT_OLLAMA_BASE}).`);
    return DEFAULT_OLLAMA_BASE;
  }
  return raw;
}

function safeHost(u: string): string {
  try {
    return new URL(u).host;
  } catch {
    return "invalid-url";
  }
}

function resolveModel(): string {
  return (
    process.env.TF_LLM_MODEL?.trim() ||
    process.env.TF_OLLAMA_MODEL?.trim() ||
    process.env.TABLEFORGE_LLM_MODEL?.trim() ||
    DEFAULT_OLLAMA_MODEL
  );
}

const LLM_BASE_URL = resolveBaseUrl();
const LLM_MODEL = resolveModel();
/** Smart = tableforge-dm (fine-tuned gemma4:12b, v5 passed the gate 2026-10-11, docs/dm-model-training.md);
 * stock gemma4:12b is the Smart fallback when tableforge-dm is not installed. There is no Fast preset. */
const BAKEOFF_SMART = "tableforge-dm";
const BAKEOFF_SMART_FALLBACK = "gemma4:12b";
const MODEL_EXPLICIT = !!(process.env.TF_LLM_MODEL?.trim() || process.env.TF_OLLAMA_MODEL?.trim() || process.env.TABLEFORGE_LLM_MODEL?.trim());
const presetDefault = (pick: string) => (resolveLlmProvider(LLM_BASE_URL) === "ollama" && (!MODEL_EXPLICIT || LLM_MODEL === DEFAULT_OLLAMA_MODEL) ? pick : LLM_MODEL);
const LLM_PROVIDER: LlmProviderId = resolveLlmProvider(LLM_BASE_URL);

export const env = {
  PORT: Number(process.env.TF_PORT ?? process.env.PORT ?? 8787),
  DB_PATH: process.env.TF_DB_PATH ?? path.resolve(process.cwd(), "tableforge.db"),
  SESSION_SECRET: process.env.TF_SESSION_SECRET ?? "dev-tableforge-secret-change-me",
  /** @deprecated Use LLM_BASE_URL — alias kept for Omarchy scripts/docs. */
  OLLAMA_BASE_URL: LLM_BASE_URL,
  /** @deprecated Use LLM_MODEL */
  OLLAMA_MODEL: LLM_MODEL,
  LLM_BASE_URL,
  LLM_MODEL,
  /** The table DM's Smart model (the only DM preset). */
  LLM_MODEL_SMART: process.env.TF_LLM_MODEL_SMART?.trim() || presetDefault(BAKEOFF_SMART),
  /** Tried before LLM_MODEL when the Smart model is missing or fails (keeps the DM on Smart, never Fast). */
  LLM_MODEL_SMART_FALLBACK: process.env.TF_LLM_MODEL_SMART_FALLBACK?.trim() || presetDefault(BAKEOFF_SMART_FALLBACK),
  LLM_PROVIDER,
  /** Safe host only — never include credentials. */
  LLM_BASE_HOST: (() => {
    try {
      return new URL(LLM_BASE_URL).host;
    } catch {
      return "unknown";
    }
  })(),
  CATALOG_ROOT: process.env.TF_CATALOG_ROOT ?? path.resolve(process.cwd(), "../../data/catalogs"),
  THEME_ROOT: process.env.TF_THEME_ROOT ?? path.resolve(process.cwd(), "../../data/themes"),
  UPLOAD_ROOT: process.env.TF_UPLOAD_ROOT ?? path.resolve(process.cwd(), "../../data/uploads"),
  ART_ROOT: process.env.TF_ART_ROOT ?? path.resolve(process.cwd(), "../../data/art"),
};
