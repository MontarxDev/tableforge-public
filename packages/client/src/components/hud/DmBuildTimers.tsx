import { useEffect, useRef, useState } from "react";
import { formatTimer, type BattleMap, type MapTimer, type MapTimerKind } from "@tableforge/shared";
import { api } from "../../api";

export function DmBuildTimers(props: {
  map: BattleMap;
  busy?: boolean;
  apply: (m: BattleMap) => void;
  run: <T>(fn: () => Promise<T>) => Promise<T | null | void>;
}) {
  const { map, busy, apply, run } = props;
  const [name, setName] = useState("Ceiling collapse");
  const [kind, setKind] = useState<MapTimerKind>("rounds");
  const [duration, setDuration] = useState(3);

  const act = (path: string, method = "POST", body?: unknown) =>
    void run(async () => {
      const r = await api<{ map: BattleMap }>(`/api/battlemaps/${map.id}${path}`, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      apply(r.map);
      return r.map;
    });

  return (
    <div className="dm-build-strip dm-build-timers" data-testid="dm-build-timers">
      <span className="dm-build-lbl">Timers</span>
      {(map.timers ?? []).map((t) => (
        <span key={t.id} className="dm-build-timer-chip">
          <span className="dm-build-trigger-preview">
            {t.name}: {formatTimer(t)}
            {t.running ? " · running" : t.expired ? " · done" : ""}
            {t.visible === false ? " · hidden" : ""}
          </span>
          {t.running ? (
            <button type="button" disabled={busy} onClick={() => act(`/timers/${t.id}/pause`)}>
              Pause
            </button>
          ) : (
            <button type="button" disabled={busy || t.expired} onClick={() => act(`/timers/${t.id}/start`)}>
              Start
            </button>
          )}
          {t.kind === "rounds" && t.running && (
            <button type="button" disabled={busy} onClick={() => act("/timers/tick", "POST", { type: "round" })}>
              Tick
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => act(`/timers/${t.id}`, "DELETE")}>
            Remove
          </button>
        </span>
      ))}
      <input className="dm-build-stage-name" value={name} maxLength={80} placeholder="Timer name" aria-label="Timer name" onChange={(e) => setName(e.target.value)} />
      <button type="button" className={`dm-build-theme${kind === "rounds" ? " on" : ""}`} onClick={() => setKind("rounds")}>
        Rounds
      </button>
      <button type="button" className={`dm-build-theme${kind === "realtime" ? " on" : ""}`} onClick={() => setKind("realtime")}>
        Seconds
      </button>
      <label className="dm-build-lbl">
        {kind === "rounds" ? "Rounds" : "Seconds"}
        <input className="dm-build-num" type="number" min={1} max={kind === "rounds" ? 99 : 3600} value={duration} onChange={(e) => setDuration(Number(e.target.value) || 1)} />
      </label>
      <button type="button" disabled={busy || !name.trim()} onClick={() => act("/timers", "POST", { name: name.trim(), kind, duration })}>
        Add timer
      </button>
    </div>
  );
}

export function MapTimerClock(props: { map: BattleMap }) {
  const timers = props.map.timers ?? [];
  const [now, setNow] = useState(Date.now());
  const live = timers.some((t) => t.running && t.kind === "realtime");
  const fn = useRef(() => setNow(Date.now()));
  fn.current = () => setNow(Date.now());
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => fn.current(), 1000);
    return () => clearInterval(id);
  }, [live]);
  if (!timers.length) return null;
  return (
    <div className="dm-timer-clock" data-testid="dm-timer-clock" role="status" aria-live="polite">
      {timers.map((t) => {
        const left = remainingNow(t, now);
        return (
          <span key={t.id} className={`dm-timer-clock-item${t.expired || left <= 0 ? " done" : ""}`}>
            <span className="dm-build-lbl">{t.name}</span>
            <strong>{formatTimer({ kind: t.kind, remaining: left, expired: t.expired || left <= 0 })}</strong>
          </span>
        );
      })}
    </div>
  );
}

function remainingNow(t: MapTimer, now: number) {
  if (t.expired) return 0;
  if (t.kind === "realtime" && t.running && t.deadline != null) return Math.max(0, Math.ceil((t.deadline - now) / 1000));
  return Math.max(0, t.remaining);
}
