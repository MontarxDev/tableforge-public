/**
 * Look-ahead story planner: upcoming locations (pubs, lairs, dungeons, landmarks,
 * manors, city sites) and notable NPC portraits. DM-only until status is "shown".
 * Every place is richly labeled so the local LLM can bind the right art.
 */
export type LookaheadKind = "location" | "npc";

export type LookaheadStatus = "planned" | "generating" | "ready" | "shown" | "discarded";

export type LookaheadPlace = {
  id: string;
  /** location (default) or npc portrait to pre-generate. */
  kind: LookaheadKind;
  /** Canonical name (e.g. "Varrow Manor", "Lord Varrow"). */
  title: string;
  /** Alternate names for LLM binding. */
  aliases: string[];
  /** Short visual brief for image gen — keep stable across turns. */
  brief: string;
  tags: string[];
  /** One-line: when to use this art. */
  whenToUse: string;
  /** Higher = generate sooner. */
  priority: number;
  status: LookaheadStatus;
  /** Hash of the brief for dedupe / cache. */
  briefHash: string;
  /** Scene art key / library entry id once ready. */
  sceneKey?: string | null;
  /** Library entry id once art is ready. */
  libraryId?: string | null;
  /** Generated or curated art URL once ready — DM-only until status is shown. */
  artUrl?: string | null;
  /** Linked entity (npc journal id, monster slug, etc.). */
  linkId?: string | null;
  updatedAt: string;
  createdAt: string;
};

export type LookaheadPlan = {
  campaignId: string;
  places: LookaheadPlace[];
  updatedAt: string;
};

/** Public (player-safe) view: only places already shown at the table. Strips briefs/tags. */
export function lookaheadForPlayer(plan: LookaheadPlan): LookaheadPlan {
  return {
    ...plan,
    places: plan.places
      .filter((p) => p.status === "shown")
      .map((p) => ({
        ...p,
        brief: "",
        tags: [],
        aliases: [],
        whenToUse: "",
      })),
  };
}
