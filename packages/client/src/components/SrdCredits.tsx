import { useEffect, useState } from "react";
import { api } from "../api";
import { offlineSheet } from "@tableforge/shared";
import "../srd.css";

/** About / credits: CC-BY-4.0 attribution for the SRD rules content, shown verbatim. */
export function SrdCredits() {
  const [notices, setNotices] = useState<any[]>([]);
  useEffect(() => {
    api<{ notices: any[] }>("/api/catalogs/attribution")
      .then((r) => setNotices(r.notices))
      .catch(() => setNotices([]));
  }, []);
  return (
    <div className="panel srd-credits" aria-label="About and credits">
      <h3>About Tableforge</h3>
      <p>Rules content comes from the System Reference Documents, used under the Creative Commons Attribution 4.0 license.</p>
      <div style={{ marginTop: 8 }}>
        <strong>Offline character sheet: SRD 5.1</strong> (CC-BY-4.0)
        <p>{offlineSheet.SRD51_ATTRIBUTION}</p>
      </div>
      {notices.map((n) => (
        <div key={n.catalogId} style={{ marginTop: 8 }}>
          <strong>{n.displayName}</strong> ({n.license})
          {n.attribution && <p>{n.attribution}</p>}
          {(n.sources ?? []).map((s: any) => (
            <div key={s.url} className="srd-cite">
              {s.name}: <a href={s.url}>{s.url}</a>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
