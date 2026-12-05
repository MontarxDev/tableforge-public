import { randomUUID } from "node:crypto";
import {
  sortByInitiative,
  advanceTurn,
  applyCondition,
  removeCondition,
  setCombatantHp,
  spendEconomy,
  restoreEconomy,
  spendMovement,
  grantDash,
  type EconomySlot,
  type CombatState,
  type Combatant, prevTurn, removeCombatant, setInitiative, delayTurn, setReadied, setHidden, assignLetterLabels } from "@tableforge/shared";

const store = new Map<string, CombatState>();
const undo = new Map<string, CombatState[]>();

function pushUndo(state: CombatState) {
  const stack = undo.get(state.id) ?? [];
  stack.push(structuredClone(state));
  if (stack.length > 20) stack.shift();
  undo.set(state.id, stack);
}

export function startCombat(sessionId: string, combatants: Omit<Combatant, "conditions">[], opts?: { combatMode?: "classic" | "simultaneous" }): CombatState {
  const id = randomUUID();
  const state: CombatState = {
    id,
    sessionId,
    round: 1,
    turnIndex: 0,
    status: "active",
    combatMode: opts?.combatMode ?? "classic",
    combatants: assignLetterLabels(sortByInitiative(
      combatants.map((c) => ({
        ...c,
        id: c.id || randomUUID(), // every combatant needs an id (HP / conditions / map tokens key on it)
        conditions: (c as Combatant).conditions ?? [],
        monsterSlug: (c as Combatant).monsterSlug ?? null,
        creatureType: (c as Combatant).creatureType ?? null,
        artUrl: (c as Combatant).artUrl ?? null,
      })),
    )),
  };
  store.set(id, state);
  undo.set(id, []);
  return state;
}

/** Put a persisted fight back after a host restart (no-op when it is already live). */
export function restoreCombat(state: CombatState) {
  if (!state?.id || store.has(state.id)) return;
  store.set(state.id, structuredClone(state));
  undo.set(state.id, []);
}

/** DM undo of an AI ruling: put a fight back exactly as it was (overwrites the in-memory state). */
export function replaceCombat(state: CombatState) {
  if (!state?.id) return;
  store.set(state.id, structuredClone(state));
  if (!undo.has(state.id)) undo.set(state.id, []);
}

export function listCombats() {
  return [...store.values()];
}

export function getCombat(id: string) {
  return store.get(id) ?? null;
}

export function combatOf(combatantId: string): CombatState | null {
  for (const s of store.values()) {
    if (s.status === "active" && s.combatants.some((c) => c.id === combatantId)) return s;
  }
  return null;
}

let suppressUndo = 0;

export function mutateCombat(id: string, fn: (s: CombatState) => CombatState) {
  const cur = store.get(id);
  if (!cur) throw new Error("Combat not found");
  if (cur.status !== "active") throw new Error("Combat ended");
  if (suppressUndo === 0) pushUndo(cur);
  const next = fn(cur);
  store.set(id, next);
  return next;
}

/** One undo step for a turn change that also ticks riders and death saves. */
export function batchCombat<T>(id: string, fn: () => T): T {
  const cur = store.get(id);
  if (!cur) throw new Error("Combat not found");
  if (suppressUndo === 0) pushUndo(cur);
  suppressUndo++;
  try {
    return fn();
  } finally {
    suppressUndo--;
  }
}

export function combatNextTurn(id: string) {
  return mutateCombat(id, advanceTurn);
}

export function combatAddCondition(id: string, combatantId: string, condition: string) {
  return mutateCombat(id, (s) => applyCondition(s, combatantId, condition));
}

export function combatRemoveCondition(id: string, combatantId: string, condition: string) {
  return mutateCombat(id, (s) => removeCondition(s, combatantId, condition));
}

export function combatSetHp(id: string, combatantId: string, hp: number) {
  return mutateCombat(id, (s) => setCombatantHp(s, combatantId, hp));
}

export function combatUndo(id: string) {
  const stack = undo.get(id) ?? [];
  const prev = stack.pop();
  if (!prev) throw new Error("Nothing to undo");
  store.set(id, prev);
  return prev;
}

