/**
 * AI DM tools for the shared art library + look-ahead planner.
 * search_art / select_art bind labeled library entries (e.g. "Lord Varrow" → portrait).
 * update_lookahead_plan / request_scene_art queue upcoming locations & NPC portraits.
 */
import type { ToolContext, ToolResult } from "./tools.js";
import type { ArtLibrary } from "../services/art-library.js";
import type { LookaheadService } from "../services/lookahead.js";
import type { ArtLibraryKind } from "@tableforge/shared";

export type ArtToolContext = ToolContext & {
  artLibrary?: ArtLibrary;
  lookahead?: LookaheadService;
};

const SEARCH_ART = {
  type: "function",
  function: {
    name: "search_art",
    description:
      "Search the shared art library by name, alias, or tags. Use BEFORE inventing a new scene/portrait — reuse labeled art when it matches (e.g. \"Lord Varrow\", \"Varrow Manor\", \"goblin\"). Returns labeled matches with ids; then call select_art or set_scene with the matching title.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Name or alias to find, e.g. 'Lord Varrow' or 'Varrow Manor'" },
        kind: { type: "string", enum: ["location", "npc", "monster", "item", "map", "token", "handout", "other"] },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["query"],
    },
  },
} as const;

const SELECT_ART = {
  type: "function",
  function: {
    name: "select_art",
    description:
      "Pin a library art entry to the current scene backdrop (locations) or confirm an NPC/monster portrait by library id or exact name. Prefer after search_art. Never invent URLs.",
    parameters: {
      type: "object",
      properties: {
        libraryId: { type: "string", description: "Art library entry id from search_art" },
        name: { type: "string", description: "Canonical name if id unknown (must match library)" },
        target: { type: "string", enum: ["scene", "npc", "token"], description: "Where to apply; default scene for locations, npc for portraits" },
      },
      required: [],
    },
  },
} as const;

const UPDATE_LOOKAHEAD = {
  type: "function",
  function: {
    name: "update_lookahead_plan",
    description:
      "Update the DM look-ahead plan with 3–5 likely upcoming places AND/OR notable NPC portraits to pre-generate (pubs, shops, monster lairs, dungeons, landmarks, city sites, villain manors, quest-givers, recurring allies). Rich labels required: title, brief, aliases, whenToUse, tags, kind. Players never see planned entries.",
    parameters: {
      type: "object",
      properties: {
        places: {
          type: "array",
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["location", "npc"] },
              title: { type: "string" },
              brief: { type: "string" },
              aliases: { type: "array", items: { type: "string" } },
              tags: { type: "array", items: { type: "string" } },
              whenToUse: { type: "string" },
              priority: { type: "number" },
              linkId: { type: "string" },
            },
            required: ["title", "brief"],
          },
        },
        replace: { type: "boolean", description: "Discard previous planned entries first" },
      },
      required: ["places"],
    },
  },
} as const;

const REQUEST_SCENE_ART = {
  type: "function",
  function: {
    name: "request_scene_art",
    description:
      "Boost and enqueue art for an off-script place or NPC the party is about to meet (high priority). Same rich labels as update_lookahead_plan.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["location", "npc"] },
        title: { type: "string" },
        brief: { type: "string" },
        aliases: { type: "array", items: { type: "string" } },
        tags: { type: "array", items: { type: "string" } },
        whenToUse: { type: "string" },
        linkId: { type: "string" },
      },
      required: ["title", "brief"],
    },
  },
} as const;

export const ART_TOOLS = [SEARCH_ART, SELECT_ART, UPDATE_LOOKAHEAD, REQUEST_SCENE_ART] as const;
export const ART_TOOL_NAMES = ["search_art", "select_art", "update_lookahead_plan", "request_scene_art"] as const;

