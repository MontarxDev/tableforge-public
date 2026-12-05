import type { ToolContext, ToolResult } from "./tools.js";
import { codexFor } from "../services/codex.js";
import { codexKey } from "@tableforge/shared";

/** AI DM tools for NPC records and the party journal (kept apart from the core rules tools). */

const INTRODUCE_NPC = {
  type: "function",
  function: {
    name: "introduce_npc",
    description:
      "CALL WHEN your narration names an NPC for the first time — the party greets a stranger and you give her a name, a shopkeeper or quest giver introduces themself — in that same reply (once per NPC; not for anyone already in Known NPCs). Invent a fitting name if the player asks. Example: {\"name\":\"Dunstan Reed\",\"species\":\"halfling\",\"role\":\"tollkeeper\",\"description\":\"Tiny man in a too-big coat, ledger under one arm\",\"disposition\":\"unfriendly\"}. Creates their journal card and a painted bust portrait. Mark important:true for anyone central to the story (quest givers, key informants, villains, recurring allies) so the table sees a name card. Never base an NPC on a real person or copyrighted character.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The NPC's name as the party knows it" },
        species: { type: "string", description: "e.g. human, dwarf, elf, halfling, tiefling, half-orc" },
        role: { type: "string", description: "Occupation/role, e.g. innkeeper, caravan master, temple priest" },
        description: { type: "string", description: "Public: what the party sees (appearance, bearing) in one or two sentences" },
        location: { type: "string", description: "Where they were met" },
        disposition: { type: "string", description: "Attitude toward the party: hostile, unfriendly, indifferent, friendly or allied" },
        important: { type: "boolean", description: "true for story-central NPCs (quest givers, villains, key informants, recurring allies); defaults to true when you give a secret" },
        secret: { type: "string", description: "DM-only notes the players must not see (hidden motives, true identity)" },
      },
      required: ["name"],
    },
  },
} as const;

const UPDATE_NPC = {
  type: "function",
  function: {
    name: "update_npc",
    description:
      "Update a known NPC: attitude toward the party shifted, they moved, the party learned something about them (public notes), or you decided something secret. When a placeholder NPC's real name comes out (\"Scarred Man\" is really Garrick Vane), pass the old name as name and the real one as new_name: the record is renamed and the old name kept as an alias.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        disposition: { type: "string", description: "hostile, unfriendly, indifferent, friendly or allied" },
        location: { type: "string" },
        role: { type: "string" },
        notes: { type: "string", description: "Public: what the party now knows about them" },
        secret: { type: "string", description: "DM-only" },
        new_name: { type: "string", description: "Their real/full name, now revealed (renames the record; the old name becomes an alias)" },
        aliases: { type: "array", items: { type: "string" }, description: "Other names the party knows them by" },
      },
      required: ["name"],
    },
  },
} as const;

const JOURNAL_UPDATE = {
  type: "function",
  function: {
    name: "journal_update",
    description:
      "CALL WHEN an NPC offers a job, the party accepts a task or sets a goal (\"we'll escort your caravan\"), an objective is done, a quest ends, or the party uncovers a clue, a notable item or a creature's weakness — in that same reply. kind is REQUIRED: quest, clue, item, creature or place. objectives is a JSON array of strings. Example: {\"kind\":\"quest\",\"title\":\"Safe Passage\",\"summary\":\"Escort the spice caravan to Harrowgate\",\"giver\":\"Mistress Aldine\",\"objectives\":[\"Reach the river crossing\"]}. Places and combat foes are recorded automatically. Put anything players must not know in secret.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["quest", "clue", "item", "creature", "place"] },
        title: { type: "string", description: "Quest name, clue headline, item name, creature name or place name" },
        summary: { type: "string", description: "Public one-line description" },
        status: { type: "string", enum: ["active", "completed", "failed"], description: "Quests only" },
        objectives: { type: "array", items: { type: "string" }, description: "Quests: objectives to add" },
        complete_objectives: { type: "array", items: { type: "string" }, description: "Quests: objectives now done" },
        giver: { type: "string", description: "Quests: who gave it" },
        learned: { type: "string", description: "Creatures/others: a fact the party just learned" },
        holder: { type: "string", description: "Items: who carries it" },
        secret: { type: "string", description: "DM-only notes" },
        hidden: { type: "boolean", description: "Hide the whole entry from players for now" },
      },
      required: ["kind", "title"],
    },
  },
} as const;

const MERGE_NPC = {
  type: "function",
  function: {
    name: "merge_npc",
    description:
      "Two journal NPCs turn out to be the same person (e.g. 'Scarred Man' and 'Garrick Vane' were introduced separately). Merges `name` into `into`: names become aliases, notes and secrets combine.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The duplicate/placeholder record to fold in" },
        into: { type: "string", description: "The record to keep (usually the real name)" },
      },
      required: ["name", "into"],
    },
  },
} as const;

export const CODEX_TOOLS = [INTRODUCE_NPC, UPDATE_NPC, MERGE_NPC, JOURNAL_UPDATE] as const;
export const CODEX_TOOL_NAMES = new Set(["introduce_npc", "update_npc", "merge_npc", "journal_update"]);

