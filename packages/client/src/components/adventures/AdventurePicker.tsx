import { useEffect, useState } from "react";
import type { AdventureSummary } from "@tableforge/shared";
import { api } from "../../api";
import "./adventures.css";

/** "Start an adventure" on campaign creation: your own story, or one of the ready-to-play starters. */
export function AdventurePicker({ value, onChange }: { value: string | null; onChange: (a: AdventureSummary | null) => void }) {
  const [list, setList] = useState<AdventureSummary[] | null>(null);
  useEffect(() => {
    api<{ adventures: AdventureSummary[] }>("/api/adventures")
      .then((r) => setList(r.adventures ?? []))
      .catch(() => setList([]));
  }, []);
  const levels = (a: AdventureSummary) => (a.levels[0] === a.levels[1] ? `Level ${a.levels[0]}` : `Levels ${a.levels[0]}–${a.levels[1]}`);
  return (
    <fieldset className="adv-picker">
      <legend>Start an adventure</legend>
      <div className="adv-grid" role="radiogroup" aria-label="Start an adventure">
        <button type="button" role="radio" aria-checked={!value} className={`adv-card adv-own${!value ? " on" : ""}`} onClick={() => onChange(null)}>
          <span className="adv-art adv-art-own" aria-hidden="true">✎</span>
          <span className="adv-body">
            <strong>Your own story</strong>
            <small>Start from a blank page — write an outline, or let the AI DM improvise.</small>
          </span>
        </button>
        {(list ?? []).map((a) => (
          <button key={a.id} type="button" role="radio" aria-checked={value === a.id} className={`adv-card${value === a.id ? " on" : ""}`} onClick={() => onChange(a)} title={a.pitch}>
            <span className="adv-art" style={{ backgroundImage: `url(${a.coverUrl})` }} aria-hidden="true">
              <span className="adv-badge">{levels(a)}</span>
            </span>
            <span className="adv-body">
              <strong>{a.title}</strong>
              <em>{a.tagline}</em>
              <small>
                {a.sessions} · {a.scenes} scenes · {a.maps} maps
              </small>
            </span>
          </button>
        ))}
        {list === null && <div className="muted adv-loading">Loading adventures…</div>}
      </div>
      {value && list && (
        <p className="adv-pitch" role="status">
          {list.find((a) => a.id === value)?.pitch}
        </p>
      )}
    </fieldset>
  );
}
