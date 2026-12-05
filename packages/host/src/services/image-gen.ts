/**
 * Text-to-image clients for portraits, tokens, and living scene art.
 *
 * Default live option is Pollinations (free, no API key). xAI Grok Imagine remains available
 * when the DM pastes a key in Image settings. The host never uses LLM chat keys for images.
 * Callers must treat generation as optional: a failure leaves uploads and curated art in place.
 */
export type ImageGenClient = {
  model: string;
  generate(prompt: string, opts?: { aspectRatio?: string; resolution?: "1k" | "2k" }): Promise<Buffer>;
};

export const DEFAULT_IMAGE_MODEL = "grok-imagine-image-2.0";
export const POLLINATIONS_URL = "https://image.pollinations.ai/prompt";
export const DEFAULT_POLLINATIONS_MODEL = "flux";

/** Pixel size for a brief. Pollinations is a public free endpoint, so we stay modest. */
export function pollinationsSize(opts?: { aspectRatio?: string; resolution?: "1k" | "2k" }): { width: number; height: number } {
  const scale = opts?.resolution === "2k" ? 1.25 : 1;
  const ar = opts?.aspectRatio ?? "1:1";
  const base =
    ar === "16:9" ? [1024, 576] : ar === "3:4" ? [768, 1024] : ar === "4:3" ? [1024, 768] : [1024, 1024];
  return { width: Math.round(base[0] * scale), height: Math.round(base[1] * scale) };
}

/** Free, no-key Pollinations GET. Failures throw a short error; callers must catch them. */
export function createPollinationsClient(opts?: {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  model?: string;
}): ImageGenClient {
  const baseUrl = (opts?.baseUrl ?? process.env.TF_POLLINATIONS_URL ?? POLLINATIONS_URL).replace(/\/+$/, "");
  const model = opts?.model?.trim() || DEFAULT_POLLINATIONS_MODEL;
  const f = opts?.fetchImpl ?? fetch;
  return {
    model,
    async generate(prompt, o = {}) {
      const { width, height } = pollinationsSize(o);
      const url = `${baseUrl}/${encodeURIComponent(String(prompt ?? "").slice(0, 1200))}?width=${width}&height=${height}&nologo=true&model=${encodeURIComponent(model)}`;
      try {
        const res = await f(url, { method: "GET", signal: AbortSignal.timeout(45_000), headers: { accept: "image/*" } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const ctype = (res.headers.get("content-type") ?? "").toLowerCase();
        if (ctype.includes("application/json") || ctype.includes("text/html")) {
          throw new Error("did not return an image");
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (!buf.length) throw new Error("empty image");
        return buf;
      } catch (e: any) {
        throw new Error(`Pollinations unavailable: ${String(e?.message ?? e).slice(0, 200)}`);
      }
    },
  };
}

export function createImageGenClient(opts: { apiKey: string; baseUrl: string; model?: string; fetchImpl?: typeof fetch }): ImageGenClient {
  const baseUrl = opts.baseUrl.replace(/\/+$/, "");
  if (!baseUrl) throw new Error("Image generation requires a base URL (TF_IMAGE_BASE_URL).");
  const model = opts.model || DEFAULT_IMAGE_MODEL;
  const f = opts.fetchImpl ?? fetch;
  const apiKey = opts.apiKey;
  return {
    model,
    async generate(prompt, o = {}) {
      let lastErr = "image generation failed";
      for (let attempt = 1; attempt <= 4; attempt++) {
        const res = await f(`${baseUrl}/images/generations`, {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({
            model,
            prompt,
            n: 1,
            aspect_ratio: o.aspectRatio ?? "16:9",
            resolution: o.resolution ?? "2k",
            quality: "medium",
            response_format: "b64_json",
          }),
        });
        if (res.status === 429 || res.status >= 500) {
          lastErr = `HTTP ${res.status}`;
          await new Promise((r) => setTimeout(r, Math.min(30_000, 1500 * 2 ** attempt)));
          continue;
        }
        const json: any = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(String(json?.error?.message ?? json?.error ?? `HTTP ${res.status}`));
        const b64 = json?.data?.[0]?.b64_json;
        if (!b64) throw new Error("No image data in response");
        return Buffer.from(b64, "base64");
      }
      throw new Error(lastErr);
    },
  };
}

/**
 * Offline / batch scripts only. The Tableforge host must NOT use this with TF_LLM_API_KEY,
 * DREAMCATCHER_GROK_API_KEY, or XAI_API_KEY — live gens go through image-settings.
 * Accepts TF_IMAGE_API_KEY alone (or TF_SCENE_ART=off to force null).
 */
export function imageGenFromEnv(env: NodeJS.ProcessEnv = process.env): ImageGenClient | null {
  if (/^(off|0|false|presets?)$/i.test(env.TF_SCENE_ART?.trim() ?? "")) return null;
  const key = env.TF_IMAGE_API_KEY?.trim();
  const baseUrl = env.TF_IMAGE_BASE_URL?.trim();
  if (!key || !baseUrl) return null;
  return createImageGenClient({ apiKey: key, baseUrl, model: env.TF_IMAGE_MODEL?.trim() });
}

export function characterPortraitPrompt(input: {
  name?: string | null;
  speciesSlug?: string | null;
  raceSlug?: string | null;
  classSlug?: string | null;
  appearance?: string | null;
}): string {
  const who = [input.name, input.speciesSlug || input.raceSlug, input.classSlug].filter(Boolean).join(", ");
  const look = String(input.appearance ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
  return `Fantasy tabletop character portrait, painted bust, ${who || "adventurer"}${look ? `, ${look}` : ""}. No text, no watermark, no logo.`;
}
