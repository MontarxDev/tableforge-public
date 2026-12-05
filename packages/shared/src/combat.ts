export type Combatant = {
  id: string;
  name: string;
  initiative: number;
  hp: number;
  maxHp: number;
  conditions: string[];
  isPc: boolean;
  /** Catalog monster slug for default enemy art. */
  monsterSlug?: string | null;
  /** XP for defeating this foe when it differs from the catalog (a custom foe); else the SRD XP is used. */
  xp?: number | null;
  /** Creature type for fallback art when no specific monster image exists. */
  creatureType?: string | null;
  /** Custom uploaded art URL; overrides defaults. */
  artUrl?: string | null;
  /** Boss foes trigger a cinematic reveal card when they enter combat. */
  isBoss?: boolean;
  /** Walking speed in feet (sheet / stat block; 30 when unknown). Movement without a map uses it. */
  speedFt?: number;
  /** Action economy spent since the start of its last turn (see spendEconomy). */
  used?: TurnUse;
  /** Initiative tie-breakers (2014 DMG/PHB: higher DEX first, then a roll-off). */
  dexMod?: number;
  tiebreak?: number;
  /** DM-hidden foe: not shown to players until revealed. */
  hidden?: boolean;
  /** Readied action note (cleared at its next turn start). */
  readied?: string | null;
  /** Delayed: moved later in the order this round by its own choice. */
  delayed?: boolean;
  /** Display label shared by the turn bar and the map token ("Goblin B"); set by assignLetterLabels. */
  label?: string | null;
  /** Ally NPCs fight with the party. Missing means a PC is an ally and anyone else is an enemy. */
  side?: "ally" | "enemy";
  /** Attitude toward the party. Separate from which side they fight on. */
  disposition?: "friendly" | "neutral" | "hostile";
  /** NPCs who share a group may turn hostile together. */
  group?: string | null;
  damageImmunities?: string[];
  /** Spell this creature is holding. Incapacitation clears it. */
  concentrating?: string | null;
  /** Who is grappling this creature, and whom this creature is grappling. */
  grappledBy?: string | null;
  grappling?: string | null;
  /** Temporary hit points. They do not stack: a new pool replaces this only when it is higher. */
  tempHp?: number;
  /** Caster who summoned this creature. Cleared when that spell or its concentration ends. */
  summonedBy?: string | null;
  summonSpell?: string | null;
};

