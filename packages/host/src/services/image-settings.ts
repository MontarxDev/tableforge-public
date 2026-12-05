/**
 * Host-wide image-generation settings. The default provider is Pollinations (free, no key).
 * An xAI Grok Imagine key, if pasted, is sealed at rest and never returned in full.
 * Live playtime gens use ONLY this store, never TF_LLM_API_KEY / DREAMCATCHER_GROK_API_KEY / XAI_API_KEY.
 */
import fs from "node:fs";
import path from "node:path";
import {
  createImageGenClient,
  createPollinationsClient,
  DEFAULT_IMAGE_MODEL,
  DEFAULT_POLLINATIONS_MODEL,
  type ImageGenClient,
} from "./image-gen.js";
import { maskKey, openSecret, sealSecret } from "./secret-box.js";

export const IMAGE_PROVIDERS = ["pollinations", "xai-grok-imagine"] as const;
export type ImageProviderId = (typeof IMAGE_PROVIDERS)[number];

export function isImageProvider(v: unknown): v is ImageProviderId {
  return v === "pollinations" || v === "xai-grok-imagine";
}

export type ImageSettingsPublic = {
  enabled: boolean;
  provider: ImageProviderId;
  model: string;
  /** True when this provider can run without a stored key (Pollinations). */
  requiresKey: boolean;
  /** Whether a key is stored (never the key itself). */
  keyConfigured: boolean;
  /** Masked hint like "••••abcd", or null. */
  keyHint: string | null;
  /** Enabled and ready (Pollinations, or xAI with a key), ignoring the monthly cap. */
  ready: boolean;
  monthlyBudget: number;
  /** Images generated this calendar month (host-wide). */
  monthlyUsed: number;
  /** Images generated since host start (visible spend counter). */
  sessionGenerated: number;
};

type Stored = {
  enabled: boolean;
  provider: ImageProviderId;
  model: string;
  /** Sealed ciphertext, or empty. */
  apiKeySealed: string;
  monthlyBudget: number;
  /** YYYY-MM → count */
  monthlyUsed: Record<string, number>;
};

const DEFAULTS: Stored = {
  enabled: false,
  provider: "pollinations",
  model: DEFAULT_POLLINATIONS_MODEL,
  apiKeySealed: "",
  monthlyBudget: 60,
  monthlyUsed: {},
};

