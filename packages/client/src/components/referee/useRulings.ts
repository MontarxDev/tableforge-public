import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Ruling, RulingCheck } from "@tableforge/shared";
import { api } from "../../api";

/** A ruling as the host serves it (players never get `dm`; `bonus` is set while a check waits). */
export type RulingView = {
  id: string;
  characterId: string | null;
  characterName: string;
  userId: string;
  action: string;
  status: "pending" | "resolved" | "applied" | "cancelled";
  createdAt: string;
  line: string;
  ruling: Omit<Ruling, "effects" | "source"> & { check?: RulingCheck };
  result: { outcome: "success" | "failure" | "fail_by_5" | "auto"; total?: number; dice?: number[]; kept?: number; modifier?: number; dc?: number; text: string } | null;
  cites?: string[];
  bonus?: number | null;
  /** Phase 3.1: the sheet-backed roll ("WIS +1 · Proficiency +2 = +3") and why Advantage / Disadvantage applies. */
  math?: { parts: { label: string; value: number }[]; line: string; mode: "normal" | "advantage" | "disadvantage"; modeReasons: string[]; autoFail?: string | null } | null;
  /** In a fight: the slot this costs and whether the actor still has it (only the DM can allow it otherwise). */
  economy?: { slot: "action" | "bonus" | "reaction"; ok: boolean; reason?: string; waitTurn?: boolean; nowUp?: string; turnsAway?: number } | null;
  dm?: { effects: Record<string, { type: string; [k: string]: unknown }[]>; source: string; meta: { attempts: number; errors: string[]; fixes: string[]; sources: string[] }; applied: string[] };
};

type Listener = (ev: { kind: string; payload: any }) => void;
const listeners = new Set<Listener>();
/** TablePage forwards every ruling_* event here; open cards refetch (players get the redacted copy). */
export const rulingBus = {
  emit(ev: { kind: string; payload: any }) {
    for (const l of listeners) l(ev);
  },
  on(l: Listener) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

export function useRulings(sessionId: string | null) {
  const [pending, setPending] = useState<RulingView[]>([]);
  const [recent, setRecent] = useState<RulingView[]>([]);
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    if (!sessionId) return;
    const n = ++seq.current;
    try {
      const r = await api<{ pending: RulingView[]; recent: RulingView[] }>(`/api/sessions/${sessionId}/rulings`);
      if (n !== seq.current) return;
      setPending(r.pending ?? []);
      setRecent(r.recent ?? []);
    } catch {
      /* offline: keep what we have */
    }
  }, [sessionId]);
  useEffect(() => {
    setPending([]);
    setRecent([]);
    void refresh();
  }, [refresh]);
  return { pending, recent, refresh, setPending };
}

/** Chance that d20 + bonus meets the DC (ability checks: a natural 20 isn't an automatic success). */
export { successChance } from "@tableforge/shared";

export const TIME_LABEL: Record<string, string> = { action: "Action", bonus_action: "Bonus action", movement: "Part of your move", reaction: "Reaction", free: "Free", minutes: "Takes a while" };

/**
 * What's waiting, for UI outside the dock (the phone nav badge): the dock publishes its pending
 * count, and whether one of them is the viewer's own roll.
 */
export type PendingSummary = { count: number; mine: number };
let pendingNow: PendingSummary = { count: 0, mine: 0 };
const pendingSubs = new Set<() => void>();
export const pendingStore = {
  set(next: PendingSummary) {
    if (next.count === pendingNow.count && next.mine === pendingNow.mine) return;
    pendingNow = next;
    for (const f of pendingSubs) f();
  },
  get: () => pendingNow,
  subscribe(f: () => void) {
    pendingSubs.add(f);
    return () => void pendingSubs.delete(f);
  },
};
export function usePendingRulings(): PendingSummary {
  return useSyncExternalStore(pendingStore.subscribe, pendingStore.get, pendingStore.get);
}

/** Phone: which cards are folded to a chip. Module-level so it survives the dock remounting on tab switches. */
const folded = new Set<string>();
const unfolded = new Set<string>();
export const foldState = {
  /** The DM's view of someone else's card starts folded on a phone (it must never cover DM controls); your own starts open. */
  isFolded: (id: string, defaultFolded: boolean) => (defaultFolded ? !unfolded.has(id) : folded.has(id)),
  set(id: string, fold: boolean) {
    if (fold) (folded.add(id), unfolded.delete(id));
    else (unfolded.add(id), folded.delete(id));
  },
};
