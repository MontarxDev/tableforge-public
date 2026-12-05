import { useState } from "react";
import { describeUndo, type BattleMap, type MapTrigger, type UndoPlan } from "@tableforge/shared";
import { api } from "../../api";
import { undoNote } from "./ruleText";

type Fired = { id: string; name: string; usedElse: boolean };

/** Battle-view rule strip: run button rules, spring watched traps, and undo recent firings. */
export function DmTriggerBar(props: { map: BattleMap; onMap: (m: BattleMap) => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const live = (props.map.triggers ?? []).filter((t) => t.enabled !== false && !(t.once && (t.firedCount ?? 0) > 0));
  const buttons = live.filter((t) => t.when.type === "dm-button");
  const traps = new Map<string, MapTrigger>();
  for (const t of live) if (t.when.type === "trap" && !traps.has(t.when.tokenId)) traps.set(t.when.tokenId, t);
  const log = (props.map.triggerLog ?? []).slice(-3).reverse();
  if (!buttons.length && !traps.size && !log.length) return null;
  const post = (path: string, body?: unknown, undoName?: string) => {
    setBusy(true);
    void api<{ map: BattleMap; fired?: Fired[]; undone?: UndoPlan }>(`/api/battlemaps/${props.map.id}${path}`, { method: "POST", ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
      .then((r) => {
        if (r.map) props.onMap(r.map);
        if (undoName) setNote(undoNote(undoName, r.undone));
        else if (r.fired) setNote(r.fired.length ? `Fired: ${r.fired.map((f) => f.name + (f.usedElse ? " (else)" : "")).join(", ")}` : "Nothing fired.");
        else setNote(null);
      })
      .catch((e) => setNote(e?.message ?? "Could not run that rule"))
      .finally(() => setBusy(false));
  };
  const tokenName = (id: string) => props.map.tokens.find((t) => t.id === id)?.name ?? "trap";
  return (
    <div className="dm-trigger-bar" data-testid="dm-trigger-bar" role="toolbar" aria-label="Map rules">
      <span className="dm-build-lbl">Rules</span>
      {buttons.map((t) => (
        <button key={t.id} type="button" disabled={busy} onClick={() => post("/triggers/buttons", { label: t.when.type === "dm-button" ? t.when.label : t.name })}>
          {t.when.type === "dm-button" ? t.when.label : t.name}
        </button>
      ))}
      {[...traps.keys()].map((tokenId) => (
        <button key={tokenId} type="button" disabled={busy} title={`Rule: ${traps.get(tokenId)!.name}`} onClick={() => post("/triggers/events", { type: "trap", tokenId })}>
          Spring {tokenName(tokenId)}
        </button>
      ))}
      {log.map((l) => {
        const what = describeUndo(props.map, l.id);
        return (
          <button key={l.id} type="button" disabled={busy} className="dm-trigger-undo" title={`Undo just this firing: ${what}`} aria-label={`Undo ${l.name}: ${what}`} onClick={() => post(`/triggers/log/${l.id}/undo`, undefined, l.name)}>
            Undo {l.name}
            {l.usedElse ? " (else)" : ""}
          </button>
        );
      })}
      {note && (
        <span className="dm-build-trigger-preview" role="status">
          {note}
        </span>
      )}
    </div>
  );
}
