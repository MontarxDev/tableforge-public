/**
 * Simultaneous planning combat: all PCs (and the monster planner) submit intents in parallel,
 * then the server resolves by initiative in a fast montage (max 10 player characters).
 */
export const SIM_MAX_PCS = 10;
export const SIM_DEFAULT_TIMER_SEC = 25;

export type CombatMode = "classic" | "simultaneous";

export type IntentKind =
  | "move"
  | "attack"
  | "cast"
  | "item"
  | "ready"
  | "dodge"
  | "help"
  | "hide"
  | "dash"
  | "disengage"
  | "other";

export type IntentPoint = { x: number; y: number };

export type IntentAoe = {
  shape: "sphere" | "cube" | "cone" | "line" | "cylinder" | "self";
  /** Radius / half-side / length in feet. */
  sizeFt: number;
  origin: IntentPoint;
  /** End point for lines / cone direction. */
  toward?: IntentPoint | null;
};

export type CombatIntent = {
  id: string;
  combatantId: string;
  /** Display name (player or creature). */
  name: string;
  isPc: boolean;
  kind: IntentKind;
  /** Short label on the map, e.g. "Fireball", "Attack wolf". */
  label: string;
  /** Path polyline in grid cells (move) or [origin, target]. */
  path: IntentPoint[];
  targetId?: string | null;
  targetName?: string | null;
  spellSlug?: string | null;
  /** healing or searing, for a spell that offers both. */
  choice?: string | null;
  itemName?: string | null;
  aoe?: IntentAoe | null;
  /** Stealth / Hide: hidden from other players until revealed. */
  stealth: boolean;
  /** Locked in ("I'm ready"). */
  locked: boolean;
  /** Per-character accent color for intent lines (#rrggbb). */
  color: string;
  updatedAt: string;
  /** Player user id (for privacy). */
  userId?: string | null;
  /** Forced movement (a shove, a blast). It does not provoke an opportunity attack. */
  forced?: boolean;
};

export type SimPhase = "idle" | "planning" | "reactions" | "resolving" | "done";

export type SimReactionKind = "opportunity_attack" | "shield" | "counterspell" | "readied" | "divine_smite" | "touch_of_death";

/** Pending reaction during the brief reaction window. */
export type SimReaction = {
  id: string;
  kind: SimReactionKind;
  reactorId: string;
  reactorName: string;
  /** Intent / combatant that triggered it. */
  triggerIntentId: string;
  triggerName: string;
  targetId?: string | null;
  status: "pending" | "taken" | "skipped" | "dm_override";
  summary: string;
  /** Divine Smite: the slot to spend, whether the hit was a critical, and the undead/fiend die. */
  slotLevel?: number;
  crit?: boolean;
  extraDie?: boolean;
};

export type ResolveBeat = {
  order: number;
  combatantId: string;
  name: string;
  initiative: number;
  intentId: string;
  kind: IntentKind;
  label: string;
  /** Dice / outcome summary for montage playback. */
  summary: string;
  /** Combo ids triggered by this beat (if any). */
  comboIds?: string[];
  /** Miss / fail / skip flags for playback. */
  outcome?: "hit" | "miss" | "save" | "fail" | "skip" | "pending";
  /** DM-only detail (AC, foe HP left) — stripped for players. */
  dmSummary?: string;
  targetId?: string | null;
  targetName?: string | null;
  /** d20 total of the attack / save. */
  roll?: number | null;
  damage?: number | null;
  heal?: number | null;
  crit?: boolean;
};

export type SimPlayback = {
  speed: number; // 1 = normal, 2 = fast, 0 = paused
  beatIndex: number;
  skippable: boolean;
};

export type SimultaneousState = {
  combatId: string;
  campaignId: string;
  sessionId: string;
  phase: SimPhase;
  /** Soft timer seconds remaining (planning). */
  timerSec: number;
  timerMax: number;
  intents: CombatIntent[];
  /** Reaction window offers (Shield, OA). */
  reactions: SimReaction[];
  /** Resolve montage ordered by initiative. */
  beats: ResolveBeat[];
  playback: SimPlayback;
  /** Round this plan belongs to. */
  round: number;
  /** DM-forced ready / extended. */
  extended: boolean;
  updatedAt: string;
};

/** Stable pastel accent from combatant id. */
export function intentColor(combatantId: string): string {
  let h = 0;
  for (let i = 0; i < combatantId.length; i++) h = (h * 31 + combatantId.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  return `hsl(${hue} 70% 55%)`;
}

export type SimViewer = { userId: string; isDm: boolean; combatantIds: string[] };

/**
 * Player-facing plan: stealth intents from others become a vague blur (or hidden).
 * DM always sees all. Own stealth intents remain fully visible to the owner.
 */
export function simultaneousForViewer(state: SimultaneousState, viewer: SimViewer, opts?: { vagueStealth?: boolean }): SimultaneousState {
  if (viewer.isDm) return state;
  const vague = opts?.vagueStealth !== false;
  const mine = new Set(viewer.combatantIds);
  return {
    ...state,
    beats: (state.beats ?? []).map(({ dmSummary: _d, ...b }) => b),
    reactions: (state.reactions ?? [])
      .filter((r) => mine.has(r.reactorId) || viewer.isDm || r.status !== "pending" || !r.summary.includes("hidden"))
      .map((r) => r),
    intents: state.intents
      .map((it) => {
        if (!it.stealth) return it;
        if (mine.has(it.combatantId) || it.userId === viewer.userId) return it;
        if (!vague) return null;
        return {
          ...it,
          label: "Someone is acting…",
          kind: "other" as IntentKind,
          path: it.path.length ? [it.path[0]!] : [],
          targetId: null,
          targetName: null,
          spellSlug: null,
          itemName: null,
          aoe: null,
          name: "?",
          color: "hsl(0 0% 50%)",
        };
      })
      .filter(Boolean) as CombatIntent[],
  };
}

export function countPcs(combatants: { isPc?: boolean }[]): number {
  return combatants.filter((c) => c.isPc).length;
}

export function overPcCap(combatants: { isPc?: boolean }[]): boolean {
  return countPcs(combatants) > SIM_MAX_PCS;
}
