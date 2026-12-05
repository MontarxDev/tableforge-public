import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { installPlaytestLogger, setPlaytestLogTarget } from "./playtest-logger";
import "./companion.css";

type St = { on: boolean; consentNeeded: number; consentGiven: number; myConsent?: boolean; canAddNotes: boolean; dir?: string | null; lastSync?: { at: string; ok: boolean; detail: string } | null; sync?: string };

/**
 * Debug / playtest capture: consent, the DEBUG CAPTURE banner on every screen, Mark moment, and
 * notes after the session. The DM gets the on/off switch once everyone agreed.
 */
export function PlaytestBar(props: { sessionId: string | null; isDm: boolean; surface?: "full" | "player" | "table" }) {
  const [st, setSt] = useState<St | null>(null);
  const [playtestMode, setPlaytestMode] = useState(false);
  const [note, setNote] = useState("");
  const [marking, setMarking] = useState(false);
  const [notes, setNotes] = useState("");
  const [msg, setMsg] = useState("");
  const base = `/api/sessions/${props.sessionId}/playtest`;
  const load = useCallback(async () => {
    if (!props.sessionId) return;
    const s = await api<St>(base).catch(() => null);
    setSt(s);
    setPlaytestLogTarget(s?.on ? props.sessionId : null);
  }, [base, props.sessionId]);
  useEffect(() => {
    api<{ playtest?: boolean }>("/api/health").then((r) => setPlaytestMode(Boolean(r.playtest))).catch(() => {});
    installPlaytestLogger();
    void load();
    const onPush = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (!d?.sessionId || d.sessionId === props.sessionId) void load();
    };
    window.addEventListener("tf-playtest", onPush);
    const t = setInterval(load, 30_000);
    return () => (window.removeEventListener("tf-playtest", onPush), clearInterval(t));
  }, [load, props.sessionId]);
  const post = async (p: string, body: any, ok?: string) => {
    try {
      await api(`${base}${p}`, { method: "POST", body: JSON.stringify(body) });
      setMsg(ok ?? "");
      await load();
    } catch (e: any) {
      setMsg(e.message);
    }
  };
  if (!st) return null;
  const all = st.consentGiven >= st.consentNeeded;
  // Hidden unless a capture is already running, or the host is in playtest mode (TF_PLAYTEST=1).
  if (!st.on && !playtestMode) return null;
  // Hide the debug-capture chrome on table/player views unless a capture is running
  // (the banner stays up while recording). The DM can arm it from a collapsed control on the full view.
  if (!st.on && !(props.isDm && props.surface === "full")) return null;
  if (!st.on && props.isDm && props.surface === "full") {
    return (
      <details className="playtest-arm" data-testid="playtest-arm">
        <summary>Playtest capture</summary>
        <div className="playtest-row">
          <span className="muted small">Debug capture: {st.consentGiven}/{st.consentNeeded} agreed</span>
          <button disabled={!all} onClick={() => post("/capture", { on: true })}>{all ? "Start debug capture" : "Waiting for players"}</button>
        </div>
      </details>
    );
  }
  return (
    <div className={`playtest-bar ${st.on ? "is-on" : ""}`} data-testid="playtest-bar">
      {st.on && <strong className="playtest-banner" role="status">⚠ DEBUG CAPTURE — audio, logs and model calls are being saved for testing</strong>}
      <div className="playtest-row">
        {st.on ? (
          marking ? (
            <form onSubmit={(e) => (e.preventDefault(), post("/mark", { note, clientAt: new Date().toISOString() }, "Marked ✓").then(() => (setNote(""), setMarking(false))))}>
              <input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="What happened? (optional)" />
              <button type="submit">Save mark</button>
            </form>
          ) : (
            <button className="playtest-mark" onClick={() => setMarking(true)}>⚑ Mark moment</button>
          )
        ) : null}
        {!props.isDm &&
          (st.myConsent ? (
            <button onClick={() => post("/consent", { agree: false })}>{st.on ? "Stop debug capture" : "Withdraw debug consent"}</button>
          ) : (
            <button onClick={() => post("/consent", { agree: true })}>Allow debug capture (playtest)</button>
          ))}
        {props.isDm && (
          <>
            <span className="muted small">Debug capture: {st.consentGiven}/{st.consentNeeded} agreed</span>
            {st.on ? <button onClick={() => post("/capture", { on: false })}>Stop debug capture</button> : <button disabled={!all} onClick={() => post("/capture", { on: true })}>{all ? "Start debug capture" : "Waiting for players"}</button>}
            {st.dir && <span className="muted small" title={st.dir}>📁 {st.dir.split("/").slice(-1)[0]}{st.lastSync ? (st.lastSync.ok ? " · synced" : " · sync failed") : ""}</span>}
          </>
        )}
      </div>
      {!st.on && st.canAddNotes && (
        <details>
          <summary>Playtest notes</summary>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} placeholder="What felt off, what was fun, bugs you saw…" />
          <button disabled={!notes.trim()} onClick={() => post("/notes", { text: notes }, "Thanks! Notes saved.").then(() => setNotes(""))}>Send notes</button>
        </details>
      )}
      {msg && <span className="small">{msg}</span>}
    </div>
  );
}
