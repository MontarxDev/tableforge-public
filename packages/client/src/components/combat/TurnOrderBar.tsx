import { Icon } from "../ui/Icon";
import { useEffect, useState } from "react";
import { api } from "../../api";
import { CombatantArt } from "../CombatPanel";
import { groupTurnOrder, type BarEntry } from "./turnOrderModel";
import { SurpriseScreen } from "./SurpriseScreen";
import "./turn-order.css";

/** Linked hover between the bar and the battle map (map listens for "tf:hover-combatant"). */
export const hoverCombatant = (id: string | null) => window.dispatchEvent(new CustomEvent("tf:hover-combatant", { detail: { id } }));

const GLYPH: Record<BarEntry["side"], string> = { pc: "★", ally: "✚", enemy: "✖", neutral: "●", unknown: "?" };

/**
 * tactical-RPG-style turn order bar, visible to everyone (players get the public state: hidden foes are
 * stripped server-side, and a hidden foe's turn shows a "?" token). DM gets turn controls.
 */
export function TurnOrderBar(props: { combat: any; isDm: boolean; myId?: string | null; compact?: boolean; onChange?: (s: any) => void }) {
  const { combat, isDm } = props;
  const [open, setOpen] = useState<string | null>(null);
  const [hot, setHot] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [surprise, setSurprise] = useState(false);
  useEffect(() => {
    const on = (e: any) => setHot(e.detail?.id ?? null);
    window.addEventListener("tf:hover-combatant", on);
    return () => window.removeEventListener("tf:hover-combatant", on);
  }, []);
  if (!combat || combat.status !== "active" || !combat.combatants?.length) return null;
  const view = groupTurnOrder(combat, { partyBlock: Boolean(combat.partyBlock), expanded: open });
  const act = async (path: string, body: any = {}) => {
    setErr("");
    try {
      const s = await api(`/api/combat/${combat.id}/${path}`, { method: "POST", body: JSON.stringify(body) });
      props.onChange?.(s);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <section className={`tob${props.compact ? " tob-compact" : ""}`} data-testid="turn-order-bar" aria-label="Turn order">
      <div className="tob-round" aria-live="polite">
        <span>Round</span>
        <strong data-testid="tob-round">{combat.round}</strong>
      </div>
      <ol className="tob-list">
        {view.items.map((it) =>
          it.kind === "divider" ? (
            <li key={it.key} className="tob-divider" aria-hidden="true" />
          ) : (
            <li
              key={it.key}
              className={`tob-tok side-${it.side}${it.current ? " is-current" : ""}${it.done ? " is-done" : ""}${it.next ? " is-next" : ""}${it.down ? " is-down" : ""}${it.block ? ` block-${it.block}` : ""}${hot && it.ids.includes(hot) ? " is-hot" : ""}${it.mine ? " is-mine" : ""}`}
              data-testid={`tob-${it.key}`}
              onMouseEnter={() => hoverCombatant(it.ids[0] ?? null)}
              onMouseLeave={() => hoverCombatant(null)}
              onClick={() => it.count > 1 && setOpen(open === it.group ? null : it.group)}
              title={`${it.label}${it.initiative != null ? ` — initiative ${it.initiative}` : ""}${it.conditions.length ? ` — ${it.conditions.join(", ")}` : ""}`}
            >
              <span className="tob-art">
                {it.side === "unknown" ? <span className="tob-q">?</span> : <CombatantArt url={it.art} isPc={it.side === "pc"} name={it.label} />}
                <span className="tob-glyph" aria-label={it.side}>{GLYPH[it.side]}</span>
                {it.count > 1 && <span className="tob-count">×{it.count}</span>}
                {it.delayed && <span className="tob-badge" title="Delayed">⏳</span>}
                {it.readied && <span className="tob-badge" title={`Readied: ${it.readied}`}><Icon name="lightning" title="Readied" /></span>}
              </span>
              <span className="tob-name">{it.label}</span>
              {it.hpPct != null && (
                <span className="tob-hp" aria-label={`${it.hpText}`}>
                  <span style={{ width: `${it.hpPct}%` }} />
                </span>
              )}
              {it.hpText && <span className="tob-hp-text">{it.hpText}</span>}
              {it.conditions.includes("surprised") && <span className="tob-surprised" data-testid="tob-surprised" title="Surprised: can't move, act or react on its first turn"><Icon name="lightning" /> Surprised</span>}
              {it.conditions.filter((c) => c !== "surprised").length > 0 && <span className="tob-conds">{it.conditions.filter((c) => c !== "surprised").slice(0, 3).map((c) => c.slice(0, 3)).join(" ")}</span>}
              {it.next && <span className="tob-nextchip">Next</span>}
            </li>
          ),
        )}
      </ol>
      <p className="tob-now" data-testid="tob-now">
        {view.currentLabel ? <>Now: <strong>{view.currentLabel}</strong></> : "Now: ?"}
        {view.nextLabel && <> · Next: {view.nextLabel}</>}
      </p>
      {isDm && (
        <div className="tob-dm" role="group" aria-label="Turn controls">
          <button type="button" className="secondary" onClick={() => void act("prev")} data-testid="tob-prev">◀ Prev</button>
          <button type="button" onClick={() => void act("next")} data-testid="tob-next">Next turn ▶</button>
          <button type="button" className="secondary" onClick={() => void act("delay")} title="Current creature waits until after the next one">Delay</button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              const cur = combat.combatants[combat.turnIndex];
              const note = cur && window.prompt(`${cur.name} readies… (trigger and action)`, "");
              if (cur && note) void act("ready", { combatantId: cur.id, note });
            }}
          >
            Ready
          </button>
          <label className="tob-toggle" title="House rule (tactical-mode): PCs with the same initiative share a turn. Off = 5e RAW.">
            <input type="checkbox" checked={Boolean(combat.partyBlock)} onChange={(e) => void act("settings", { partyBlock: e.target.checked })} /> Party block
          </label>
          {combat.round <= 1 && (
            <button type="button" className="secondary" onClick={() => setSurprise(!surprise)} data-testid="tob-surprise" aria-expanded={surprise}>
              Surprise…
            </button>
          )}
        </div>
      )}
      {isDm && surprise && <SurpriseScreen combat={combat} onChange={props.onChange} onClose={() => setSurprise(false)} />}
      {err && <p className="error">{err}</p>}
    </section>
  );
}
