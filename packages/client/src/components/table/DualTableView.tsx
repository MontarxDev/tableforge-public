import type { ReactNode } from "react";
import type { TableCombatView, TableDisplay, TablePartyCard, TableRevealView } from "@tableforge/shared";
import "./dual-table.css";

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const hpWord = (s: string) => (s === "down" ? "Down" : s === "bloodied" ? "Bloodied" : "Healthy");

function fullscreen() {
  const el = document.documentElement;
  if (document.fullscreenElement) void document.exitFullscreen();
  else void el.requestFullscreen?.();
}

/** Read-only TV layout. It renders only the whitelist snapshot and has no game controls. */
export function DualTableView(props: {
  campaignName: string;
  live: boolean;
  party: TablePartyCard[];
  combat: TableCombatView | null;
  reveal: TableRevealView | null;
  map: ReactNode;
  cards?: { id: string; text: string }[];
}) {
  const fight = props.combat;
  const src = props.reveal?.imageUrl?.startsWith("/api/") ? props.reveal.imageUrl : null;
  return (
    <div className="dual-root" data-testid="dual-table">
      <header className="dual-head">
        <div>
          <p className="dual-kicker">Table</p>
          <h1 className="dual-title">{props.campaignName}</h1>
        </div>
        <div className="row" style={{ gap: 10, alignItems: "center" }}>
          <span className={`live-dot ${props.live ? "live" : "offline"}`}>{props.live ? "Live" : "Reconnecting"}</span>
          <button type="button" className="dual-fs" onClick={fullscreen}>
            Fullscreen
          </button>
        </div>
      </header>

      <div className="dual-main">
        <section className="dual-stage" aria-label="Battle map">
          {props.map ?? <p className="dual-empty">The map will appear here.</p>}
        </section>
        <aside className="dual-side">
          {props.reveal && (
            <section className="dual-card dual-reveal" aria-label="Shown on the table">
              <h2>{props.reveal.title}</h2>
              {src && <img src={src} alt="" />}
              {props.reveal.body && <p>{props.reveal.body}</p>}
            </section>
          )}
          <section className="dual-card" aria-label="Turn order">
            <h2>
              Turn order {fight ? <span>Round {fight.round}</span> : null}
            </h2>
            {!fight && <p className="dual-empty">No fight right now.</p>}
            {fight && (
              <ol className="dual-turns">
                {fight.combatants.map((c, i) => {
                  const on = i === fight.turnIndex;
                  return (
                    <li key={c.id} className={on ? "is-turn" : ""} aria-current={on ? "step" : undefined}>
                      {on ? <span className="dual-now">Now</span> : <span className="dual-init">{c.initiative}</span>}
                      <span className="dual-name">{c.name}</span>
                      <span className="dual-meta">
                        {c.isPc && c.maxHp != null ? (
                          <span className="dual-hp-num">
                            {c.hp}/{c.maxHp}
                          </span>
                        ) : (
                          <span className={`dual-status ${c.hpState}`}>{hpWord(c.hpState)}</span>
                        )}
                        {c.conditions.length > 0 ? ` · ${c.conditions.map(cap).join(", ")}` : ""}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </aside>
      </div>

      {(props.cards?.length ?? 0) > 0 && (
        <section className="dual-party" aria-label="Cards on the table">
          {props.cards!.map((c) => (
            <article key={c.id} className="dual-card">
              <h2>Card</h2>
              <p>{c.text}</p>
            </article>
          ))}
        </section>
      )}
      <section className="dual-party" aria-label="Party">
        {props.party.length === 0 && <p className="dual-empty">No adventurers yet.</p>}
        {props.party.map((p) => {
          const pct = p.maxHp > 0 ? Math.max(0, Math.min(100, (p.hp / p.maxHp) * 100)) : 0;
          return (
            <article key={p.id} className={`dual-pc ${p.status}`}>
              <div className="dual-portrait">{p.portraitUrl ? <img src={p.portraitUrl} alt="" /> : null}</div>
              <div>
                <div className="dual-pc-name">{p.name}</div>
                <div className="dual-pc-sub">
                  {cap(p.classSlug)} {p.level}
                </div>
                <div className="dual-bar" role="meter" aria-valuenow={p.hp} aria-valuemax={p.maxHp} aria-label={`${p.name} hit points`}>
                  <span style={{ width: `${pct}%` }} />
                </div>
                <div className="dual-hp-num">
                  {p.hp}/{p.maxHp} · {hpWord(p.status)}
                </div>
                {p.conditions.length > 0 && <div className="dual-cond">{p.conditions.map(cap).join(" · ")}</div>}
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}

export type { TableDisplay };

/** Opens the player-facing table in a browser tab, or a second AppImage window. */
export function OpenTableButton(props: { campaignId: string }) {
  return (
    <button
      type="button"
      className="secondary"
      data-testid="open-table-screen"
      title="Open a read-only table on a TV or another monitor"
      onClick={() => window.open(`/table/${props.campaignId}`, "tf-table")}
    >
      Open table screen
    </button>
  );
}
