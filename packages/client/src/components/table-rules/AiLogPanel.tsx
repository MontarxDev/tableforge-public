import { useState } from "react";
import { useAiLog, type AiLogEntry } from "./useTableRules";
import "./table-rules.css";

const SOURCE = { dm_turn: "AI DM", dm_cue: "AI DM (cue)", referee: "Referee" } as Record<string, string>;

/** DM override: every AI ruling / world effect, newest first, with Undo and Overrule (desktop and phone). */
export function AiLogPanel(props: { campaignId: string; variant?: "panel" | "phone"; limit?: number }) {
  const log = useAiLog(props.campaignId, true);
  const list = log.entries.slice(0, props.limit ?? 12);
  return (
    <section className={`panel tr-panel tr-ailog ${props.variant ?? "panel"}`} aria-label="AI rulings">
      <header className="tr-head">
        <h3>AI rulings</h3>
        <span className="muted">Undo or overrule anything the AI changed</span>
      </header>
      {log.msg && <p className="tr-msg" role="status">{log.msg}</p>}
      {list.length === 0 && <p className="muted">Nothing yet. Each AI turn that changes the world shows up here.</p>}
      <ul className="tr-log">
        {list.map((e) => (
          <LogRow key={e.id} e={e} onUndo={(force) => log.undo(e.id, force)} onOverrule={(t, revert) => log.overrule(e.id, t, revert)} />
        ))}
      </ul>
    </section>
  );
}

function LogRow(props: { e: AiLogEntry; onUndo: (force?: boolean) => Promise<{ ok: boolean; conflicts?: number }>; onOverrule: (t: string, revert: boolean) => Promise<{ ok: boolean }> }) {
  const e = props.e;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [revert, setRevert] = useState(true);
  return (
    <li className={`tr-log-row st-${e.status}`}>
      <div className="tr-log-top">
        <span className="tr-src">{SOURCE[e.source] ?? e.source}</span>
        <b className="tr-log-title">{e.title}</b>
        <time className="muted">{new Date(e.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
      </div>
      <ul className="tr-log-sum">
        {e.summary.slice(0, 6).map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ul>
      {e.status === "applied" ? (
        <div className="tr-log-actions">
          <button type="button" className="secondary small" onClick={() => void props.onUndo()}>
            ↶ Undo
          </button>
          <button type="button" className="secondary small" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            ⚖ Overrule
          </button>
        </div>
      ) : (
        <p className="tr-log-status">{e.status === "reverted" ? "↶ Undone" : `⚖ Overruled: ${e.overrule}`}</p>
      )}
      {open && e.status === "applied" && (
        <form
          className="tr-overrule"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (text.trim()) void props.onOverrule(text, revert).then((r) => r.ok && setOpen(false));
          }}
        >
          <textarea value={text} onChange={(ev) => setText(ev.target.value)} placeholder="Your ruling, e.g. “The goblin dodges — no damage, but it's prone.”" rows={2} maxLength={600} aria-label="Your ruling" />
          <label className="tr-inline">
            <input type="checkbox" checked={revert} onChange={(ev) => setRevert(ev.target.checked)} /> Undo the AI's changes first
          </label>
          <button type="submit" disabled={!text.trim()}>
            Post ruling
          </button>
        </form>
      )}
    </li>
  );
}

/** Small Undo / Overrule controls under an AI message in the story (DM only). */
export function OverrideControls(props: { entry: AiLogEntry | undefined; onUndo: (id: string) => void; onOverrule: (id: string, text: string) => void }) {
  const e = props.entry;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  if (!e) return null;
  if (e.status !== "applied") return <span className="tr-ov-status">{e.status === "reverted" ? "↶ Undone by the DM" : `⚖ DM ruling: ${e.overrule}`}</span>;
  return (
    <span className="tr-ov">
      <button type="button" className="tr-ov-btn" onClick={() => props.onUndo(e.id)} title={e.summary.join("\n")}>
        ↶ Undo
      </button>
      <button type="button" className="tr-ov-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        ⚖ Overrule
      </button>
      {open && (
        <form
          className="tr-ov-form"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (text.trim()) {
              props.onOverrule(e.id, text);
              setOpen(false);
            }
          }}
        >
          <input value={text} onChange={(ev) => setText(ev.target.value)} placeholder="Your ruling…" aria-label="Your ruling" maxLength={600} autoFocus />
          <button type="submit" className="small" disabled={!text.trim()}>
            Post
          </button>
        </form>
      )}
    </span>
  );
}
