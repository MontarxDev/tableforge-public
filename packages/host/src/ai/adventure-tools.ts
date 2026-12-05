import type { ToolContext, ToolResult } from "./tools.js";
import { sceneChangeHold } from "../services/scene-travel.js";
import { AdventureError, adventureSecrets, enterScene, getAdventureState, giveAdventureHandout, revealAdventureSecrets } from "../services/adventures.js";

/** AI DM tools for campaigns started from a starter adventure (only offered when one is attached). */

const ADVENTURE_SCENE = {
  type: "function",
  function: {
    name: "adventure_scene",
    description:
      "Starter adventure: move the story to one of the adventure's scenes (ids are listed in the STARTER ADVENTURE block). Builds the scene's pre-made battle map, places its foes and NPCs, sets the backdrop and music, and gives its handouts. Returns the read-aloud text: narrate it, adapted to what the players just did. Call once when the party arrives, not every turn.",
    parameters: {
      type: "object",
      properties: { scene_id: { type: "string", description: "Scene id, e.g. 'crypt'" } },
      required: ["scene_id"],
    },
  },
} as const;

const ADVENTURE_HANDOUT = {
  type: "function",
  function: {
    name: "adventure_handout",
    description: "Starter adventure: give the players one of the adventure's handouts when they find it (a note, letter, playbill…). Ids are listed under 'Handouts not yet given'.",
    parameters: {
      type: "object",
      properties: { handout_id: { type: "string" } },
      required: ["handout_id"],
    },
  },
} as const;

const ADVENTURE_REVEAL = {
  type: "function",
  function: {
    name: "adventure_reveal",
    description:
      "Starter adventure: mark a locked secret as earned so it may appear in narration (engine gate). Call when the party learns a clue in play — a captive talks, a note is read, an NPC confesses. Ids are listed under LOCKED. Never narrate a locked secret before calling this.",
    parameters: {
      type: "object",
      properties: {
        secret_ids: { type: "array", items: { type: "string" }, description: "One or more secret ids, e.g. 'truth', 'npc:grizznak'" },
        reason: { type: "string", description: "How the party earned it (short)" },
      },
      required: ["secret_ids"],
    },
  },
} as const;

export const ADVENTURE_TOOLS = [ADVENTURE_SCENE, ADVENTURE_HANDOUT, ADVENTURE_REVEAL] as const;
export const ADVENTURE_TOOL_NAMES = new Set<string>(ADVENTURE_TOOLS.map((t) => t.function.name));

export function campaignHasAdventure(db: ToolContext["db"], campaignId: string): boolean {
  try {
    const st = db ? getAdventureState(db, campaignId) : null;
    return Boolean(st && !st.adventure.scripted);
  } catch {
    return false;
  }
}

export async function executeAdventureTool(name: string, args: any, ctx: ToolContext): Promise<ToolResult> {
  if (!ctx.db || !ctx.registry) return { ok: false, error: "Adventures unavailable" };
  const deps = { db: ctx.db, registry: ctx.registry, scenes: ctx.scenes ?? null, userId: ctx.userId, sessionId: ctx.sessionId };
  try {
    if (name === "adventure_scene") {
      // Phase 2.2: a roll still waiting holds the scene where it was asked.
      const hold = sceneChangeHold(ctx.db, ctx.campaignId);
      if (hold) {
        return {
          ok: false,
          error: `${hold.message} Do not move the scene yet: narrate the party still here, waiting on that attempt.`,
          held: true,
        } as ToolResult;
      }
      const out = enterScene(deps, ctx.campaignId, String(args?.scene_id ?? ""));
      return {
        ok: true,
        data: {
          scene: out.scene.title,
          read_aloud: out.scene.readAloud,
          map: out.map?.name ?? null,
          placed: out.placed,
          handouts_given: out.handouts,
          note: "Narrate the read-aloud now (adapt lightly). Foes are on the map but hidden by fog until seen; call start_encounter when a fight begins.",
        },
      };
    }
    if (name === "adventure_handout") {
      const out = giveAdventureHandout(deps, ctx.campaignId, String(args?.handout_id ?? ""));
      return { ok: true, data: { given: out.title, already: out.already } };
    }
    if (name === "adventure_reveal") {
      const ids = Array.isArray(args?.secret_ids) ? args.secret_ids.map(String) : [];
      if (!ids.length) {
        const st = getAdventureState(ctx.db, ctx.campaignId);
        const locked = st ? adventureSecrets(st.adventure).filter((s) => !st.knownSecrets.includes(s.id)).map((s) => s.id) : [];
        return { ok: false, error: `secret_ids required. Locked: ${locked.join(", ") || "none"}` };
      }
      const out = revealAdventureSecrets(ctx.db, ctx.campaignId, ids);
      return {
        ok: true,
        data: {
          newly: out.newly,
          knownSecrets: out.knownSecrets,
          reason: typeof args?.reason === "string" ? args.reason.slice(0, 120) : undefined,
          note: "Those secrets may now appear in narration. Still do not invent anything beyond what was revealed.",
        },
      };
    }
    return { ok: false, error: `Unknown tool: ${name}` };
  } catch (e: any) {
    return { ok: false, error: e instanceof AdventureError ? e.message : (e?.message ?? "adventure tool failed") };
  }
}
