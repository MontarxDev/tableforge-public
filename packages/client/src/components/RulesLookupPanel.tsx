import { useState } from "react";
import { api } from "../api";
import "../srd.css";

type Hit = { cite: string; section: string; text: string };
type Kind = "rules" | "monster" | "spell" | "item";

/** Rules-as-written search over the campaign's SRD (same index the AI DM uses), plus monster/spell/item lookup. */
export function RulesLookupPanel(props: { catalogId: string }) {
  const [kind, setKind] = useState<Kind>("rules");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [ents, setEnts] = useState<any[]>([]);
  const [open, setOpen] = useState<any | null>(null);
  const [err, setErr] = useState("");

  async function search(e?: React.FormEvent) {
    e?.preventDefault();
    if (!q.trim()) return;
    setErr("");
    setOpen(null);
    try {
      if (kind === "rules") {
        const r = await api<{ results: Hit[] }>(`/api/catalogs/${props.catalogId}/rules/search?q=${encodeURIComponent(q)}&limit=5`);
        setHits(r.results);
        setEnts([]);
      } else {
        const type = kind === "monster" ? "monster" : kind === "spell" ? "spell" : "item";
        const r = await api<{ entities: any[] }>(
          `/api/catalogs/${props.catalogId}/entities?entityType=${type}&q=${encodeURIComponent(q)}&limit=8`,
        );
        setEnts(r.entities);
        setHits([]);
      }
    } catch (e: any) {
      setErr(e.message);
    }
  }

  return (
    <details className="panel">
      <summary>Rules lookup (SRD)</summary>
      <form onSubmit={search} className="srd-grid" style={{ marginTop: 8 }}>
        <select className="tf-select" value={kind} onChange={(e) => setKind(e.target.value as Kind)} aria-label="Lookup type">
          <option value="rules">Rules</option>
          <option value="monster">Monsters</option>
          <option value="spell">Spells</option>
          <option value="item">Items</option>
        </select>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="grapple, opportunity attack, goblin…" />
        <button type="submit" className="secondary">
          Search
        </button>
      </form>
      {err && <p className="error">{err}</p>}
      {hits.map((h) => (
        <div key={h.cite} style={{ marginTop: 8 }}>
          <div className="srd-cite">{h.cite}</div>
          <div className="srd-text">{h.text}</div>
        </div>
      ))}
      {ents.length > 0 && !open && (
        <ul className="srd-list" style={{ marginTop: 8 }}>
          {ents.map((e) => (
            <li key={e.slug}>
              <button type="button" className="secondary" onClick={() => setOpen(e)}>
                {e.name}
                {e.entityType === "monster" ? ` — CR ${e.data.cr}, AC ${e.data.ac}, HP ${e.data.hp}` : ""}
                {e.entityType === "spell" ? ` — ${e.data.level === 0 ? "cantrip" : `level ${e.data.level}`} ${e.data.school}` : ""}
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <div style={{ marginTop: 8 }}>
          <button type="button" className="secondary" onClick={() => setOpen(null)}>
            ← Back
          </button>
          <h4>{open.name}</h4>
          <div className="srd-text">{(open.textMarkdown ?? JSON.stringify(open.data, null, 2)).replace(/^#+ /gm, "").replace(/\*\*?/g, "")}</div>
          {open.data.source && (
            <div className="srd-cite">
              {open.data.source}
              {open.data.page ? ` p.${open.data.page}` : ""}
            </div>
          )}
        </div>
      )}
    </details>
  );
}
