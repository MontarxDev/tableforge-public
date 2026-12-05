import { MovementBar } from "./TacticalCards";
import { ECONOMY_SLOTS, economyOf, movementOf, SLOT_LABEL, type CombatState, type EconomySlot } from "@tableforge/shared";
import "./economy.css";

const SHORT: Record<EconomySlot, string> = { action: "A", bonus: "B", reaction: "R" };
const NAME: Record<EconomySlot, string> = { action: "Action", bonus: "Bonus action", reaction: "Reaction" };

export type EconomyOp = "spend" | "restore" | "grant";
export type EconomyTarget = EconomySlot | "movement";

/**
 * One combatant's action economy on the tracker: Action / Bonus action / Reaction pips (filled =
 * still available) plus movement left on the map. The DM taps a pip to spend or give it back, and
 * "+" grants an extra action this turn (Action Surge, Haste); players see the same pips read-only.
 * Without a battle map, movement comes from the combatant's speed and the DM spends it by hand
 * (−5 / +5 ft, Dash); on a map the token's measured moves count.
 */
export function EconomyPips(props: {
  state: CombatState;
  combatantId: string;
  movement?: { movedFt: number; speedFt: number } | null;
  canEdit: boolean;
  busy?: boolean;
  onOp?: (slot: EconomyTarget, op: EconomyOp) => void;
}) {
  const e = economyOf(props.state, props.combatantId);
  if (!e) return null;
  const notes = props.state.combatants.find((c) => c.id === props.combatantId)?.used?.notes ?? [];
  const mv = e.isTurn ? movementOf(props.state, props.combatantId, props.movement) : null;
  const left = mv ? mv.leftFt : null;
  const manual = Boolean(mv && !mv.onMap && props.canEdit);
  return (
    <span className={`eco-pips${e.isTurn ? " turn" : ""}`} role="group" aria-label={`${e.name}: action economy`} title={notes.length ? `Used: ${notes.join(" · ")}` : undefined}>
      {ECONOMY_SLOTS.map((slot) => {
        const s = e[slot];
        // Off-turn, only the reaction is live; action and bonus show as dim (they belong to the turn).
        const offTurn = slot !== "reaction" && !e.isTurn;
        return Array.from({ length: Math.max(s.max, 1) }, (_, i) => {
          const avail = i < s.left;
          const label = `${NAME[slot]}${s.max > 1 ? ` ${i + 1}` : ""}: ${avail ? (offTurn ? "on their turn" : "available") : "used"}`;
          const cls = `eco-pip s-${slot}${avail ? " on" : " off"}${offTurn ? " idle" : ""}`;
          return props.canEdit ? (
            <button
              key={`${slot}-${i}`}
              type="button"
              className={cls}
              disabled={props.busy}
              aria-label={`${label}. ${avail ? `Mark the ${SLOT_LABEL[slot]} used` : `Give the ${SLOT_LABEL[slot]} back`}`}
              title={`${label} — tap to ${avail ? "mark used" : "give back"}`}
              onClick={() => props.onOp?.(slot, avail ? "spend" : "restore")}
            >
              {SHORT[slot]}
            </button>
          ) : (
            <span key={`${slot}-${i}`} className={cls} aria-label={label} title={label}>
              {SHORT[slot]}
            </span>
          );
        });
      })}
      {props.canEdit && e.isTurn && (
        <button type="button" className="eco-grant ghost" disabled={props.busy} onClick={() => props.onOp?.("action", "grant")} title="Grant an extra action this turn (Action Surge, Haste)" aria-label="Grant an extra action this turn">
          +
        </button>
      )}
      {left != null && (
        <span className={`eco-move-wrap${manual ? " manual" : ""}`} role={manual ? "group" : undefined} aria-label={manual ? `${e.name}: movement` : undefined}>
          {manual && (
            <span className="eco-move-label" aria-hidden>
              Move
            </span>
          )}
          {manual && (
            <button type="button" className="eco-step ghost" disabled={props.busy || left === 0} onClick={() => props.onOp?.("movement", "spend")} title="Spend 5 ft of movement" aria-label={`${e.name} moves 5 ft`}>
              −5
            </button>
          )}
          <span className={`eco-move${left === 0 ? " spent" : ""}`} title={`Moved ${mv!.movedFt} of ${mv!.speedFt} ft${mv!.onMap ? " on the map" : ""}`}>
            {left} ft
            <MovementBar speedFt={mv!.speedFt} movedFt={mv!.speedFt - left} compact />
          </span>
          {manual && (
            <>
              <button type="button" className="eco-step ghost" disabled={props.busy || mv!.movedFt === 0} onClick={() => props.onOp?.("movement", "restore")} title="Give 5 ft back" aria-label={`Give ${e.name} 5 ft back`}>
                +5
              </button>
              <button type="button" className="eco-step eco-dash ghost" disabled={props.busy} onClick={() => props.onOp?.("movement", "grant")} title="Dash: extra movement equal to speed this turn" aria-label={`${e.name} Dashes`}>
                Dash
              </button>
            </>
          )}
        </span>
      )}
    </span>
  );
}
