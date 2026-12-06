import { useEffect, useState } from "react";
import { api } from "../../api";
import { markHeroMade } from "../../hasHero";

/** Phase 5.1: bring a hero along — Tableforge export, online sheet character JSON, plain sheet JSON, or a pregen. */
export function CharacterImport(props: { campaignId: string; onCreated: (ch: any) => void }) {
  const [pregens, setPregens] = useState<any[]>([]);
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ pregens: any[] }>("/api/pregens").then((r) => setPregens(r.pregens)).catch(() => {});
  }, []);
  async function importText(text: string) {
    setBusy(true);
    setMsg(null);
    try {
      const data = JSON.parse(text);
      const r = await api<{ character: any; warnings: string[]; source: string }>(`/api/campaigns/${props.campaignId}/characters/import`, { method: "POST", body: JSON.stringify({ data }) });
      setMsg({ text: `Imported ${r.character.name} (${r.source === "online-sheet" ? "online sheet" : r.source}).${r.warnings.length ? ` ${r.warnings.join(" ")}` : ""}` });
      markHeroMade();
      props.onCreated(r.character);
    } catch (e: any) {
      setMsg({ text: e.message ?? "Import failed", err: true });
    } finally {
      setBusy(false);
    }
  }
  async function pregen(id: string) {
    setBusy(true);
    try {
      const ch = await api(`/api/campaigns/${props.campaignId}/characters/pregen`, { method: "POST", body: JSON.stringify({ pregenId: id }) });
      markHeroMade();
      props.onCreated(ch);
    } catch (e: any) {
      setMsg({ text: e.message, err: true });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel util-import" data-testid="char-import" aria-label="Bring a character">
      <h3>Bring a hero</h3>
      <div className="util-row">
        <label className="secondary util-file">
          <input type="file" accept=".json,application/json" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void f.text().then(importText); }} />
          ⤒ Import JSON (Tableforge / D&amp;D Beyond)
        </label>
      </div>
      {pregens.length > 0 && (
        <div className="util-pregens">
          <small className="muted">Or grab a ready-made hero:</small>
          <div className="util-row">
            {pregens.map((p) => (
              <button key={p.id} type="button" className="secondary" disabled={busy} onClick={() => void pregen(p.id)} title={p.blurb}>
                {p.name} · {p.role}
              </button>
            ))}
          </div>
        </div>
      )}
      {msg && <p className={msg.err ? "error" : "muted"} role="status">{msg.text}</p>}
    </section>
  );
}
