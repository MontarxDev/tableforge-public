import { useState } from "react";
import { type BattleMap } from "@tableforge/shared";
import { api } from "../../api";

/** Compact stage switcher on the Battle view so the DM can jump without leaving the table. */
export function DmStageBar(props: { map: BattleMap; onMap: (m: BattleMap) => void }) {
  const [busy, setBusy] = useState(false);
  const stages = props.map.stages ?? [];
  if (!stages.length) return null;
  const go = (id: string) => {
    setBusy(true);
    void api<{ map: BattleMap }>(`/api/battlemaps/${props.map.id}/stages/${id}/activate`, { method: "POST" })
      .then((r) => r.map && props.onMap(r.map))
      .finally(() => setBusy(false));
  };
  return (
    <div className="dm-stage-bar" data-testid="dm-stage-bar" role="toolbar" aria-label="Map stages">
      <span className="dm-build-lbl">Stage</span>
      {stages.map((s) => (
        <button key={s.id} type="button" className={`dm-build-theme${props.map.activeStageId === s.id ? " on" : ""}`} disabled={busy} onClick={() => go(s.id)}>
          {s.name}
        </button>
      ))}
    </div>
  );
}
