/**
 * Look-ahead planner + background art queue (locations + NPC portraits).
 * Searches the shared art library before calling the cloud API.
 * Plan is DM-visible; players only ever see places with status "shown".
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { LookaheadKind, LookaheadPlace, LookaheadPlan, LookaheadStatus } from "@tableforge/shared";
import { lookaheadForPlayer } from "@tableforge/shared";
import type { SceneService } from "./scene-art.js";
import type { ImageSettingsStore } from "./image-settings.js";
import type { ArtLibrary } from "./art-library.js";
import { publish } from "./realtime.js";

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_PLACES = 8;

export function briefHash(brief: string): string {
  return createHash("sha256").update(String(brief ?? "").trim().toLowerCase().replace(/\s+/g, " ")).digest("hex").slice(0, 16);
}

function clean(s: string | null | undefined, max: number) {
  return String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

export type LookaheadUpdate = {
  id?: string;
  kind?: LookaheadKind;
  title: string;
  brief: string;
  aliases?: string[];
  tags?: string[];
  whenToUse?: string;
  priority?: number;
  status?: LookaheadStatus;
  linkId?: string | null;
  discard?: boolean;
};

export function createLookaheadService(opts: {
  uploadRoot: string;
  scenes: SceneService;
  imageSettings: ImageSettingsStore;
  artLibrary: ArtLibrary;
  concurrency?: number;
}) {
  const concurrency = Math.max(1, opts.concurrency ?? 1);
  let running = 0;
  const queue: Array<{ campaignId: string; placeId: string }> = [];
  const pending = new Set<Promise<unknown>>();

  function dir(campaignId: string) {
    if (!SAFE_ID.test(campaignId)) throw new Error("bad campaign id");
    return path.join(opts.uploadRoot, "lookahead", campaignId);
  }

  function migratePlace(raw: any): LookaheadPlace {
    return {
      id: String(raw.id),
      kind: raw.kind === "npc" ? "npc" : "location",
      title: clean(raw.title, 80),
      aliases: Array.isArray(raw.aliases) ? raw.aliases.map((a: string) => clean(a, 60)).filter(Boolean).slice(0, 8) : [],
      brief: clean(raw.brief, 400),
      tags: Array.isArray(raw.tags) ? raw.tags.map((t: string) => clean(t, 32)).filter(Boolean).slice(0, 8) : [],
      whenToUse: clean(raw.whenToUse || raw.brief, 160),
      priority: typeof raw.priority === "number" ? raw.priority : 50,
      status: (["planned", "generating", "ready", "shown", "discarded"].includes(raw.status) ? raw.status : "planned") as LookaheadStatus,
      briefHash: String(raw.briefHash || briefHash(raw.brief ?? "")),
      sceneKey: raw.sceneKey ?? null,
      libraryId: raw.libraryId ?? null,
      artUrl: raw.artUrl ?? null,
      linkId: raw.linkId ?? null,
      createdAt: String(raw.createdAt ?? new Date().toISOString()),
      updatedAt: String(raw.updatedAt ?? new Date().toISOString()),
    };
  }

  function load(campaignId: string): LookaheadPlan {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir(campaignId), "plan.json"), "utf8"));
      return {
        campaignId,
        places: (j.places ?? []).map(migratePlace),
        updatedAt: j.updatedAt ?? new Date().toISOString(),
      };
    } catch {
      return { campaignId, places: [], updatedAt: new Date().toISOString() };
    }
  }

  function save(plan: LookaheadPlan) {
    const d = dir(plan.campaignId);
    fs.mkdirSync(d, { recursive: true });
    plan.updatedAt = new Date().toISOString();
    const active = plan.places.filter((p) => p.status !== "discarded");
    const discarded = plan.places.filter((p) => p.status === "discarded").slice(-20);
    if (active.length > MAX_PLACES) {
      const keep = [...active].sort((a, b) => (b.priority - a.priority) || a.createdAt.localeCompare(b.createdAt)).slice(0, MAX_PLACES);
      const keepIds = new Set(keep.map((p) => p.id));
      plan.places = [
        ...keep,
        ...discarded,
        ...active.filter((p) => !keepIds.has(p.id)).map((p) => ({ ...p, status: "discarded" as const })),
      ];
    } else {
      plan.places = [...active, ...discarded];
    }
    fs.writeFileSync(path.join(d, "plan.json"), JSON.stringify(plan, null, 2));
  }

  function announce(campaignId: string, plan: LookaheadPlan) {
    publish(campaignId, { type: "lookahead", plan: planForDm(plan), image: opts.imageSettings.publicView() });
  }

  function planForDm(plan: LookaheadPlan): LookaheadPlan {
    return { ...plan, places: plan.places.filter((p) => p.status !== "discarded") };
  }

  function findByBrief(plan: LookaheadPlan, hash: string) {
    return plan.places.find((p) => p.briefHash === hash && p.status !== "discarded");
  }

  /** Reuse library or scene-art cache when possible. */
  function attachCachedArt(campaignId: string, place: LookaheadPlace): LookaheadPlace {
    if (place.status === "ready" || place.status === "shown") return place;
    if (place.libraryId) {
      const lib = opts.artLibrary.get(place.libraryId);
      if (lib?.url) return { ...place, status: "ready", artUrl: lib.url, libraryId: lib.id, sceneKey: place.sceneKey ?? lib.id };
    }
    const libHit = opts.artLibrary.search({
      kind: place.kind === "npc" ? "npc" : "location",
      name: place.title,
      tags: place.tags,
      briefHash: place.briefHash,
      linkId: place.linkId,
      campaignId,
      minScore: 50,
    });
    if (libHit?.entry.url) {
      return {
        ...place,
        status: "ready",
        artUrl: libHit.entry.url,
        libraryId: libHit.entry.id,
        sceneKey: place.sceneKey ?? libHit.entry.id,
      };
    }
    if (place.kind === "location") {
      const art = opts.scenes.findArtByBriefHash?.(campaignId, place.briefHash) ?? opts.scenes.findArtByKey?.(campaignId, place.sceneKey ?? place.id);
      if (art?.url) return { ...place, status: "ready", artUrl: art.url, sceneKey: art.key ?? place.sceneKey ?? place.id };
    }
    return place;
  }

  function enqueue(campaignId: string, placeId: string) {
    if (queue.some((q) => q.campaignId === campaignId && q.placeId === placeId)) return;
    queue.push({ campaignId, placeId });
    pump();
  }

  function pump() {
    while (running < concurrency && queue.length) {
      const job = queue.shift()!;
      running++;
      const p = runGen(job.campaignId, job.placeId).finally(() => {
        running--;
        pending.delete(p);
        pump();
      });
      pending.add(p);
    }
  }

  async function runGen(campaignId: string, placeId: string) {
    const gate = opts.imageSettings.canGenerate();
    if (!gate.ok) {
      const plan = load(campaignId);
      const place = plan.places.find((p) => p.id === placeId);
      if (place && place.status === "generating") {
        place.status = "planned";
        place.updatedAt = new Date().toISOString();
        save(plan);
        announce(campaignId, plan);
      }
      return;
    }
    const plan = load(campaignId);
    let place = plan.places.find((p) => p.id === placeId);
    if (!place || place.status === "discarded" || place.status === "shown") return;
    place = attachCachedArt(campaignId, place);
    if (place.status === "ready") {
      const i = plan.places.findIndex((p) => p.id === placeId);
      plan.places[i] = place;
      save(plan);
      announce(campaignId, plan);
      return;
    }
    place.status = "generating";
    place.updatedAt = new Date().toISOString();
    const i0 = plan.places.findIndex((p) => p.id === placeId);
    plan.places[i0] = place;
    save(plan);
    announce(campaignId, plan);

    try {
      const kind = place.kind === "npc" ? "npc" as const : "location" as const;
      const entry = await opts.artLibrary.addGenerated({
        kind,
        name: place.title,
        aliases: place.aliases,
        tags: place.tags,
        brief: place.brief,
        whenToUse: place.whenToUse || `Use when the party meets ${place.title} or arrives at this place.`,
        links: {
          campaignId,
          npcId: kind === "npc" ? place.linkId : null,
          locationId: kind === "location" ? place.id : null,
        },
        linkId: place.linkId,
      });
      const plan2 = load(campaignId);
      const i = plan2.places.findIndex((p) => p.id === placeId);
      if (i < 0) return;
      if (entry?.url) {
        opts.imageSettings.recordGeneration();
        // Also stash location art into scene cache for set_scene preferUrl.
        if (kind === "location") {
          try {
            await opts.scenes.generateFromBrief({
              campaignId,
              title: place.title,
              brief: place.brief,
              key: place.sceneKey || `look-${place.briefHash}`,
              briefHash: place.briefHash,
            });
          } catch { /* library entry is enough */ }
        }
        plan2.places[i] = {
          ...plan2.places[i],
          status: "ready",
          artUrl: entry.url,
          libraryId: entry.id,
          sceneKey: place.sceneKey || entry.id,
          updatedAt: new Date().toISOString(),
        };
      } else {
        plan2.places[i] = { ...plan2.places[i], status: "planned", updatedAt: new Date().toISOString() };
      }
      save(plan2);
      announce(campaignId, plan2);
    } catch (e: any) {
      console.warn(`[lookahead] gen failed: ${String(e?.message ?? e).slice(0, 200)}`);
      const plan2 = load(campaignId);
      const i = plan2.places.findIndex((p) => p.id === placeId);
      if (i >= 0) {
        plan2.places[i] = { ...plan2.places[i], status: "planned", updatedAt: new Date().toISOString() };
        save(plan2);
        announce(campaignId, plan2);
      }
    }
  }

  function scheduleReady(campaignId: string) {
    const gate = opts.imageSettings.canGenerate();
    if (!gate.ok) return;
    const plan = load(campaignId);
    const candidates = plan.places
      .filter((p) => p.status === "planned")
      .sort((a, b) => b.priority - a.priority);
    for (const p of candidates) enqueue(campaignId, p.id);
  }

  const svc = {
    get(campaignId: string, isDm: boolean) {
      const plan = load(campaignId);
      const places = plan.places.map((p) => attachCachedArt(campaignId, p));
      const next = { ...plan, places };
      if (places.some((p, i) => p !== plan.places[i])) save(next);
      const gate = opts.imageSettings.canGenerate();
      return {
        plan: isDm ? planForDm(next) : lookaheadForPlayer(next),
        image: isDm
          ? opts.imageSettings.publicView()
          : { enabled: opts.imageSettings.publicView().ready, ready: opts.imageSettings.publicView().ready },
        queue: isDm ? { depth: queue.filter((q) => q.campaignId === campaignId).length + (running ? 1 : 0), running } : undefined,
        emptyReason: isDm && !gate.ok
          ? (gate as any).reason === "no_key"
            ? "add_key"
            : (gate as any).reason
          : null,
      };
    },

    update(campaignId: string, updates: LookaheadUpdate[], opts2?: { replace?: boolean }) {
      const plan = load(campaignId);
      const now = new Date().toISOString();
      if (opts2?.replace) {
        for (const p of plan.places) if (p.status === "planned" || p.status === "generating") p.status = "discarded";
      }
      for (const u of updates) {
        const title = clean(u.title, 80);
        const brief = clean(u.brief, 400);
        if (!title || !brief) continue;
        const hash = briefHash(brief);
        const kind: LookaheadKind = u.kind === "npc" ? "npc" : "location";
        const existing = (u.id && plan.places.find((p) => p.id === u.id)) || findByBrief(plan, hash);
        if (u.discard && existing) {
          existing.status = "discarded";
          existing.updatedAt = now;
          continue;
        }
        if (existing) {
          existing.title = title;
          existing.kind = kind;
          if (brief !== existing.brief) {
            existing.brief = brief;
            existing.briefHash = hash;
            if (existing.status !== "ready" && existing.status !== "shown") {
              existing.status = u.status ?? "planned";
              existing.artUrl = null;
              existing.libraryId = null;
            }
          }
          if (u.aliases) existing.aliases = u.aliases.map((a) => clean(a, 60)).filter(Boolean).slice(0, 8);
          if (u.tags) existing.tags = u.tags.map((t) => clean(t, 32)).filter(Boolean).slice(0, 8);
          if (u.whenToUse) existing.whenToUse = clean(u.whenToUse, 160);
          if (typeof u.priority === "number") existing.priority = Math.max(0, Math.min(100, Math.floor(u.priority)));
          if (u.linkId !== undefined) existing.linkId = u.linkId;
          if (u.status && u.status !== "generating") existing.status = u.status;
          existing.updatedAt = now;
        } else {
          const place: LookaheadPlace = {
            id: u.id && SAFE_ID.test(u.id) ? u.id : randomUUID(),
            kind,
            title,
            aliases: (u.aliases ?? []).map((a) => clean(a, 60)).filter(Boolean).slice(0, 8),
            brief,
            tags: (u.tags ?? []).map((t) => clean(t, 32)).filter(Boolean).slice(0, 8),
            whenToUse: clean(u.whenToUse || `Use when the party encounters ${title}.`, 160),
            priority: typeof u.priority === "number" ? Math.max(0, Math.min(100, Math.floor(u.priority))) : 50,
            status: u.status === "shown" ? "shown" : "planned",
            briefHash: hash,
            sceneKey: `look-${hash}`,
            libraryId: null,
            artUrl: null,
            linkId: u.linkId ?? null,
            createdAt: now,
            updatedAt: now,
          };
          plan.places.push(attachCachedArt(campaignId, place));
        }
      }
      save(plan);
      announce(campaignId, plan);
      scheduleReady(campaignId);
      return planForDm(plan);
    },

    markShown(campaignId: string, match: { title?: string; key?: string; briefHash?: string; libraryId?: string }) {
      const plan = load(campaignId);
      const t = clean(match.title ?? "", 80).toLowerCase();
      const place = plan.places.find(
        (p) =>
          p.status !== "discarded" &&
          ((match.libraryId && p.libraryId === match.libraryId) ||
            (match.key && (p.sceneKey === match.key || p.id === match.key)) ||
            (match.briefHash && p.briefHash === match.briefHash) ||
            (t && (p.title.toLowerCase() === t || p.aliases.some((a) => a.toLowerCase() === t)))),
      );
      if (!place) return null;
      place.status = "shown";
      place.updatedAt = new Date().toISOString();
      save(plan);
      announce(campaignId, plan);
      return place;
    },

    requestArt(campaignId: string, input: {
      title: string;
      brief: string;
      kind?: LookaheadKind;
      aliases?: string[];
      tags?: string[];
      whenToUse?: string;
      linkId?: string | null;
    }) {
      const plan = svc.update(campaignId, [{ ...input, priority: 90, kind: input.kind ?? "location" }]);
      const hash = briefHash(input.brief);
      const place = plan.places.find((p) => p.briefHash === hash);
      if (place) enqueue(campaignId, place.id);
      return place ?? null;
    },

    readyArtFor(campaignId: string, title: string, description?: string): {
      url: string;
      key: string;
      title: string;
      brief: string;
      libraryId?: string | null;
      kind: LookaheadKind;
    } | null {
      const plan = load(campaignId);
      const t = clean(title, 80).toLowerCase();
      const hash = description ? briefHash(description) : "";
      const place =
        plan.places.find(
          (p) =>
            (p.status === "ready" || p.status === "shown") &&
            p.artUrl &&
            (p.briefHash === hash ||
              p.title.toLowerCase() === t ||
              p.aliases.some((a) => a.toLowerCase() === t)),
        ) ?? null;
      if (!place?.artUrl) return null;
      return {
        url: place.artUrl,
        key: place.sceneKey || place.id,
        title: place.title,
        brief: place.brief,
        libraryId: place.libraryId,
        kind: place.kind,
      };
    },

    /** Library ids that are safe to inject into DM context (shown + ready that were already used). */
    revealedLibraryIds(campaignId: string): string[] {
      const plan = load(campaignId);
      return plan.places
        .filter((p) => p.status === "shown" && p.libraryId)
        .map((p) => p.libraryId!);
    },

    async flush() {
      while (pending.size || queue.length) {
        await Promise.allSettled([...pending]);
        if (!pending.size && queue.length) pump();
        await new Promise((r) => setTimeout(r, 10));
      }
    },
  };
  return svc;
}

export type LookaheadService = ReturnType<typeof createLookaheadService>;