export function endCombat(id: string) {
  return mutateCombat(id, (s) => ({ ...s, status: "ended" }));
}

export function combatSetArt(id: string, combatantId: string, artUrl: string | null) {
  return mutateCombat(id, (s) => ({
    ...s,
    combatants: s.combatants.map((c) => (c.id === combatantId ? { ...c, artUrl } : c)),
  }));
}

export function combatUpdateCombatant(
  id: string,
  combatantId: string,
  patch: Partial<Pick<Combatant, "monsterSlug" | "creatureType" | "artUrl" | "name">>,
) {
  return mutateCombat(id, (s) => ({
    ...s,
    combatants: s.combatants.map((c) => (c.id === combatantId ? { ...c, ...patch } : c)),
  }));
}

/** Add a combatant mid-fight (reinforcements or a boss reveal), keeping initiative order and whose turn it is. */
export function combatAddCombatant(id: string, c: Omit<Combatant, "conditions"> & { conditions?: string[] }) {
  return mutateCombat(id, (s) => {
    const activeId = s.combatants[s.turnIndex]?.id;
    const added: Combatant = {
      ...c,
      id: c.id || randomUUID(),
      conditions: c.conditions ?? [],
      monsterSlug: c.monsterSlug ?? null,
      creatureType: c.creatureType ?? null,
      artUrl: c.artUrl ?? null,
      isBoss: Boolean(c.isBoss),
    };
    const combatants = assignLetterLabels(sortByInitiative([...s.combatants, added]));
    const turnIndex = Math.max(0, combatants.findIndex((x) => x.id === activeId));
    return { ...s, combatants, turnIndex };
  });
}

/** Remove creatures a caster summoned. One undo step. */
export function combatDismissSummoned(id: string, casterId: string, spellSlug?: string | null) {
  return mutateCombat(id, (s) => {
    const activeId = s.combatants[s.turnIndex]?.id;
    const combatants = s.combatants.filter((c) => !(c.summonedBy === casterId && (!spellSlug || c.summonSpell === spellSlug)));
    if (combatants.length === s.combatants.length) return s;
    let turnIndex = combatants.findIndex((c) => c.id === activeId);
    if (turnIndex < 0) turnIndex = Math.min(s.turnIndex, Math.max(0, combatants.length - 1));
    return { ...s, combatants, turnIndex };
  });
}

/** Action economy: mark a slot used (callers check canSpend, or the DM overrides). */
export function combatSpend(id: string, combatantId: string, slot: EconomySlot, note?: string) {
  return mutateCombat(id, (s) => spendEconomy(s, combatantId, slot, note));
}

/** Movement in a fight without a battle map: spend (ft > 0) or give back (ft < 0) feet, or Dash. */
export function combatMove(id: string, combatantId: string, ft: number, dash = false) {
  return mutateCombat(id, (s) => (dash ? grantDash(s, combatantId) : spendMovement(s, combatantId, ft)));
}

/** DM override: give a slot back, or grant an extra one this turn. */
export function combatRestore(id: string, combatantId: string, slot: EconomySlot, extra = false) {
  return mutateCombat(id, (s) => restoreEconomy(s, combatantId, slot, { extra }));
}

// Initiative tracker (DM controls; see shared/combat.ts).
export const combatPrevTurn = (id: string) => mutateCombat(id, prevTurn);
export const combatRemove = (id: string, combatantId: string) => mutateCombat(id, (s) => removeCombatant(s, combatantId));
export const combatSetInitiative = (id: string, combatantId: string, initiative: number, dexMod?: number) => mutateCombat(id, (s) => setInitiative(s, combatantId, initiative, dexMod));
export const combatDelay = (id: string) => mutateCombat(id, delayTurn);
export const combatReady = (id: string, combatantId: string, note: string | null) => mutateCombat(id, (s) => setReadied(s, combatantId, note));
export const combatHide = (id: string, combatantId: string, hidden: boolean) => mutateCombat(id, (s) => setHidden(s, combatantId, hidden));
export const combatSettings = (id: string, patch: { partyBlock?: boolean }) => mutateCombat(id, (s) => ({ ...s, ...(patch.partyBlock != null ? { partyBlock: Boolean(patch.partyBlock) } : {}) }));
