import { useEffect, useState } from "react";
import { api } from "../../api";
import type { RecapView } from "./RecapOverlay";
import "./journal.css";

type Beat = RecapView["beats"][number];

/**
 * DM review of the "Previously on…" recap before it plays: fix a beat's wording, retitle,
 * drop a beat, then play it on every table screen. Drafts are invisible to players.
 */
export function RecapEditor(props: { recap: RecapView & { status?: string }; onChange: (r: RecapView) => void; onClose?: () => void }) {
  const r = props.recap;
  const [title, setTitle] = useState(r.title);
  const [beats, setBeats] = useState<Beat[]>(r.beats);
  const [busy, setBusy] = useState<"" | "save" | "play">("");
  const [msg, setMsg] = useState("");
  useEffect(() => {
    setTitle(r.title);
    setBeats(r.beats);
  }, [r.sessionId, r.title, r.beats]);
  const dirty = title !== r.title || JSON.stringify(beats) !== JSON.stringify(r.beats);
  const draft = r.status === "draft";

  async function save(): Promise<RecapView | null> {
    if (!dirty) return r;
    const res = await api<{ recap: RecapView }>(`/api/sessions/${r.sessionId}/recap`, { method: "PUT", body: JSON.stringify({ title, beats }) });
    props.onChange(res.recap);
    return res.recap;
  }
  async function run(kind: "save" | "play") {
    setBusy(kind);
    setMsg("");
    try {
      await save();
      if (kind === "play") {
        const res = await api<{ recap: RecapView }>(`/api/sessions/${r.sessionId}/recap/play`, { method: "POST" });
        props.onChange(res.recap);
        setMsg("Playing on the table screens.");
        props.onClose?.();
      } else setMsg("Saved.");
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  const setBeat = (i: number, patch: Partial<Beat>) => setBeats((bs) => bs.map((b, k) => (k === i ? { ...b, ...patch } : b)));

  return (
    <section className="recap-edit" aria-label="Review recap">
      <div className="recap-edit-head">
        <span className="recap-kicker">Previously on… {draft ? <em className="recap-draft">Draft · only you can see this</em> : <em className="recap-draft live">Published</em>}</span>
        <input className="recap-edit-title" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Recap title" maxLength={120} />
      </div>
      {(r as any).audit && ((r as any).audit.dropped?.length > 0 || (r as any).audit.added?.length > 0) && (
        <details className="recap-audit">
          <summary className="muted">
            Honesty check: {(r as any).audit.dropped?.length ?? 0} beat(s) removed, {(r as any).audit.added?.length ?? 0} canon fact(s) added
          </summary>
          <ul>
            {((r as any).audit.dropped ?? []).map((d: any, i: number) => (
              <li key={`d${i}`}>
                <strong>Removed</strong> “{d.text || d.title}” — {d.reason}
              </li>
            ))}
            {((r as any).audit.added ?? []).map((t: string, i: number) => (
              <li key={`a${i}`}>
                <strong>Added from canon</strong> “{t}”
              </li>
            ))}
          </ul>
        </details>
      )}
      <ol className="recap-edit-beats">
        {beats.map((b, i) => (
          <li key={i}>
            {b.artUrl ? <img src={b.artUrl} alt="" loading="lazy" /> : <span className="recap-edit-noart" aria-hidden>❦</span>}
            <div className="recap-edit-fields">
              <input value={b.title} onChange={(e) => setBeat(i, { title: e.target.value })} aria-label={`Beat ${i + 1} title`} maxLength={80} />
              <textarea value={b.text} rows={3} onChange={(e) => setBeat(i, { text: e.target.value })} aria-label={`Beat ${i + 1} text`} maxLength={600} />
            </div>
            <button type="button" className="secondary small recap-edit-x" disabled={beats.length <= 1} onClick={() => setBeats((bs) => bs.filter((_, k) => k !== i))} aria-label={`Remove beat ${i + 1}`} title="Remove this beat">
              ✕
            </button>
          </li>
        ))}
      </ol>
      <div className="row recap-edit-actions">
        <button type="button" className="small" disabled={!!busy} onClick={() => void run("play")}>
          {busy === "play" ? "Starting…" : "▶ Play on table"}
        </button>
        <button type="button" className="secondary small" disabled={!!busy || !dirty} onClick={() => void run("save")}>
          {busy === "save" ? "Saving…" : "Save"}
        </button>
        {dirty && (
          <button type="button" className="secondary small" disabled={!!busy} onClick={() => (setTitle(r.title), setBeats(r.beats))}>
            Undo edits
          </button>
        )}
        {props.onClose && !draft && (
          <button type="button" className="secondary small" onClick={props.onClose}>
            Done
          </button>
        )}
        {msg && <span className="muted small" role="status">{msg}</span>}
      </div>
    </section>
  );
}
