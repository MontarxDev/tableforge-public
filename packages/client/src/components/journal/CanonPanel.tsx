import { useCallback, useEffect, useState } from "react";
import { CANON_KINDS, type CanonEntry, type CanonKind } from "@tableforge/shared";
import { api } from "../../api";

const LABEL: Record<CanonKind, string> = {
  reward: "Rewards & promises",
  quest: "Quests",
  combat: "Fights",
  npc: "People",
  secret: "Discovered",
  item: "Items",
  place: "Places",
  handout: "Handouts",
  note: "Notes",
};

/**
 * DM-only canon ledger (Phase 2.1): what the engine recorded as true — promised rewards, fight
 * outcomes, who the party met, what they discovered. The AI DM reads it every turn and recaps are
 * built from it, so fixing a fact here fixes what the DM remembers.
 */
export function CanonPanel(props: { campaignId: string; sessionId: string | null; version?: number; defaultOpen?: boolean }) {
  const [entries, setEntries] = useState<CanonEntry[]>([]);
  const [open, setOpen] = useState(Boolean(props.defaultOpen));
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ text: "", status: "" });
  const [adding, setAdding] = useState(false);
  const [add, setAdd] = useState<{ kind: CanonKind; text: string; visibility: "table" | "dm" }>({ kind: "note", text: "", visibility: "table" });
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    try {
      const r = await api<{ entries: CanonEntry[] }>(`/api/campaigns/${props.campaignId}/canon`);
      setEntries(r.entries ?? []);
    } catch (e: any) {
      setMsg(e.message);
    }
  }, [props.campaignId]);
  useEffect(() => {
    if (open || props.defaultOpen) void load();
  }, [open, props.defaultOpen, load, props.version, props.sessionId]);

  async function save(id: string) {
    try {
      await api(`/api/campaigns/${props.campaignId}/canon/${id}`, { method: "PATCH", body: JSON.stringify({ text: draft.text, status: draft.status || null }) });
      setEditing(null);
      await load();
    } catch (e: any) {
      setMsg(e.message);
    }
  }
  async function toggleVisibility(e: CanonEntry) {
    await api(`/api/campaigns/${props.campaignId}/canon/${e.id}`, { method: "PATCH", body: JSON.stringify({ visibility: e.visibility === "dm" ? "table" : "dm" }) }).catch((err) => setMsg(err.message));
    await load();
  }
  async function remove(e: CanonEntry) {
    if (!window.confirm(`Strike this from canon?\n\n${e.text}`)) return;
    await api(`/api/campaigns/${props.campaignId}/canon/${e.id}`, { method: "DELETE" }).catch((err) => setMsg(err.message));
    await load();
  }
  async function create() {
    if (!add.text.trim()) return;
    try {
      await api(`/api/campaigns/${props.campaignId}/canon`, { method: "POST", body: JSON.stringify({ ...add, sessionId: props.sessionId }) });
      setAdd({ kind: "note", text: "", visibility: "table" });
      setAdding(false);
      await load();
    } catch (e: any) {
      setMsg(e.message);
    }
  }

  return (
    <details className="panel canon-panel" open={open} onToggle={(ev) => setOpen((ev.target as HTMLDetailsElement).open)}>
      <summary>
        <span>Canon ledger</span> <small className="muted">{open ? `${entries.length} facts` : "what the DM remembers"}</small>
      </summary>
      <p className="muted canon-help">Recorded by the engine from play. The AI DM reads this every turn and recaps are built from it — fix a fact here and the story follows.</p>
      <div className="row canon-actions">
        <button type="button" className="secondary small" onClick={() => void load()}>
          Refresh
        </button>
        <button type="button" className="small" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
          {adding ? "Cancel" : "+ Fact"}
        </button>
      </div>
      {adding && (
        <div className="canon-add">
          <select value={add.kind} onChange={(e) => setAdd((a) => ({ ...a, kind: e.target.value as CanonKind }))} aria-label="Kind">
            {CANON_KINDS.map((k) => (
              <option key={k} value={k}>
                {LABEL[k]}
              </option>
            ))}
          </select>
          <textarea value={add.text} rows={2} maxLength={400} placeholder="e.g. Marta promised 25 gp for Wendel's safe return" onChange={(e) => setAdd((a) => ({ ...a, text: e.target.value }))} aria-label="Fact" />
          <label className="small">
            <input type="checkbox" checked={add.visibility === "dm"} onChange={(e) => setAdd((a) => ({ ...a, visibility: e.target.checked ? "dm" : "table" }))} /> DM only (never in recaps)
          </label>
          <button type="button" className="small" onClick={() => void create()} disabled={!add.text.trim()}>
            Add to canon
          </button>
        </div>
      )}
      {msg && (
        <p className="muted small" role="status">
          {msg}
        </p>
      )}
      {open &&
        CANON_KINDS.map((k) => {
          const list = entries.filter((e) => e.kind === k);
          if (!list.length) return null;
          return (
            <section key={k} className="canon-group">
              <h4>{LABEL[k]}</h4>
              <ul>
                {list.map((e) => (
                  <li key={e.id} className={`canon-item${e.visibility === "dm" ? " dm" : ""}`}>
                    {editing === e.id ? (
                      <div className="canon-edit">
                        <textarea value={draft.text} rows={3} maxLength={400} onChange={(ev) => setDraft((d) => ({ ...d, text: ev.target.value }))} aria-label="Fact text" />
                        <input value={draft.status} maxLength={40} placeholder="status (promised, paid, active…)" onChange={(ev) => setDraft((d) => ({ ...d, status: ev.target.value }))} aria-label="Status" />
                        <div className="row">
                          <button type="button" className="small" onClick={() => void save(e.id)}>
                            Save
                          </button>
                          <button type="button" className="secondary small" onClick={() => setEditing(null)}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <span className="canon-text">
                          {e.status && <em className={`canon-status s-${e.status}`}>{e.status}</em>} {e.text}
                          {e.visibility === "dm" && <em className="canon-dm"> · DM only</em>}
                          {e.dmEdited && <em className="canon-dm"> · edited</em>}
                        </span>
                        <span className="canon-tools">
                          <button type="button" className="secondary small" onClick={() => (setEditing(e.id), setDraft({ text: e.text, status: e.status ?? "" }))} title="Correct this fact">
                            Edit
                          </button>
                          <button type="button" className="secondary small" onClick={() => void toggleVisibility(e)} title={e.visibility === "dm" ? "Make it table knowledge" : "Hide from players/recaps"}>
                            {e.visibility === "dm" ? "Show" : "Hide"}
                          </button>
                          <button type="button" className="secondary small" onClick={() => void remove(e)} aria-label="Strike from canon" title="Strike from canon">
                            ✕
                          </button>
                        </span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      {open && !entries.length && <p className="muted small">Nothing recorded yet — promises, fights, NPCs and discoveries appear here as you play.</p>}
    </details>
  );
}
