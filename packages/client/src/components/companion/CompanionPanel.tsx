import { useCallback, useEffect, useState } from "react";
import { apiUrl, api, getToken } from "../../api";
import { useMicChunks } from "./useMicChunks";
import "./companion.css";

type Nudge = { id: string; type: "secret" | "contradiction" | "rule" | "combat"; title: string; detail: string; canon?: string[]; houseRule?: boolean };
type State = {
  recording: boolean; consentNeeded: number; consentGiven: number; diarizer: boolean; recap: string | null; recapShared: boolean;
  speakers: Array<{ label: string; name: string; enrolled?: boolean }>; muted: string[]; nudges: Nudge[];
  pendingInitiative: Array<{ id: string; name: string; value: number }>; players: Array<{ userId: string; consent: boolean }>;
};
const TYPE_LABEL = { secret: "Secret", contradiction: "Continuity", rule: "Rule", combat: "Combat" } as const;

/**
 * DM Companion (DM only): the human DM runs the game, Tableforge listens locally and whispers
 * reminders here. Players never receive any of this (the server refuses them).
 */
export function CompanionPanel(props: { sessionId: string | null }) {
  const [st, setSt] = useState<State | null>(null);
  const [open, setOpen] = useState(false);
  const [roomMic, setRoomMic] = useState(false);
  const [typed, setTyped] = useState("");
  const [msg, setMsg] = useState("");
  const [lines, setLines] = useState<Array<{ id: string; speakerName: string; text: string; start: number }>>([]);
  const base = `/api/sessions/${props.sessionId}/companion`;
  const load = useCallback(async () => {
    if (!props.sessionId) return;
    try {
      setSt(await api<State>(base));
      if (open) setLines((await api<{ segments: any[] }>(`${base}/transcript`)).segments.slice(-30));
    } catch (e: any) {
      setMsg(e.message);
    }
  }, [base, props.sessionId, open]);
  useEffect(() => {
    void load();
    // Live push over the table stream; a slow safety poll covers a dropped connection.
    const onPush = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (!d?.sessionId || d.sessionId === props.sessionId) void load();
    };
    window.addEventListener("tf-companion", onPush);
    const t = setInterval(load, 30_000);
    return () => (window.removeEventListener("tf-companion", onPush), clearInterval(t));
  }, [load]);
  const mic = useMicChunks(props.sessionId, { source: "room", on: roomMic && !!st?.recording });
  const act = async (p: string, body: any) => {
    try {
      await api(`${base}${p}`, { method: "POST", body: JSON.stringify(body) });
      setMsg("");
      await load();
    } catch (e: any) {
      setMsg(e.message);
    }
  };
  const download = async (fmt: "md" | "txt") => {
    const token = getToken();
    const res = await fetch(apiUrl(`${base}/transcript?format=${fmt}`), { headers: token ? { authorization: `Bearer ${token}` } : {} });
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement("a"), { href: url, download: `transcript.${fmt}` });
    a.click();
    URL.revokeObjectURL(url);
  };
  if (!props.sessionId || !st) return null;
  const allAgreed = st.consentGiven >= st.consentNeeded;
  return (
    <section className="companion panel" data-testid="dm-companion">
      <header className="companion-head">
        <button className="link" onClick={() => setOpen(!open)}>🎧 DM Companion {st.nudges.length ? <span className="companion-badge">{st.nudges.length}</span> : null}</button>
        {st.recording ? <span className="rec-dot" title="Listening (everyone agreed)">● REC</span> : <span className="muted">off</span>}
      </header>
      {st.nudges.slice(-3).reverse().map((n) => (
        <article key={n.id} className={`nudge nudge-${n.type}`} data-testid="companion-nudge">
          <div className="nudge-title">
            <b>{TYPE_LABEL[n.type]}:</b> {n.title} {n.houseRule && <span className="pill">house rule</span>}
          </div>
          <div className="nudge-detail">{n.detail}</div>
          {n.canon?.length ? <blockquote className="nudge-canon">{n.canon.join(" · ")}</blockquote> : null}
          <div className="nudge-actions">
            <button onClick={() => act(`/nudges/${n.id}`, { action: "acted" })}>Used it</button>
            <button onClick={() => act(`/nudges/${n.id}`, { action: "dismiss" })}>Dismiss</button>
            <button onClick={() => act(`/nudges/${n.id}`, { action: "snooze", minutes: 10 })}>Snooze 10m</button>
            <button onClick={() => act("/mute", { type: n.type, muted: true })}>Mute {TYPE_LABEL[n.type].toLowerCase()}</button>
          </div>
        </article>
      ))}
      {st.pendingInitiative.map((p) => (
        <div key={p.id} className="nudge nudge-combat">
          Heard <b>{p.name}</b>: initiative <b>{p.value}</b>
          <div className="nudge-actions">
            <button onClick={() => act(`/initiative/${p.id}`, { accept: true })}>Add to tracker</button>
            <button onClick={() => act(`/initiative/${p.id}`, { accept: false })}>Ignore</button>
          </div>
        </div>
      ))}
      {open && (
        <div className="stack-gap">
          <p className="muted small">Everything stays on this PC. Players agree on their own screen; anyone can stop it at any time.</p>
          {!st.diarizer && (
            <p className="muted small">Speaker detection isn&apos;t set up on this PC yet. The steps are in the DM Companion setup guide (docs/dm-companion.md) on this computer.</p>
          )}
          <div>
            Consent: {st.consentGiven}/{st.consentNeeded} players
            {!st.recording ? (
              <button disabled={!allAgreed} onClick={() => act("/recording", { on: true })}>{allAgreed ? "Start listening" : "Waiting for players"}</button>
            ) : (
              <button onClick={() => (setRoomMic(false), act("/recording", { on: false }))}>Stop listening</button>
            )}
          </div>
          {st.recording && (
            <label>
              <input type="checkbox" checked={roomMic} onChange={(e) => setRoomMic(e.target.checked)} /> Use this device as the room mic{" "}
              {mic.error && <span className="error"> {mic.error}</span>}
            </label>
          )}
          <details>
            <summary>Speakers ({st.speakers.length})</summary>
            <p className="muted small">Name each voice once. Players' phone mics tag themselves automatically and are the most accurate.</p>
            {st.speakers.map((s) => (
              <div key={s.label}>
                <code>{s.label.startsWith("phone:") ? "phone" : s.label}</code>{" "}
                <input defaultValue={s.name} onBlur={(e) => e.target.value !== s.name && act("/speakers", { label: s.label, name: e.target.value })} /> {s.enrolled && "🎙"}
              </div>
            ))}
          </details>
          <details>
            <summary>Muted ({st.muted.length})</summary>
            {(["secret", "contradiction", "rule", "combat"] as const).map((t) => (
              <label key={t} style={{ marginRight: 8 }}>
                <input type="checkbox" checked={st.muted.includes(t)} onChange={(e) => act("/mute", { type: t, muted: e.target.checked })} /> {TYPE_LABEL[t]}
              </label>
            ))}
          </details>
          {st.recording && (
            <form onSubmit={(e) => (e.preventDefault(), typed.trim() && act("/segments", { text: typed, speakerLabel: "dm" }).then(() => setTyped("")))}>
              <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type what you said (no mic)…" />
            </form>
          )}
          <div className="companion-transcript">
            {lines.map((l) => (
              <div key={l.id}>
                <span className="muted">[{Math.floor(l.start / 60)}:{String(Math.floor(l.start % 60)).padStart(2, "0")}]</span> <b>{l.speakerName}:</b> {l.text}
              </div>
            ))}
          </div>
          <div className="nudge-actions">
            <button onClick={() => download("md")}>Transcript .md</button>
            <button onClick={() => download("txt")}>Transcript .txt</button>
            <button onClick={() => act("/recap", {})}>Build recap</button>
            {st.recap && <button onClick={() => act("/recap/share", { share: !st.recapShared })}>{st.recapShared ? "Unshare recap" : "Share recap with players"}</button>}
          </div>
          {st.recap && <pre className="companion-recap">{st.recap}</pre>}
        </div>
      )}
      {msg && <p className="error small">{msg}</p>}
    </section>
  );
}
