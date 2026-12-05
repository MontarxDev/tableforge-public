import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  SCENE_PRESETS,
  SCENE_STYLE_PROMPT,
  pickScenePreset,
  sceneKey,
  scenePresetPath,
  type SceneArt,
} from "@tableforge/shared";
import type { ImageGenClient } from "./image-gen.js";
import { publish } from "./realtime.js";

/**
 * Living scene art. Per-campaign cache in <uploadRoot>/scenes/<campaignId>/ (index.json + images).
 *
 * setScene() answers immediately (reused image, or the best curated backdrop) so the DM turn is
 * never blocked; when an image API is configured and the session budget allows, a painterly
 * 16:9 illustration is generated in the background and crossfades in over SSE. Custom DM
 * uploads for a location always win over generated art.
 */
export type SceneSettings = { autoGenerate: boolean; maxImagesPerSession: number };
type SceneIndex = {
  settings: SceneSettings;
  current: SceneArt | null;
  entries: SceneArt[];
  generatedBySession: Record<string, number>;
};

export type SetSceneInput = {
  campaignId: string;
  sessionId?: string | null;
  title?: string | null;
  description?: string | null;
  mood?: string | null;
  location?: string | null;
  /** Force a new generated image even if this place has art (DM "regenerate"). */
  regenerate?: boolean;
  /** Use a specific curated backdrop. */
  presetSlug?: string | null;
  /** Explicit cache key (regenerate keeps the same place). */
  key?: string | null;
  /** Optional brief hash for dedupe with the look-ahead planner. */
  briefHash?: string | null;
  /** Prefer this art URL immediately (look-ahead ready art). */
  preferUrl?: string | null;
};

export type SetSceneResult = {
  scene: SceneArt;
  reused: boolean;
  pending: boolean;
  /** Why no new image was generated (when not pending). */
  reason?: "offline" | "budget" | "disabled" | "reused" | "preset";
};

export const DEFAULT_SCENE_SETTINGS: SceneSettings = {
  autoGenerate: true,
  maxImagesPerSession: Math.max(0, Number(process.env.TF_SCENE_MAX_PER_SESSION ?? 6) || 6),
};

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_TEXT = 400;

