/**
 * Phase 4.1: a slim initiative strip on the phone's Story tab during a classic fight, so a player
 * reading the story still sees whose turn it is (and gets a clear "Your turn" cue).
 */
import { Icon } from "../ui/Icon";

export function StoryCombatStrip(props: { combat: any; myId?: string | null; onMap?: () => void }) {
  const c = props.combat;
  if (!c || c.status !== "active" || !Array.isArray(c.combatants) || !c.combatants.length) return null;
  const cur = c.combatants[c.turnIndex] ?? null;
  const mine = Boolean(props.myId && cur && (cur.characterId === props.myId || cur.id === props.myId));
  return (
    <div className={`story-combat-strip${mine ? " mine" : ""}`} data-testid="story-combat-strip" role="status" aria-live="polite">
      <div className="scs-head">
        <span className="scs-round"><Icon name="combat" title="Combat" /> Round {c.round}</span>
        <span className="scs-turn">{mine ? "Your turn!" : cur ? `${cur.label || cur.name}'s turn` : "Combat"}</span>
        {props.onMap && (
          <button type="button" className="secondary scs-map" onClick={props.onMap}>
            Map
          </button>
        )}
      </div>
      <ol className="scs-order">
        {c.combatants.map((x: any, i: number) => (
          <li key={x.id ?? i} className={`${i === c.turnIndex ? "now" : ""}${x.isPc ? " pc" : " foe"}${x.hpState === "down" || (x.hp != null && x.hp <= 0) ? " down" : ""}`} title={x.label || x.name}>
            {x.label || x.name}
          </li>
        ))}
      </ol>
    </div>
  );
}