const baseName = (name: string) => name.replace(/\s+(?:[A-Z]|\d+|#\d+)$/, "").trim();
/**
 * Identical foes get letters (Goblin A, B, C) in initiative order; existing letters are kept, so a
 * reinforcement becomes "Goblin D" instead of re-lettering the fight. A lone foe keeps its name.
 * Foes already named apart ("Giant Rat 1", "Giant Rat 2") keep their names as labels.
 */
export function assignLetterLabels(combatants: Combatant[]): Combatant[] {
  const groups = new Map<string, Combatant[]>();
  for (const c of combatants) if (!c.isPc) groups.set(baseName(c.name), [...(groups.get(baseName(c.name)) ?? []), c]);
  const label = new Map<string, string>();
  for (const [b, list] of groups) {
    if (list.length < 2) continue;
    const used = new Set(list.map((c) => c.label).filter(Boolean) as string[]);
    const counts = new Map<string, number>();
    for (const c of list) counts.set(c.name, (counts.get(c.name) ?? 0) + 1);
    // Foes the engine already numbered ("Giant Rat 1", "Giant Rat 2") keep those names as their labels,
    // so the fight feed, the turn bar and the map token all say the same thing; new ones continue the count.
    const numOf = (x: string) => Number(x.match(/\s(\d+)$/)?.[1] ?? 0);
    const numeric = list.some((c) => /\s\d+$/.test(c.label ?? c.name));
    let num = Math.max(0, ...list.map((c) => numOf(c.label ?? c.name)));
    let n = 0;
    for (const c of list) {
      if (c.label) continue;
      let l: string;
      if (/\s(?:[A-Z]|\d+)$/.test(c.name) && counts.get(c.name) === 1 && !used.has(c.name)) l = c.name;
      else if (numeric) do l = `${b} ${++num}`; while (used.has(l));
      else do l = `${b} ${String.fromCharCode(65 + (n++ % 26))}`; while (used.has(l));
      used.add(l);
      label.set(c.id, l);
    }
  }
  return combatants.map((c) => (label.has(c.id) ? { ...c, label: label.get(c.id)! } : c));
}

/**
 * SRD action economy: on your turn one action and one bonus action (if something grants one), plus
 * movement (tracked on the battle map); one reaction per round, regained at the start of your turn.
 * `extra` holds additional actions/bonus actions the DM grants (Action Surge, Haste…).
 */
export type EconomySlot = "action" | "bonus" | "reaction";
export const ECONOMY_SLOTS: EconomySlot[] = ["action", "bonus", "reaction"];
export const SLOT_LABEL: Record<EconomySlot, string> = { action: "action", bonus: "bonus action", reaction: "reaction" };
export type TurnUse = {
  action?: number;
  bonus?: number;
  reaction?: number;
  extra?: Partial<Record<EconomySlot, number>>;
  notes?: string[];
  /** Feet moved this turn when there is no battle map (on a map the token's movedFt counts). */
  moveFt?: number;
  /** Extra movement granted this turn (Dash adds the creature's speed). */
  dashFt?: number;
  /** Spells already cast this turn, for the bonus-action spell rule. */
  spells?: { level: number; casting: "action" | "bonus" }[];
};

/** Which slot a ruling's / spell's time cost uses (movement, free and minutes use none here). */
export function slotForCost(cost: string | null | undefined): EconomySlot | null {
  const c = String(cost ?? "").toLowerCase().replace(/[\s-]+/g, "_");
  if (c === "action" || c === "1_action") return "action";
  if (c === "bonus_action" || c === "bonus" || c === "1_bonus_action") return "bonus";
  if (c === "reaction" || c === "1_reaction") return "reaction";
  return null;
}

export type SlotState = { used: number; max: number; left: number };
export type EconomyView = { combatantId: string; name: string; isTurn: boolean } & Record<EconomySlot, SlotState>;

export function economyOf(state: CombatState, combatantId: string): EconomyView | null {
  const i = state.combatants.findIndex((c) => c.id === combatantId);
  if (i < 0) return null;
  const c = state.combatants[i];
  const u = c.used ?? {};
  const slot = (k: EconomySlot): SlotState => {
    const max = 1 + Math.max(0, u.extra?.[k] ?? 0);
    const used = Math.max(0, u[k] ?? 0);
    return { used, max, left: Math.max(0, max - used) };
  };
  return { combatantId, name: c.name, isTurn: state.status === "active" && state.turnIndex === i, action: slot("action"), bonus: slot("bonus"), reaction: slot("reaction") };
}

/** Can this combatant spend the slot now? Outside a running fight (or not in it) everything is allowed. */
export function canSpend(state: CombatState | null | undefined, combatantId: string, slot: EconomySlot): { ok: true } | { ok: false; reason: string } {
  if (!state || state.status !== "active") return { ok: true };
  const e = economyOf(state, combatantId);
  if (!e) return { ok: true };
  if (slot !== "reaction" && !e.isTurn) return { ok: false, reason: `It isn't ${e.name}'s turn: an ${slot === "action" ? "action" : "bonus action"} happens on your own turn (a reaction can be used any time)` };
  if (e[slot].left <= 0) return { ok: false, reason: slot === "reaction" ? `${e.name} has already used their reaction this round (it comes back at the start of their turn)` : `${e.name} has already used their ${SLOT_LABEL[slot]} this turn` };
  return { ok: true };
}

const withUse = (state: CombatState, combatantId: string, fn: (u: TurnUse) => TurnUse): CombatState => ({
  ...state,
  combatants: state.combatants.map((c) => (c.id === combatantId ? { ...c, used: fn({ ...(c.used ?? {}) }) } : c)),
});

/** Mark a slot used (the caller checks canSpend first, or the DM overrides). */
export function spendEconomy(state: CombatState, combatantId: string, slot: EconomySlot, note?: string): CombatState {
  return withUse(state, combatantId, (u) => ({ ...u, [slot]: (u[slot] ?? 0) + 1, ...(note ? { notes: [...(u.notes ?? []), note].slice(-6) } : {}) }));
}

/** DM override: give a slot back (undo a spend), or grant an extra one this turn (Action Surge, Haste). */
export function restoreEconomy(state: CombatState, combatantId: string, slot: EconomySlot, opts: { extra?: boolean } = {}): CombatState {
  return withUse(state, combatantId, (u) =>
    opts.extra ? { ...u, extra: { ...(u.extra ?? {}), [slot]: (u.extra?.[slot] ?? 0) + 1 } } : { ...u, [slot]: Math.max(0, (u[slot] ?? 0) - 1) },
  );
}

export const DEFAULT_SPEED_FT = 30;
export type MovementView = { speedFt: number; movedFt: number; leftFt: number; onMap: boolean };

/**
 * Movement left this turn. On a battle map the combatant's token is the truth (moves are measured
 * there); in a theatre-of-the-mind fight it is the combatant's speed (+ Dash) minus what the DM spent.
 */
export function movementOf(state: CombatState, combatantId: string, token?: { speedFt?: number; movedFt?: number } | null): MovementView | null {
  const c = state.combatants.find((x) => x.id === combatantId);
  if (!c) return null;
  if (token?.speedFt) {
    const movedFt = Math.max(0, token.movedFt ?? 0);
    return { speedFt: token.speedFt, movedFt, leftFt: Math.max(0, token.speedFt - movedFt), onMap: true };
  }
  const speedFt = (c.speedFt && c.speedFt > 0 ? c.speedFt : DEFAULT_SPEED_FT) + Math.max(0, c.used?.dashFt ?? 0);
  const movedFt = Math.max(0, c.used?.moveFt ?? 0);
  return { speedFt, movedFt, leftFt: Math.max(0, speedFt - movedFt), onMap: false };
}

/** Spend (ft > 0) or give back (ft < 0) movement this turn, kept between 0 and the speed (+ Dash). */
export function spendMovement(state: CombatState, combatantId: string, ft: number): CombatState {
  const mv = movementOf(state, combatantId);
  if (!mv || !Number.isFinite(ft)) return state;
  const moveFt = Math.min(mv.speedFt, Math.max(0, mv.movedFt + Math.round(ft)));
  return withUse(state, combatantId, (u) => ({ ...u, moveFt }));
}

/** Dash: extra movement equal to the creature's speed for this turn. */
export function grantDash(state: CombatState, combatantId: string): CombatState {
  const c = state.combatants.find((x) => x.id === combatantId);
  if (!c) return state;
  const speed = c.speedFt && c.speedFt > 0 ? c.speedFt : DEFAULT_SPEED_FT;
  return withUse(state, combatantId, (u) => ({ ...u, dashFt: (u.dashFt ?? 0) + speed }));
}

/**
 * One compact line for the AI DM's per-turn context: what the combatant who is up still has.
 * e.g. "Bram has left this turn: action ✓, bonus action ✗, reaction ✓, movement 20/30 ft."
 */
export function turnLeftLine(state: CombatState, token?: { speedFt?: number; movedFt?: number } | null): string {
  if (state.status !== "active") return "";
  const up = state.combatants[state.turnIndex];
  const e = up ? economyOf(state, up.id) : null;
  const mv = up ? movementOf(state, up.id, token) : null;
  if (!up || !e || !mv) return "";
  const slot = (k: EconomySlot) => `${SLOT_LABEL[k]} ${e[k].max > 1 ? `${e[k].left}/${e[k].max}` : e[k].left > 0 ? "✓" : "✗"}`;
  return `${up.name} has left this turn: ${ECONOMY_SLOTS.map(slot).join(", ")}, movement ${mv.leftFt}/${mv.speedFt} ft.`;
}

export type CombatState = {
  id: string;
  sessionId: string;
  round: number;
  turnIndex: number;
  combatants: Combatant[];
  status: "active" | "ended";
  /** Classic initiative turns vs simultaneous planning (default classic). */
  combatMode?: "classic" | "simultaneous";
  /** House rule (tactical-mode, off = 5e RAW): PCs who rolled the SAME initiative share one turn and act in any order. */
  partyBlock?: boolean;
  /** Conditions and damage that resolve on a later turn. */
  riders?: CombatRider[];
  /** Player-visible lines from the turn that just started, such as a death save. */
  announcements?: string[];
};

export type CombatRider =
  | { id: string; kind: "damage"; combatantId: string; dice: string; damageType: string; when: "start" | "end"; rounds: number; label: string; casterId?: string | null }
  | { id: string; kind: "condition"; combatantId: string; name: string; until: "end" | "start" | "concentration" | "save"; save?: string | null; dc?: number; casterId?: string | null; rounds: number }
  | { id: string; kind: "repeat"; casterId: string; targetId: string; dice: string; damageType: string; slot: "bonus" | "action"; rounds: number; label: string; lastRound?: number };

/** Fixed-format initiative line the DM emits once when a fight starts (UI/log parseable; never re-rolled). */
export function initiativeLine(state: CombatState): string {
  return "INITIATIVE: " + JSON.stringify(state.combatants.filter((c) => !c.hidden).map((c) => ({ name: c.name, total: c.initiative, side: c.isPc ? "pc" : "enemy" })));
}

export function sortByInitiative(combatants: Combatant[]): Combatant[] {
  return [...combatants].sort(
    (a, b) => b.initiative - a.initiative || (b.dexMod ?? 0) - (a.dexMod ?? 0) || (b.tiebreak ?? 0) - (a.tiebreak ?? 0) || a.name.localeCompare(b.name),
  );
}

/** Roll initiative: d20 + DEX modifier, plus a hidden d20 tie-break roll-off. */
export function rollInitiative(dexMod = 0, rng: () => number = Math.random) {
  const roll = 1 + Math.floor(rng() * 20);
  return { roll, total: roll + dexMod, tiebreak: 1 + Math.floor(rng() * 20) };
}

/** Re-sort after an edit while keeping whose turn it is. */
function resortKeepTurn(state: CombatState, combatants: Combatant[]): CombatState {
  const activeId = state.combatants[state.turnIndex]?.id;
  const sorted = sortByInitiative(combatants);
  return { ...state, combatants: sorted, turnIndex: Math.max(0, sorted.findIndex((c) => c.id === activeId)) };
}

export function setInitiative(state: CombatState, combatantId: string, initiative: number, dexMod?: number): CombatState {
  return resortKeepTurn(state, state.combatants.map((c) => (c.id === combatantId ? { ...c, initiative, ...(dexMod != null ? { dexMod } : {}) } : c)));
}

export function prevTurn(state: CombatState): CombatState {
  if (state.status !== "active" || !state.combatants.length) return state;
  if (state.turnIndex > 0) return { ...state, turnIndex: state.turnIndex - 1 };
  if (state.round <= 1) return state;
  return { ...state, round: state.round - 1, turnIndex: state.combatants.length - 1 };
}

export function removeCombatant(state: CombatState, combatantId: string): CombatState {
  const idx = state.combatants.findIndex((c) => c.id === combatantId);
  if (idx < 0) return state;
  const combatants = state.combatants.filter((c) => c.id !== combatantId);
  let turnIndex = state.turnIndex;
  if (idx < turnIndex) turnIndex -= 1;
  if (turnIndex >= combatants.length) turnIndex = 0;
  return { ...state, combatants, turnIndex };
}

export function setHidden(state: CombatState, combatantId: string, hidden: boolean): CombatState {
  return { ...state, combatants: state.combatants.map((c) => (c.id === combatantId ? { ...c, hidden } : c)) };
}

export function setReadied(state: CombatState, combatantId: string, note: string | null): CombatState {
  return { ...state, combatants: state.combatants.map((c) => (c.id === combatantId ? { ...c, readied: note } : c)) };
}

/**
 * Delay (the current combatant waits): it drops to just after the next combatant and takes that
 * initiative, so the order stays sorted; the next combatant becomes active.
 */
export function delayTurn(state: CombatState): CombatState {
  const n = state.combatants.length;
  if (state.status !== "active" || n < 2) return state;
  const i = state.turnIndex;
  if (i >= n - 1) return advanceTurn(state); // last in the round: delaying is just ending the turn
  const me = state.combatants[i];
  const after = state.combatants[i + 1];
  const combatants = [...state.combatants];
  combatants[i] = { ...after, used: {}, readied: null };
  combatants[i + 1] = { ...me, initiative: after.initiative, dexMod: after.dexMod, tiebreak: (after.tiebreak ?? 0) - 0.5, delayed: true };
  return { ...state, combatants, turnIndex: i };
}

export type TurnOrderEntry = { id: string; name: string; initiative: number; isPc: boolean; current: boolean; next: boolean; hidden: boolean; delayed: boolean; readied: string | null; down: boolean; conditions: string[]; hp?: number; maxHp?: number };
export type TurnOrderView = { round: number; current: TurnOrderEntry | null; next: TurnOrderEntry | null; order: TurnOrderEntry[] };

/** tactical-RPG-style turn bar model. Players never see hidden foes (and a hidden foe's turn shows as "…"). */
export function turnOrderView(state: CombatState | null | undefined, opts: { forPlayers?: boolean } = {}): TurnOrderView | null {
  if (!state || !state.combatants?.length) return null;
  const n = state.combatants.length;
  const visible = (c: Combatant) => !opts.forPlayers || !c.hidden;
  let nextIdx = -1;
  for (let k = 1; k <= n; k++) {
    const c = state.combatants[(state.turnIndex + k) % n];
    if (visible(c) && (c.hp > 0 || c.isPc)) { nextIdx = (state.turnIndex + k) % n; break; }
  }
  const order = state.combatants
    .map((c, i): TurnOrderEntry | null => (visible(c) ? {
      id: c.id, name: c.name, initiative: c.initiative, isPc: c.isPc, current: i === state.turnIndex, next: i === nextIdx && nextIdx !== state.turnIndex,
      hidden: Boolean(c.hidden), delayed: Boolean(c.delayed), readied: c.readied ?? null, down: c.hp <= 0, conditions: c.conditions ?? [],
      ...(c.isPc || !opts.forPlayers ? { hp: c.hp, maxHp: c.maxHp } : {}),
    } : null))
    .filter(Boolean) as TurnOrderEntry[];
  return { round: state.round, current: order.find((o) => o.current) ?? null, next: order.find((o) => o.next) ?? null, order };
}

/** One line for the DM model: whose turn, who is next (hidden foes included — DM view). */
export function turnLine(state: CombatState | null | undefined): string {
  const v = turnOrderView(state);
  if (!v || !v.current) return "";
  const block = state!.partyBlock && v.current.isPc ? (() => {
    const i = v.order.findIndex((o) => o.current);
    let a = i, b = i;
    const init = v.order[i].initiative;
    while (a > 0 && v.order[a - 1].isPc && v.order[a - 1].initiative === init) a--;
    while (b < v.order.length - 1 && v.order[b + 1].isPc && v.order[b + 1].initiative === init) b++;
    return b > a ? v.order.slice(a, b + 1).map((o) => o.name) : null;
  })() : null;
  if (block) return `Round ${v.round}. Party block (house rule): ${block.join(" and ")} share this turn and act in any order. Next up after them: ${v.order.find((o, k) => k > v.order.findIndex((x) => x.name === block[block.length - 1]) )?.name ?? v.order[0].name}.`;
  return `Round ${v.round}. It is ${v.current.name}'s turn${v.current.readied ? ` (readied: ${v.current.readied})` : ""}. Next up: ${v.next?.name ?? v.current.name}.`;
}

export function advanceTurn(state: CombatState): CombatState {
  if (state.status !== "active" || state.combatants.length === 0) return state;
  let turnIndex = state.turnIndex + 1;
  let round = state.round;
  if (turnIndex >= state.combatants.length) {
    turnIndex = 0;
    round += 1;
  }
  // Start of its turn: a fresh action and bonus action, and its reaction comes back.
  const up = state.combatants[turnIndex]?.id;
  // A readied action lapses when your next turn starts; a delay is spent once you act.
  // Surprise (PHB p.189) lasts until the end of the surprised creature's first turn.
  const ended = state.combatants[state.turnIndex]?.id;
  return {
    ...state,
    turnIndex,
    round,
    combatants: state.combatants.map((c) => {
      let n = c.id === ended && c.conditions.includes("surprised") ? { ...c, conditions: c.conditions.filter((x) => x !== "surprised") } : c;
      if (n.id === up) n = { ...n, used: {}, readied: null, delayed: false };
      return n;
    }),
  };
}

export function applyCondition(state: CombatState, combatantId: string, condition: string): CombatState {
  return {
    ...state,
    combatants: state.combatants.map((c) =>
      c.id === combatantId && !c.conditions.includes(condition)
        ? { ...c, conditions: [...c.conditions, condition] }
        : c,
    ),
  };
}

export function removeCondition(state: CombatState, combatantId: string, condition: string): CombatState {
  return {
    ...state,
    combatants: state.combatants.map((c) =>
      c.id === combatantId ? { ...c, conditions: c.conditions.filter((x) => x !== condition) } : c,
    ),
  };
}

type RiderInput = {
  [K in CombatRider["kind"]]: Omit<Extract<CombatRider, { kind: K }>, "id"> & { id?: string };
}[CombatRider["kind"]];

let riderSeq = 1;
export function pushRider(state: CombatState, rider: RiderInput): CombatState {
  const id = rider.id ?? `r${riderSeq++}`;
  return { ...state, riders: [...(state.riders ?? []), { ...rider, id } as CombatRider] };
}

/** Keep the higher temporary-HP pool. A smaller grant does not add. */
export function grantTempHp(state: CombatState, combatantId: string, amount: number): CombatState {
  if (amount <= 0) return state;
  return {
    ...state,
    combatants: state.combatants.map((c) => (c.id === combatantId ? { ...c, tempHp: Math.max(c.tempHp ?? 0, Math.floor(amount)) } : c)),
  };
}

export function clearConcentrationRiders(state: CombatState, casterId: string): CombatState {
  const drop = (state.riders ?? []).filter((r): r is Extract<CombatRider, { kind: "condition" }> => r.kind === "condition" && r.until === "concentration" && r.casterId === casterId);
  if (!drop.length) return state;
  const names = new Map<string, Set<string>>();
  for (const r of drop) {
    const set = names.get(r.combatantId) ?? new Set<string>();
    set.add(r.name);
    names.set(r.combatantId, set);
  }
  return {
    ...state,
    riders: (state.riders ?? []).filter((r) => {
      if (r.kind === "condition" && r.until === "concentration" && r.casterId === casterId) return false;
      if (r.kind === "repeat" && r.casterId === casterId) return false;
      if (r.kind === "damage" && r.casterId === casterId) return false;
      return true;
    }),
    combatants: state.combatants.map((c) => {
      const gone = names.get(c.id);
      if (!gone) return c;
      const still = new Set((state.riders ?? []).filter((r) => r.kind === "condition" && r.combatantId === c.id && !(r.until === "concentration" && r.casterId === casterId)).map((r) => (r as { name: string }).name));
      return { ...c, conditions: c.conditions.filter((x) => !gone.has(x) || still.has(x)) };
    }),
  };
}

/**
 * Start or end of one creature's turn: ongoing damage, a repeated save, and conditions that expire.
 * Damage is returned for the caller to apply. `d20(bonus)` is one saving throw.
 */
export function tickRiders(
  state: CombatState,
  combatantId: string,
  when: "start" | "end",
  saveTotal: (ability: string | null | undefined) => number,
  rollExpr: (expr: string) => number,
): { state: CombatState; damage: { combatantId: string; amount: number; type: string; label: string }[]; notes: string[] } {
  const notes: string[] = [];
  const damage: { combatantId: string; amount: number; type: string; label: string }[] = [];
  const removeCond = new Set<string>();
  const riders = (state.riders ?? []).flatMap((r): CombatRider[] => {
    if (r.kind === "repeat") return [r];
    if (r.combatantId !== combatantId) return [r];
    if (r.kind === "damage" && r.when === when && r.rounds > 0) {
      const amount = Math.max(0, rollExpr(r.dice));
      damage.push({ combatantId, amount, type: r.damageType, label: r.label });
      notes.push(`${r.label}: ${amount} ${r.damageType}`);
      const rounds = r.rounds - 1;
      return rounds > 0 ? [{ ...r, rounds }] : [];
    }
    if (r.kind === "condition" && r.until === "save" && when === "end") {
      const total = saveTotal(r.save);
      const dc = r.dc ?? 10;
      if (total >= dc) {
        removeCond.add(r.name);
        notes.push(`save ${total} vs DC ${dc} ends ${r.name}`);
        return [];
      }
      notes.push(`save ${total} vs DC ${dc} keeps ${r.name}`);
      return [r];
    }
    if (r.kind === "condition" && (r.until === "end" || r.until === "start") && r.until === when) {
      const rounds = r.rounds - 1;
      if (rounds <= 0) {
        removeCond.add(r.name);
        notes.push(`${r.name} ends`);
        return [];
      }
      return [{ ...r, rounds }];
    }
    return [r];
  });
  return {
    state: {
      ...state,
      riders,
      combatants: removeCond.size
        ? state.combatants.map((c) => {
            if (c.id !== combatantId) return c;
            const still = new Set(riders.filter((r) => r.kind === "condition" && r.combatantId === c.id).map((r) => (r as { name: string }).name));
            return { ...c, conditions: c.conditions.filter((x) => !removeCond.has(x) || still.has(x)) };
          })
        : state.combatants,
    },
    damage,
    notes,
  };
}

export function setCombatantHp(state: CombatState, combatantId: string, hp: number): CombatState {
  return {
    ...state,
    combatants: state.combatants.map((c) =>
      c.id === combatantId ? { ...c, hp: Math.max(0, Math.min(c.maxHp, hp)) } : c,
    ),
  };
}