function clean(s: string | null | undefined, max = MAX_TEXT) {
  return String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

async function toWebp(buf: Buffer): Promise<{ data: Buffer; ext: string }> {
  try {
    const mod = "sharp";
    const sharp = (await import(mod)).default as any;
    const data: Buffer = await sharp(buf).rotate().resize(1920, 1080, { fit: "cover", position: "centre" }).webp({ quality: 82 }).toBuffer();
    return { data, ext: "webp" };
  } catch {
    // sharp unavailable: keep the original encoding.
    const ext = buf[0] === 0x89 && buf[1] === 0x50 ? "png" : buf.slice(8, 12).toString() === "WEBP" ? "webp" : "jpg";
    return { data: buf, ext };
  }
}

export function sceneMime(file: string) {
  const ext = path.extname(file).toLowerCase();
  return ext === ".webp" ? "image/webp" : ext === ".png" ? "image/png" : ext === ".gif" ? "image/gif" : "image/jpeg";
}

export function createSceneService(opts: {
  uploadRoot: string;
  /** Static client (tests) or a getter so Image settings can change without restart. */
  imageGen?: ImageGenClient | null | (() => ImageGenClient | null);
  onScene?: (campaignId: string, scene: SceneArt) => void;
  /** Called after a successful cloud generation (host monthly/session counters). */
  onGenerated?: () => void;
}) {
  const resolveImageGen = (): ImageGenClient | null => {
    const g = opts.imageGen;
    if (typeof g === "function") return g();
    return g ?? null;
  };
  const pending = new Set<Promise<unknown>>();
  const inflight = new Map<string, Promise<SceneArt | null>>();

  function dir(campaignId: string) {
    if (!SAFE_ID.test(campaignId)) throw new Error("bad campaign id");
    return path.join(opts.uploadRoot, "scenes", campaignId);
  }
  function load(campaignId: string): SceneIndex {
    const f = path.join(dir(campaignId), "index.json");
    try {
      const j = JSON.parse(fs.readFileSync(f, "utf8"));
      return { settings: { ...DEFAULT_SCENE_SETTINGS, ...(j.settings ?? {}) }, current: j.current ?? null, entries: j.entries ?? [], generatedBySession: j.generatedBySession ?? {} };
    } catch {
      return { settings: { ...DEFAULT_SCENE_SETTINGS }, current: null, entries: [], generatedBySession: {} };
    }
  }
  function save(campaignId: string, idx: SceneIndex) {
    const d = dir(campaignId);
    fs.mkdirSync(d, { recursive: true });
    if (idx.entries.length > 200) idx.entries = idx.entries.slice(-200);
    fs.writeFileSync(path.join(d, "index.json"), JSON.stringify(idx, null, 2));
  }
  function announce(campaignId: string, scene: SceneArt | null, isPending = false) {
    publish(campaignId, { type: "scene", scene, pending: isPending });
    if (scene && opts.onScene) {
      try {
        opts.onScene(campaignId, scene);
      } catch {
        /* journal hook is best-effort */
      }
    }
  }
  function budgetKey(sessionId?: string | null) {
    return sessionId || "no-session";
  }
  function entry(campaignId: string, p: Omit<SceneArt, "id" | "campaignId" | "createdAt">): SceneArt {
    return { id: randomUUID(), campaignId, createdAt: new Date().toISOString(), ...p };
  }

  function buildPrompt(title: string, description: string, mood: string | null) {
    const bits = [title && `Location: ${title}.`, description && `Scene: ${description}.`, mood && `Mood: ${mood}.`].filter(Boolean).join(" ");
    return `${SCENE_STYLE_PROMPT} ${bits}`;
  }

  async function generate(campaignId: string, base: SceneArt, sessionId: string | null | undefined): Promise<SceneArt | null> {
    if (!resolveImageGen()) return null;
    const flightKey = `${campaignId}|${base.key}`;
    const existing = inflight.get(flightKey);
    if (existing) return existing;
    const job = (async () => {
      try {
        const raw = await resolveImageGen()!.generate(buildPrompt(base.title, base.description, base.mood), { aspectRatio: "16:9", resolution: "2k" });
        const { data, ext } = await toWebp(raw);
        const id = randomUUID();
        const file = `${id}.${ext}`;
        fs.mkdirSync(dir(campaignId), { recursive: true });
        fs.writeFileSync(path.join(dir(campaignId), file), data);
        const idx = load(campaignId);
        const gen: SceneArt = { ...base, id, source: "generated", url: `/api/scenes/${campaignId}/${file}`, createdAt: new Date().toISOString(), sessionId: sessionId ?? null, briefHash: base.briefHash ?? null };
        idx.entries.push(gen);
        // Only swap the backdrop if the table is still in this place and no custom upload took over.
        if (idx.current && idx.current.key === base.key && idx.current.source !== "upload") {
          idx.current = gen;
          save(campaignId, idx);
          announce(campaignId, gen, false);
        } else {
          save(campaignId, idx);
        }
        try { opts.onGenerated?.(); } catch { /* counters are best-effort */ }
        return gen;
      } catch (e: any) {
        console.warn(`[scene-art] generation failed for campaign ${campaignId}: ${String(e?.message ?? e).slice(0, 200)}`);
        // Refund the budget slot on failure.
        const idx = load(campaignId);
        const k = budgetKey(sessionId);
        idx.generatedBySession[k] = Math.max(0, (idx.generatedBySession[k] ?? 1) - 1);
        save(campaignId, idx);
        announce(campaignId, idx.current, false);
        return null;
      } finally {
        inflight.delete(flightKey);
      }
    })();
    inflight.set(flightKey, job);
    pending.add(job);
    void job.finally(() => pending.delete(job));
    return job;
  }

  function startGeneration(campaignId: string, idx: SceneIndex, base: SceneArt, sessionId: string | null | undefined, force: boolean): SetSceneResult["reason"] | "pending" {
    if (!resolveImageGen()) return "offline";
    if (!force && !idx.settings.autoGenerate) return "disabled";
    const k = budgetKey(sessionId);
    const used = idx.generatedBySession[k] ?? 0;
    if (used >= idx.settings.maxImagesPerSession) return "budget";
    idx.generatedBySession[k] = used + 1;
    save(campaignId, idx);
    void generate(campaignId, base, sessionId);
    return "pending";
  }

  const svc = {
    imageGenAvailable: () => Boolean(resolveImageGen()),
    model: () => resolveImageGen()?.model ?? null,

    getState(campaignId: string, sessionId?: string | null) {
      const idx = load(campaignId);
      const used = idx.generatedBySession[budgetKey(sessionId)] ?? 0;
      const generating = [...inflight.keys()].some((k) => k.startsWith(`${campaignId}|`));
      const ig = resolveImageGen();
      return {
        current: idx.current,
        recent: [...idx.entries].reverse().filter((e, i, a) => a.findIndex((x) => x.key === e.key && x.source === e.source) === i).slice(0, 12),
        settings: idx.settings,
        imageGen: Boolean(ig),
        model: ig?.model ?? null,
        budget: { used, max: idx.settings.maxImagesPerSession },
        generating,
        presets: SCENE_PRESETS.map((p) => ({ slug: p.slug, label: p.label, moods: p.moods, url: scenePresetPath(p.slug) })),
      };
    },

    findArtByKey(campaignId: string, key: string | null | undefined): SceneArt | null {
      if (!key) return null;
      const idx = load(campaignId);
      return [...idx.entries].reverse().find((e) => e.key === key && (e.source === "generated" || e.source === "upload")) ?? null;
    },
    findArtByBriefHash(campaignId: string, hash: string | null | undefined): SceneArt | null {
      if (!hash) return null;
      const idx = load(campaignId);
      return [...idx.entries].reverse().find((e) => e.briefHash === hash && (e.source === "generated" || e.source === "upload")) ?? null;
    },

    /** Look-ahead / off-script: generate (or reuse) art for a visual brief without changing the current scene. */
    async generateFromBrief(input: { campaignId: string; title: string; brief: string; key: string; briefHash: string }): Promise<SceneArt | null> {
      const existing = svc.findArtByBriefHash(input.campaignId, input.briefHash) ?? svc.findArtByKey(input.campaignId, input.key);
      if (existing) return existing;
      if (!resolveImageGen()) return null;
      const base = entry(input.campaignId, {
        sessionId: null,
        key: input.key,
        title: clean(input.title, 80) || "Scene",
        description: clean(input.brief),
        mood: null,
        source: "preset",
        url: scenePresetPath(pickScenePreset(`${input.title} ${input.brief}`, null).slug),
        briefHash: input.briefHash,
      });
      // Don't bump session budget here — look-ahead uses the host monthly counter via onGenerated.
      return generate(input.campaignId, base, null);
    },

    setScene(input: SetSceneInput): SetSceneResult {
      const { campaignId } = input;
      const title = clean(input.title, 80) || clean(input.location, 80) || "Scene";
      const description = clean(input.description);
      const mood = clean(input.mood, 32).toLowerCase() || null;
      const key = input.key || sceneKey(input.location || input.title, description);
      const idx = load(campaignId);

      if (input.preferUrl && !input.regenerate) {
        const scene = entry(campaignId, {
          sessionId: input.sessionId ?? null,
          key,
          title,
          description,
          mood,
          source: "generated",
          url: input.preferUrl,
          briefHash: input.briefHash ?? null,
        });
        idx.current = scene;
        idx.entries.push(scene);
        save(campaignId, idx);
        announce(campaignId, scene);
        return { scene, reused: true, pending: false, reason: "reused" };
      }

      if (input.presetSlug) {
        const p = SCENE_PRESETS.find((x) => x.slug === input.presetSlug);
        if (!p) throw new Error("Unknown scene preset");
        const scene = entry(campaignId, { sessionId: input.sessionId ?? null, key, title: title === "Scene" ? p.label : title, description, mood, source: "preset", url: scenePresetPath(p.slug) });
        idx.current = scene;
        save(campaignId, idx);
        announce(campaignId, scene);
        return { scene, reused: false, pending: false, reason: "preset" };
      }

      // Returning to a known place: reuse its art (custom upload first, then latest generated).
      if (!input.regenerate) {
        // Same place under a slightly different name ("The Rusty Flagon" vs "Rusty Flagon Tavern").
        const titleKey = sceneKey(title, description);
        const near = (k: string) => k === key || k === titleKey || k.startsWith(`${key}-`) || key.startsWith(`${k}-`);
        const exact = idx.entries.filter((e) => e.key === key);
        const forKey = exact.length ? exact : idx.entries.filter((e) => near(e.key) || sceneKey(e.title, e.description) === titleKey);
        const known = [...forKey].reverse().find((e) => e.source === "upload") ?? [...forKey].reverse().find((e) => e.source === "generated");
        if (known) {
          const scene = { ...known, title, description: description || known.description, mood: mood ?? known.mood };
          idx.current = scene;
          save(campaignId, idx);
          announce(campaignId, scene);
          return { scene, reused: true, pending: false, reason: "reused" };
        }
      }

      const preset = pickScenePreset(`${title} ${input.location ?? ""} ${description}`, mood);
      const scene = entry(campaignId, { sessionId: input.sessionId ?? null, key, title, description, mood, source: "preset", url: scenePresetPath(preset.slug), briefHash: input.briefHash ?? null });
      // Regenerating keeps the current picture up while the new one paints.
      idx.current = input.regenerate && idx.current?.key === key ? { ...idx.current, title, description: description || idx.current.description } : scene;
      save(campaignId, idx);
      const r = startGeneration(campaignId, idx, scene, input.sessionId, Boolean(input.regenerate));
      const isPending = r === "pending";
      announce(campaignId, idx.current, isPending);
      return { scene: idx.current!, reused: false, pending: isPending, reason: isPending ? undefined : (r as SetSceneResult["reason"]) };
    },

    regenerate(campaignId: string, sessionId?: string | null): SetSceneResult {
      const idx = load(campaignId);
      const cur = idx.current;
      if (!cur) throw new Error("No scene is set yet");
      return svc.setScene({ campaignId, sessionId, title: cur.title, description: cur.description, mood: cur.mood, location: null, regenerate: true, key: cur.key });
    },

    async upload(campaignId: string, input: { data: Buffer; mime: string; title?: string | null; sessionId?: string | null }): Promise<SceneArt> {
      if (!/^image\/(png|jpe?g|webp|gif)$/.test(input.mime)) throw new Error("Unsupported image type");
      if (input.data.length > 8 * 1024 * 1024) throw new Error("Image too large (max 8 MB)");
      const idx = load(campaignId);
      const { data, ext } = input.mime === "image/gif" ? { data: input.data, ext: "gif" } : await toWebp(input.data);
      const id = randomUUID();
      const file = `${id}.${ext}`;
      fs.mkdirSync(dir(campaignId), { recursive: true });
      fs.writeFileSync(path.join(dir(campaignId), file), data);
      const title = clean(input.title, 80) || idx.current?.title || "Scene";
      const scene = entry(campaignId, {
        sessionId: input.sessionId ?? null,
        key: idx.current?.key ?? sceneKey(title),
        title,
        description: idx.current?.description ?? "",
        mood: idx.current?.mood ?? null,
        source: "upload",
        url: `/api/scenes/${campaignId}/${file}`,
      });
      idx.entries.push(scene);
      idx.current = scene;
      save(campaignId, idx);
      announce(campaignId, scene);
      return scene;
    },

    clear(campaignId: string) {
      const idx = load(campaignId);
      idx.current = null;
      save(campaignId, idx);
      announce(campaignId, null);
    },

    updateSettings(campaignId: string, patch: Partial<SceneSettings>): SceneSettings {
      const idx = load(campaignId);
      if (typeof patch.autoGenerate === "boolean") idx.settings.autoGenerate = patch.autoGenerate;
      if (patch.maxImagesPerSession !== undefined) {
        const n = Math.floor(Number(patch.maxImagesPerSession));
        if (!Number.isFinite(n) || n < 0 || n > 50) throw new Error("maxImagesPerSession must be 0–50");
        idx.settings.maxImagesPerSession = n;
      }
      save(campaignId, idx);
      return idx.settings;
    },

    readFile(campaignId: string, file: string): { path: string; mime: string } | null {
      if (!SAFE_ID.test(campaignId) || !/^[A-Za-z0-9-]{8,64}\.(webp|png|jpg|gif)$/.test(file)) return null;
      const full = path.join(dir(campaignId), file);
      return fs.existsSync(full) ? { path: full, mime: sceneMime(file) } : null;
    },

    /** Await background generations (tests / graceful shutdown). */
    async flush() {
      while (pending.size) await Promise.allSettled([...pending]);
    },
  };
  return svc;
}

export type SceneService = ReturnType<typeof createSceneService>;