export async function executeArtTool(name: string, args: unknown, ctx: ArtToolContext): Promise<ToolResult | null> {
  if (!(ART_TOOL_NAMES as readonly string[]).includes(name)) return null;
  const a = (args ?? {}) as any;

  if (name === "search_art") {
    if (!ctx.artLibrary) return { ok: false, error: "art library unavailable" };
    const query = String(a.query ?? "").trim();
    if (!query) return { ok: false, error: "query required" };
    const kind = KINDS.has(a.kind) ? (a.kind as ArtLibraryKind) : undefined;
    const hits = ctx.artLibrary.searchAll({
      kind,
      name: query,
      tags: Array.isArray(a.tags) ? a.tags : undefined,
      campaignId: ctx.campaignId,
      limit: 8,
    });
    return {
      ok: true,
      data: {
        matches: hits.map((h) => ({
          id: h.entry.id,
          kind: h.entry.kind,
          name: h.entry.name,
          aliases: h.entry.aliases,
          tags: h.entry.tags,
          whenToUse: h.entry.whenToUse,
          score: h.score,
          url: h.entry.url,
        })),
      },
    };
  }

  if (name === "select_art") {
    if (!ctx.artLibrary) return { ok: false, error: "art library unavailable" };
    let entry = a.libraryId ? ctx.artLibrary.get(String(a.libraryId)) : null;
    if (!entry && a.name) {
      entry = ctx.artLibrary.search({
        name: String(a.name),
        campaignId: ctx.campaignId,
        minScore: 45,
      })?.entry ?? null;
    }
    if (!entry) return { ok: false, error: "no matching library entry" };

    const target =
      a.target === "npc" || a.target === "token"
        ? a.target
        : entry.kind === "npc" || entry.kind === "monster"
          ? "npc"
          : "scene";

    if (target === "scene" && ctx.scenes) {
      const ready = ctx.lookahead?.readyArtFor(ctx.campaignId, entry.name, entry.brief);
      const out = ctx.scenes.setScene({
        campaignId: ctx.campaignId,
        sessionId: ctx.sessionId,
        title: entry.name,
        description: entry.brief || entry.whenToUse,
        preferUrl: entry.url,
        briefHash: entry.briefHash,
        key: entry.id,
      });
      ctx.lookahead?.markShown(ctx.campaignId, { title: entry.name, libraryId: entry.id, briefHash: entry.briefHash });
      return {
        ok: true,
        data: {
          target: "scene",
          name: entry.name,
          kind: entry.kind,
          libraryId: entry.id,
          art: out.reused || ready ? "library" : out.pending ? "painting" : "backdrop",
          url: entry.url,
        },
      };
    }

    // npc / token: return the labeled binding for the caller (codex/battlemap attach separately)
    ctx.lookahead?.markShown(ctx.campaignId, { title: entry.name, libraryId: entry.id });
    return {
      ok: true,
      data: {
        target,
        name: entry.name,
        kind: entry.kind,
        libraryId: entry.id,
        url: entry.url,
        whenToUse: entry.whenToUse,
        links: entry.links,
      },
    };
  }

  if (name === "update_lookahead_plan") {
    if (!ctx.lookahead) return { ok: false, error: "lookahead unavailable" };
    const places = Array.isArray(a.places) ? a.places : [];
    if (!places.length) return { ok: false, error: "places required" };
    const plan = ctx.lookahead.update(
      ctx.campaignId,
      places.map((p: any) => ({
        kind: p.kind === "npc" ? "npc" : "location",
        title: p.title,
        brief: p.brief,
        aliases: p.aliases,
        tags: p.tags,
        whenToUse: p.whenToUse,
        priority: p.priority,
        linkId: p.linkId ?? null,
      })),
      { replace: Boolean(a.replace) },
    );
    return { ok: true, data: { count: plan.places.length, titles: plan.places.map((p) => `${p.kind}:${p.title}`) } };
  }

  if (name === "request_scene_art") {
    if (!ctx.lookahead) return { ok: false, error: "lookahead unavailable" };
    const title = String(a.title ?? "").trim();
    const brief = String(a.brief ?? "").trim();
    if (!title || !brief) return { ok: false, error: "title and brief required" };
    const place = ctx.lookahead.requestArt(ctx.campaignId, {
      kind: a.kind === "npc" ? "npc" : "location",
      title,
      brief,
      aliases: a.aliases,
      tags: a.tags,
      whenToUse: a.whenToUse,
      linkId: a.linkId ?? null,
    });
    return { ok: true, data: { id: place?.id, title: place?.title, status: place?.status, kind: place?.kind } };
  }

  return null;
}

const KINDS = new Set(["location", "npc", "monster", "item", "map", "token", "handout", "other"]);
