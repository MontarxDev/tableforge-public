import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { useMicChunks } from "./useMicChunks";
import "./companion.css";

type Pub = { recording: boolean; consentNeeded: number; consentGiven: number; myConsent?: boolean; recap: string | null };

/** Player side: agree/withdraw, the always-visible recording light, and "use my phone mic" (best speaker accuracy). */
export function CompanionPlayerBar(props: { sessionId: string | null }) {
  const [st, setSt] = useState<Pub | null>(null);
  const [mic, setMic] = useState(false);
  const base = `/api/sessions/${props.sessionId}/companion`;
  const load = useCallback(async () => {
    if (props.sessionId) setSt(await api<Pub>(base).catch(() => null));
  }, [base, props.sessionId]);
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
  const m = useMicChunks(props.sessionId, { source: "phone", on: mic && !!st?.recording && !!st?.myConsent });
  if (!st) return null;
  // Don't ask for transcription consent until the DM actually opens companion listening.
  if (!st.recording && !st.myConsent) return null;
  const consent = (agree: boolean) => api(`${base}/consent`, { method: "POST", body: JSON.stringify({ agree }) }).then(() => (agree || setMic(false), load()));
  return (
    <div className={`companion-player ${st.recording ? "is-rec" : ""}`} data-testid="companion-player">
      {st.recording ? <span className="rec-dot">● The DM's companion is listening</span> : <span className="muted">DM companion: not listening</span>}
      {st.myConsent ? (
        <>
          <button onClick={() => consent(false)}>Stop / withdraw</button>
          {st.recording && (
            <label>
              <input type="checkbox" checked={mic} onChange={(e) => setMic(e.target.checked)} /> Use my mic
            </label>
          )}
        </>
      ) : (
        <button onClick={() => consent(true)}>I agree to be transcribed (stays on the DM's PC)</button>
      )}
      {m.error && <span className="error small">{m.error}</span>}
      {st.recap && (
        <details>
          <summary>Session recap</summary>
          <pre className="companion-recap">{st.recap}</pre>
        </details>
      )}
    </div>
  );
}