function monthKey(d = new Date()) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function createImageSettingsStore(opts: {
  filePath: string;
  sessionSecret: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  pollinationsUrl?: string;
}) {
  let sessionGenerated = 0;
  let cachedClient: { sig: string; client: ImageGenClient } | null = null;

  function load(): Stored {
    try {
      const j = JSON.parse(fs.readFileSync(opts.filePath, "utf8"));
      const provider: ImageProviderId = isImageProvider(j.provider) ? j.provider : "pollinations";
      const fallbackModel = provider === "xai-grok-imagine" ? DEFAULT_IMAGE_MODEL : DEFAULT_POLLINATIONS_MODEL;
      return {
        enabled: Boolean(j.enabled),
        provider,
        model: String(j.model || fallbackModel).slice(0, 80),
        apiKeySealed: typeof j.apiKeySealed === "string" ? j.apiKeySealed : "",
        monthlyBudget: Math.max(0, Math.min(500, Number(j.monthlyBudget ?? 60) || 60)),
        monthlyUsed: j.monthlyUsed && typeof j.monthlyUsed === "object" ? j.monthlyUsed : {},
      };
    } catch {
      return { ...DEFAULTS, monthlyUsed: {} };
    }
  }

  function save(s: Stored) {
    fs.mkdirSync(path.dirname(opts.filePath), { recursive: true });
    const tmp = `${opts.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
    fs.renameSync(tmp, opts.filePath);
  }

  function rawKey(s: Stored): string | null {
    if (!s.apiKeySealed) return null;
    return openSecret(s.apiKeySealed, opts.sessionSecret);
  }

  function publicView(s = load()): ImageSettingsPublic {
    const key = rawKey(s);
    const m = monthKey();
    const requiresKey = s.provider === "xai-grok-imagine";
    return {
      enabled: s.enabled,
      provider: s.provider,
      model: s.model,
      requiresKey,
      keyConfigured: Boolean(key),
      keyHint: key ? maskKey(key) : null,
      ready: Boolean(s.enabled && (!requiresKey || key)),
      monthlyBudget: s.monthlyBudget,
      monthlyUsed: s.monthlyUsed[m] ?? 0,
      sessionGenerated,
    };
  }

  /** Active client when enabled and ready; else null. Never reads LLM env keys. */
  function client(): ImageGenClient | null {
    const s = load();
    if (!s.enabled) return null;
    if (s.provider === "pollinations") {
      const sig = `pollinations:${s.model}`;
      if (cachedClient?.sig === sig) return cachedClient.client;
      const c = createPollinationsClient({
        model: s.model,
        fetchImpl: opts.fetchImpl,
        baseUrl: opts.pollinationsUrl,
      });
      cachedClient = { sig, client: c };
      return c;
    }
    const key = rawKey(s);
    if (!key) return null;
    const baseUrl = (opts.baseUrl ?? process.env.TF_IMAGE_BASE_URL)?.trim();
    if (!baseUrl) return null;
    const sig = `xai:${key}:${s.model}:${baseUrl}`;
    if (cachedClient?.sig === sig) return cachedClient.client;
    const c = createImageGenClient({ apiKey: key, baseUrl, model: s.model, fetchImpl: opts.fetchImpl });
    cachedClient = { sig, client: c };
    return c;
  }

  function canGenerate(): { ok: true } | { ok: false; reason: "disabled" | "no_key" | "monthly_budget" } {
    const s = load();
    if (!s.enabled) return { ok: false, reason: "disabled" };
    if (s.provider === "xai-grok-imagine" && !rawKey(s)) return { ok: false, reason: "no_key" };
    const m = monthKey();
    if ((s.monthlyUsed[m] ?? 0) >= s.monthlyBudget) return { ok: false, reason: "monthly_budget" };
    return { ok: true };
  }

  /** Call after a successful image generation to bump counters. */
  function recordGeneration() {
    const s = load();
    const m = monthKey();
    s.monthlyUsed[m] = (s.monthlyUsed[m] ?? 0) + 1;
    save(s);
    sessionGenerated += 1;
  }

  function update(patch: {
    enabled?: boolean;
    provider?: ImageProviderId;
    model?: string;
    /** New key plaintext; empty string clears; omit to leave unchanged. */
    apiKey?: string | null;
    monthlyBudget?: number;
    clearKey?: boolean;
  }): ImageSettingsPublic {
    const s = load();
    if (typeof patch.enabled === "boolean") s.enabled = patch.enabled;
    if (patch.provider) {
      if (!isImageProvider(patch.provider)) throw new Error("Unknown image provider");
      if (s.provider !== patch.provider) {
        s.provider = patch.provider;
        s.model = patch.provider === "pollinations" ? DEFAULT_POLLINATIONS_MODEL : DEFAULT_IMAGE_MODEL;
        cachedClient = null;
      }
    }
    if (typeof patch.model === "string" && patch.model.trim()) s.model = patch.model.trim().slice(0, 80);
    if (typeof patch.monthlyBudget === "number") {
      const n = Math.floor(patch.monthlyBudget);
      if (!Number.isFinite(n) || n < 0 || n > 500) throw new Error("monthlyBudget must be 0–500");
      s.monthlyBudget = n;
    }
    if (patch.clearKey || patch.apiKey === "") {
      s.apiKeySealed = "";
      cachedClient = null;
    } else if (typeof patch.apiKey === "string" && patch.apiKey.trim()) {
      // Never persist or echo the plaintext.
      s.apiKeySealed = sealSecret(patch.apiKey.trim(), opts.sessionSecret);
      cachedClient = null;
    }
    save(s);
    return publicView(s);
  }

  return { publicView, client, canGenerate, recordGeneration, update, filePath: opts.filePath };
}

export type ImageSettingsStore = ReturnType<typeof createImageSettingsStore>;