export function executeCodexTool(name: string, args: unknown, ctx: ToolContext): ToolResult {
  const codex = codexFor(ctx.db);
  if (!codex) return { ok: false, error: "the journal is not available at this table" };
  const a = (args ?? {}) as any;
  try {
    if (name === "introduce_npc" || name === "update_npc") {
      if (typeof a.name !== "string" || !a.name.trim()) return { ok: false, error: "name required" };
      const pc = name === "introduce_npc" ? playerCharacterNamed(ctx, a.name) : null;
      if (pc) return { ok: false, error: `${pc} is a player character, not an NPC: don't record them in the NPC journal` };
      const input = { ...a, newName: typeof a.new_name === "string" ? a.new_name : undefined, aliases: Array.isArray(a.aliases) ? a.aliases.filter((x: unknown) => typeof x === "string") : undefined };
      delete input.new_name;
      const out =
        name === "introduce_npc"
          ? codex.introduceNpc(ctx.campaignId, ctx.sessionId, input)
          : codex.updateNpc(ctx.campaignId, ctx.sessionId, input);
      // Prefer labeled library portrait; queue look-ahead art for notable NPCs.
      let libraryId: string | undefined;
      let libraryUrl: string | undefined;
      const artLib = (ctx as any).artLibrary;
      const lookahead = (ctx as any).lookahead;
      if (artLib && out.entry?.title) {
        const hit = artLib.search({
          kind: "npc",
          name: out.entry.title,
          npcId: out.entry.npc?.npcId,
          campaignId: ctx.campaignId,
          minScore: 45,
        });
        if (hit?.entry?.url) {
          libraryId = hit.entry.id;
          libraryUrl = hit.entry.url;
          try {
            if (out.entry.npc && (!out.entry.artUrl || out.entry.npc.portraitSource === "preset")) {
              codex.update(ctx.campaignId, out.entry.id, { artUrl: hit.entry.url });
            }
          } catch { /* best-effort */ }
        }
      }
      const important = a.important === true || Boolean(a.secret) || ["villain", "quest", "ally"].some((t) => String(a.role ?? "").toLowerCase().includes(t));
      if (name === "introduce_npc" && important && lookahead && !libraryUrl) {
        const brief = String(a.description ?? `${a.species ?? "person"}, ${a.role ?? "figure"}`).slice(0, 400);
        lookahead.requestArt(ctx.campaignId, {
          kind: "npc",
          title: out.entry.title,
          brief,
          aliases: Array.isArray(a.aliases) ? a.aliases : [],
          tags: [a.role, a.species, important ? "notable" : ""].filter(Boolean),
          whenToUse: `When ${out.entry.title} appears or is addressed`,
          linkId: out.entry.npc?.npcId ?? null,
        });
      }
      if (libraryId) lookahead?.markShown(ctx.campaignId, { title: out.entry.title, libraryId });
      return {
        ok: true,
        data: {
          npc: out.entry.title,
          npcId: out.entry.npc?.npcId,
          created: out.created,
          portrait: libraryUrl ? "library" : out.portrait,
          libraryId,
        },
      };
    }
    if (name === "merge_npc") {
      const from = typeof a.name === "string" ? codex.findNpc(ctx.campaignId, a.name) : null;
      const into = typeof a.into === "string" ? codex.findNpc(ctx.campaignId, a.into) : null;
      if (!from) return { ok: false, error: `No NPC named ${a.name} in the journal` };
      if (!into) {
        // The real name isn't recorded yet: rename instead.
        const out = codex.updateNpc(ctx.campaignId, ctx.sessionId, { name: from.title, newName: String(a.into) });
        return { ok: true, data: { npc: out.entry.title, aliases: out.entry.npc?.aliases ?? [], renamed: true } };
      }
      const merged = codex.mergeNpc(ctx.campaignId, from.id, into.id, ctx.sessionId);
      if (!merged) return { ok: false, error: "merge failed" };
      return { ok: true, data: { npc: merged.title, aliases: merged.npc?.aliases ?? [], merged: true } };
    }
    if (name === "journal_update") {
      if (typeof a.title !== "string" || !a.title.trim()) return { ok: false, error: "title required" };
      const out = codex.journalUpdate(ctx.campaignId, ctx.sessionId, {
        kind: a.kind,
        title: a.title,
        summary: a.summary,
        status: a.status,
        objectives: Array.isArray(a.objectives) ? a.objectives : undefined,
        completeObjectives: Array.isArray(a.complete_objectives) ? a.complete_objectives : undefined,
        giver: a.giver,
        learned: a.learned,
        holder: a.holder,
        secret: a.secret,
        hidden: typeof a.hidden === "boolean" ? a.hidden : undefined,
      });
      return { ok: true, data: { entry: out.entry.title, kind: out.entry.kind, created: out.created, status: out.entry.quest?.status } };
    }
  } catch (e: any) {
    return { ok: false, error: e.message ?? `${name} failed` };
  }
  return { ok: false, error: `Unknown tool: ${name}` };
}

/** A PC of this campaign whose full or first name is `name` (the DM sometimes "introduces" the party). */
function playerCharacterNamed(ctx: ToolContext, name: string): string | null {
  const key = codexKey(name);
  try {
    const rows = (ctx.db?.$client.prepare("SELECT name FROM characters WHERE campaign_id = ?").all(ctx.campaignId) ?? []) as Array<{ name: string }>;
    for (const r of rows) {
      const full = codexKey(r.name);
      const first = codexKey(String(r.name).trim().split(/\s+/)[0] ?? "");
      if (key === full || (first.length > 2 && key === first)) return r.name;
    }
  } catch {
    /* no characters table in some unit fixtures */
  }
  return null;
}
