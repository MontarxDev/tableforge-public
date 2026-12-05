/**
 * What players may see. The DM's screens get full state; every player-facing payload
 * (HTTP snapshots, SSE fan-out, the event log) goes through these.
 */
import { hpStatus, type HpStatus } from "./battlemap";

export type PublicCombatant = {
  id: string;
  name: string;
  initiative: number;
  conditions: string[];
  isPc: boolean;
  /** Exact HP only for player characters (party HP is table knowledge); foes show a status. */
  hp?: number;
  maxHp?: number;
  hpState: HpStatus;
  monsterSlug?: string | null;
  creatureType?: string | null;
  artUrl?: string | null;
  displayArtUrl?: string | null;
  isBoss?: boolean;
  used?: { action: number; bonus: number; reaction: number; extra?: Partial<Record<"action" | "bonus" | "reaction", number>> };
};

/** Combat state as players see it: monster / NPC hit points become healthy · bloodied · down. */
export function publicCombat<T extends { combatants?: any[] } | null | undefined>(state: T): T {
  if (!state || !Array.isArray(state.combatants)) return state;
  return {
    ...state,
    // DM-hidden foes are not sent to players at all; turnIndex is remapped onto the visible list.
    ...remapTurn(state),
    combatants: state.combatants.filter((c: any) => !c.hidden).map((c: any) => {
      const out: any = {
        id: c.id,
        name: c.name,
        initiative: c.initiative,
        conditions: c.conditions ?? [],
        isPc: Boolean(c.isPc),
        hpState: hpStatus(c.hp, c.maxHp),
        monsterSlug: c.monsterSlug ?? null,
        creatureType: c.creatureType ?? null,
        artUrl: c.artUrl ?? null,
        displayArtUrl: c.displayArtUrl ?? null,
        isBoss: Boolean(c.isBoss),
        ...(c.label ? { label: c.label } : {}),
        ...(c.dexMod != null ? { dexMod: c.dexMod } : {}),
        ...(c.readied ? { readied: c.readied } : {}),
        ...(c.delayed ? { delayed: true } : {}),
        // What it has spent this turn is visible at the table (you see it act / react).
        // Movement is seen too (it walks across the room), so the tracker shows feet left to everyone.
        ...(c.speedFt ? { speedFt: c.speedFt } : {}),
        ...(c.used
          ? { used: { action: c.used.action ?? 0, bonus: c.used.bonus ?? 0, reaction: c.used.reaction ?? 0, ...(c.used.extra ? { extra: c.used.extra } : {}), ...(c.used.moveFt ? { moveFt: c.used.moveFt } : {}), ...(c.used.dashFt ? { dashFt: c.used.dashFt } : {}) } }
          : {}),
      };
      if (c.isPc) {
        out.hp = c.hp;
        out.maxHp = c.maxHp;
      }
      return out as PublicCombatant;
    }),
  };
}

/**
 * AI tool results players may read verbatim. Everything else (monster stat lookups, hidden token
 * placement, encounter rosters with HP, map coordinates under fog) is reduced to its name.
 */
export const PUBLIC_TOOL_RESULTS = new Set([
  "roll_dice",
  "update_character_hp",
  "request_confirm",
  "apply_condition",
  "remove_condition",
  "cast_spell",
  "lookup_rule",
  "lookup_spell",
  "lookup_item",
  "lookup_character_option",
  "set_scene",
  "set_scene_mood",
]);

export type LoggedEvent = { kind: string; payload: any; [k: string]: any };

/**
 * Engine bookkeeping that is never table content (playtest 2026-11-15: players' feeds carried 40+
 * "memory_overflow_guard" / "memory_budget" rows). DM-only, like the dm_* kinds.
 */
export const INTERNAL_EVENT_KINDS: ReadonlySet<string> = new Set([
  "memory_budget",
  "memory_overflow_guard",
  "llm_usage",
  "sheet_gate",
  "security_audit",
  "rules_check",
  "rules_grounding",
]);

/** null = not visible at all; otherwise the event (possibly redacted) for this viewer. */
export function eventForViewer<E extends LoggedEvent>(ev: E, viewer: { userId: string; isDm: boolean }): E | null {
  if (viewer.isDm) return ev;
  const kind = String(ev.kind);
  if (INTERNAL_EVENT_KINDS.has(kind)) return null;
  if (kind.startsWith("dm_")) {
    if (kind === "dm_whisper") return ev.payload?.toUserId === viewer.userId ? ev : null;
    // Secret roll shared with the person who rolled. A DM-only roll stays with the DM.
    if (kind === "dm_secret_roll") return ev.payload?.audience === "self" && ev.payload?.userId === viewer.userId ? ev : null;
    // Private handouts: only their recipients hear about them.
    if (kind === "dm_handout" || kind === "dm_perceived") return Array.isArray(ev.payload?.toUserIds) && ev.payload.toUserIds.includes(viewer.userId) ? ({ ...ev, payload: { ...ev.payload, toUserIds: [viewer.userId] } } as E) : null;
    return null;
  }
  // Convention: `payload.dm` carries the DM-only half of a public event (a ruling's world effects,
  // enemy reactions, the model's repair log). Players get the rest.
  if (ev.payload && typeof ev.payload === "object" && "dm" in ev.payload) {
    const { dm: _dm, ...rest } = ev.payload;
    ev = { ...ev, payload: rest };
  }
  if (kind === "tool_result") {
    const name = String(ev.payload?.name ?? "");
    if (PUBLIC_TOOL_RESULTS.has(name)) return ev;
    const ok = ev.payload?.result?.ok;
    return { ...ev, payload: { name, args: {}, result: { ok: ok === undefined ? true : Boolean(ok), redacted: true } } };
  }
  return ev;
}

/** Players' turn pointer: on a hidden foe's turn it points at no one (-1). */
function remapTurn(state: any) {
  if (typeof state.turnIndex !== "number") return {};
  const cur = state.combatants[state.turnIndex];
  if (!cur) return {};
  if (cur.hidden) return { turnIndex: -1, hiddenTurn: true };
  return { turnIndex: state.combatants.filter((c: any) => !c.hidden).findIndex((c: any) => c.id === cur.id) };
}
