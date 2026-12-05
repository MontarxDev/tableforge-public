import { useMemo, useState } from "react";
import { COMBAT_LOG_FILTERS, combatLogEntry, filterCombatLog, type CombatLogEvent, type CombatLogFilter } from "@tableforge/shared";
import "./combat-log.css";

export function CombatLog(props: { events: CombatLogEvent[]; isDm?: boolean; showDc?: boolean; variant?: "panel" | "phone"; initiallyOpen?: string[] }) {
  const [filter, setFilter] = useState<CombatLogFilter>("all");
  const [open, setOpen] = useState<Record<string, boolean>>(() => Object.fromEntries((props.initiallyOpen ?? []).map((id) => [id, true])));
  const rows = useMemo(() => {
    const evs = filterCombatLog(props.events, filter);
    return evs
      .map((e) => combatLogEntry(e, { isDm: props.isDm, showDc: props.showDc }))
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .reverse();
  }, [props.events, props.isDm, props.showDc, filter]);
  const counts = useMemo(() => {
    const all = filterCombatLog(props.events, "all");
    const c: Record<CombatLogFilter, number> = { all: all.length, attack: 0, check: 0, save: 0, other: 0 };
    for (const e of all) {
      const row = combatLogEntry(e);
      if (row) c[row.category] += 1;
    }
    return c;
  }, [props.events]);

  return (
    <section className={`clog panel${props.variant === "phone" ? " phone" : ""}`} data-testid="combat-log" aria-label="Combat log">
      <header className="clog-head">
        <h3>Combat log</h3>
        {props.isDm && <span className="clog-dm" data-testid="combat-log-dm">DM view</span>}
      </header>
      <div className="clog-filters" role="tablist" aria-label="Filter rolls">
        {COMBAT_LOG_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={filter === f.id}
            className={filter === f.id ? "on" : "secondary"}
            data-testid={`clog-filter-${f.id}`}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
            {counts[f.id] ? <small>{counts[f.id]}</small> : null}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="clog-empty muted" data-testid="combat-log-empty">
          No rolls yet. Attacks, checks, and saves will collect here so you can look back over the fight.
        </p>
      ) : (
        <ol className="clog-list">
          {rows.map((r) => {
            const expanded = Boolean(open[r.id]);
            const tag = r.crit ? "Crit" : r.hit === true ? "Hit" : r.hit === false ? "Miss" : r.outcome === "success" ? "Success" : r.outcome === "failure" || r.outcome === "fail_by_5" ? "Fail" : null;
            return (
              <li key={r.id} className={`clog-row${r.hit === true || r.outcome === "success" ? " ok" : r.hit === false || r.outcome === "failure" || r.outcome === "fail_by_5" ? " fail" : ""}`}>
                <button type="button" className="clog-summary" data-testid="clog-row" aria-expanded={expanded} onClick={() => setOpen((s) => ({ ...s, [r.id]: !s[r.id] }))}>
                  <span className="clog-who">{r.who}</span>
                  <span className="clog-title">{r.title}</span>
                  {r.total != null && <strong className="clog-total">{r.total}</strong>}
                  {tag && <em className={`clog-tag ${tag.toLowerCase()}`}>{tag}</em>}
                </button>
                {expanded && (
                  <div className="clog-detail" data-testid="clog-detail">
                    <p>{r.text}</p>
                    {r.dice.length > 0 && (
                      <p className="clog-dice">
                        d20{r.mode && r.mode !== "normal" ? ` (${r.mode})` : ""}: {r.dice.join(", ")}
                        {r.kept != null && r.dice.length > 1 ? ` · kept ${r.kept}` : ""}
                        {r.dc != null ? ` vs DC ${r.dc}` : ""}
                      </p>
                    )}
                    {r.parts.length > 0 && (
                      <p className="clog-parts">
                        {r.parts.map((p) => `${p.label} ${p.value >= 0 ? "+" : ""}${p.value}`).join(" · ")}
                      </p>
                    )}
                    {r.modeReasons.length > 0 && <p className="clog-why">{r.modeReasons.join(" · ")}</p>}
                    {r.dmNote && (
                      <p className="clog-dm-note" data-testid="clog-dm-note">
                        DM: {r.dmNote}
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
