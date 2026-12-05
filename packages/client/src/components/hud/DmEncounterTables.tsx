import { useState } from "react";
import type { BattleMap, EncounterRow } from "@tableforge/shared";
import { api } from "../../api";

export function DmEncounterTables(props: {
  map: BattleMap;
  busy?: boolean;
  apply: (m: BattleMap) => void;
  run: <T>(fn: () => Promise<T>) => Promise<T | null | void>;
}) {
  const { map, busy, apply, run } = props;
  const [name, setName] = useState("Cellar wanderers");
  const [rowName, setRowName] = useState("Goblin");
  const [weight, setWeight] = useState(1);
  const [count, setCount] = useState(1);
  const [rows, setRows] = useState<EncounterRow[]>([]);
  const [last, setLast] = useState("");

  return (
    <div className="dm-build-strip dm-build-encounters" data-testid="dm-build-encounters">
      <span className="dm-build-lbl">Encounters</span>
      {(map.encounterTables ?? []).map((t) => (
        <button
          key={t.id}
          type="button"
          disabled={busy}
          title="Roll this table"
          onClick={() =>
            void run(async () => {
              const r = await api<{ map: BattleMap; row: EncounterRow; spawned: { name: string }[] }>(`/api/battlemaps/${map.id}/encounters/${t.id}/roll`, { method: "POST" });
              apply(r.map);
              setLast(`Rolled ${r.row.name}${r.spawned.length > 1 ? ` ×${r.spawned.length}` : ""}.`);
              return r.map;
            })
          }
        >
          Roll {t.name}
        </button>
      ))}
      <input className="dm-build-stage-name" value={name} maxLength={80} placeholder="Table name" aria-label="Encounter table name" onChange={(e) => setName(e.target.value)} />
      <input className="dm-build-stage-name" value={rowName} maxLength={80} placeholder="Creature" aria-label="Encounter row name" onChange={(e) => setRowName(e.target.value)} />
      <label className="dm-build-lbl">
        Weight
        <input className="dm-build-num" type="number" min={1} value={weight} onChange={(e) => setWeight(Number(e.target.value) || 1)} />
      </label>
      <label className="dm-build-lbl">
        Count
        <input className="dm-build-num" type="number" min={1} max={8} value={count} onChange={(e) => setCount(Number(e.target.value) || 1)} />
      </label>
      <button
        type="button"
        disabled={!rowName.trim()}
        onClick={() => {
          setRows((list) => [...list, { id: `row-${list.length + 1}`, name: rowName.trim(), weight, count }]);
          setRowName("");
        }}
      >
        Add row
      </button>
      {rows.map((r) => (
        <span key={r.id} className="dm-build-trigger-preview">
          {r.name} ({r.weight}){r.count && r.count > 1 ? ` ×${r.count}` : ""}
        </span>
      ))}
      <button
        type="button"
        disabled={busy || (!rows.length && !rowName.trim())}
        onClick={() =>
          void run(async () => {
            // A filled-in row that wasn't added yet still counts (the fields look like a row).
            const all = rowName.trim() ? [...rows, { id: `row-${rows.length + 1}`, name: rowName.trim(), weight, count }] : rows;
            const r = await api<{ map: BattleMap }>(`/api/battlemaps/${map.id}/encounters`, { method: "POST", body: JSON.stringify({ name: name.trim() || "Encounter table", rows: all }) });
            apply(r.map);
            setRows([]);
            setRowName("");
            setLast("Table saved. Click Roll to use it.");
            return r.map;
          })
        }
      >
        Save table
      </button>
      {last && <span className="dm-build-trigger-preview">{last}</span>}
    </div>
  );
}
