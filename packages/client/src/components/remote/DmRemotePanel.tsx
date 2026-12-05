import { useCallback, useEffect, useState } from "react";
import { encodePortableInvite, encodeTableforgeScheme } from "@tableforge/shared";
import { api } from "../../api";
import { QrCode } from "../table/JoinCard";
import "./remote.css";

type Status = {
  state: "off" | "starting" | "on" | "error";
  phase?: "idle" | "building" | "connecting";
  mode: "quick" | "named";
  url: string | null;
  error: string | null;
  installed: boolean;
  version: string | null;
  namedConfigured: boolean;
  viaRemote: boolean;
  log: string[];
  install: Array<{ os: string; cmd: string }>;
  client: { built: boolean; stale: boolean; building: boolean };
};

/** DM: "Remote play" — a Cloudflare tunnel so friends outside the Wi-Fi can join over HTTPS. */
export function DmRemotePanel(props: { campaignId: string; onStatus: (m: string, isErr?: boolean) => void }) {
  const [st, setSt] = useState<Status | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [mode, setMode] = useState<"quick" | "named">("quick");

  const load = useCallback(() => api<Status>("/api/remote").then(setSt).catch((e) => props.onStatus(e.message, true)), []);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!st) return;
    const t = setTimeout(load, st.state === "starting" ? 900 : 10_000);
    return () => clearTimeout(t);
  }, [st, load]);
  useEffect(() => {
    if (st?.state !== "on" || code) return;
    api<{ code: string }>(`/api/campaigns/${props.campaignId}/join-code/current`, { method: "POST" }).then((r) => setCode(r.code)).catch(() => {});
  }, [st?.state, code, props.campaignId]);

  const on = st?.state === "on" || st?.state === "starting";
  const toggle = async () => {
    if (!st) return;
    setBusy(true);
    try {
      const next = await api<Status>(on ? "/api/remote/stop" : "/api/remote/start", { method: "POST", body: JSON.stringify({ mode }) });
      setSt(next);
      if (on) props.onStatus("Remote play is off. The public link no longer works.");
    } catch (e: any) {
      props.onStatus(e.message, true);
    } finally {
      setBusy(false);
    }
  };
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      props.onStatus("Copy didn't work here; select the link and copy it.", true);
    }
  };
  const rotate = async () => {
    try {
      const r = await api<{ code: string }>(`/api/campaigns/${props.campaignId}/join-code/rotate`, { method: "POST" });
      setCode(r.code);
      props.onStatus(`New join code ${r.code}. Old links and codes stop working.`);
    } catch (e: any) {
      props.onStatus(e.message, true);
    }
  };

  if (!st) return <div className="rp muted">Checking remote play…</div>;
  const invite = st.url && code ? `${st.url}/j/${code}` : null;
  const portable = st.url && code ? (() => { try { return encodePortableInvite(code, st.url); } catch { return null; } })() : null;
  const scheme = st.url && code ? (() => { try { return encodeTableforgeScheme(code, st.url); } catch { return null; } })() : null;
  const phase = st.state === "starting" ? (st.phase === "building" || st.client?.building ? "Preparing the player app (first time takes about a minute)…" : "Opening a secure tunnel…") : null;
  return (
    <div className={`rp rp-${st.state}`}>
      <div className="rp-head">
        <span className="rp-globe" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm6.9 6h-2.9a15.7 15.7 0 0 0-1.4-3.6A8 8 0 0 1 18.9 8ZM12 4c.8 1.1 1.5 2.5 1.9 4h-3.8c.4-1.5 1.1-2.9 1.9-4ZM4.3 14a8.2 8.2 0 0 1 0-4h3.3a16.5 16.5 0 0 0 0 4H4.3Zm.8 2H8c.3 1.3.8 2.5 1.4 3.6A8 8 0 0 1 5.1 16ZM8 8H5.1a8 8 0 0 1 4.3-3.6C8.8 5.5 8.3 6.7 8 8Zm4 12c-.8-1.1-1.5-2.5-1.9-4h3.8c-.4 1.5-1.1 2.9-1.9 4Zm2.3-6H9.7a14.7 14.7 0 0 1 0-4h4.6a14.7 14.7 0 0 1 0 4Zm.3 5.6c.6-1.1 1.1-2.3 1.4-3.6h2.9a8 8 0 0 1-4.3 3.6Zm1.8-5.6a16.5 16.5 0 0 0 0-4h3.3a8.2 8.2 0 0 1 0 4h-3.3Z" /></svg>
        </span>
        <span className="rp-title">
          <strong>Remote play</strong>
          <small className="muted">
            {st.state === "on" ? "Friends anywhere can join over HTTPS" : st.state === "starting" ? "Starting…" : "Only this Wi-Fi can reach the table"}
          </small>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Remote play"
          className={`rp-switch${on ? " on" : ""}`}
          disabled={busy || !st.installed || (st.viaRemote && !on)}
          onClick={toggle}
        >
          <span />
        </button>
      </div>

      {!st.installed && (
        <div className="rp-install">
          <strong>Install cloudflared to play from anywhere</strong>
          <p className="muted">It's free and needs no account for a quick link. Then press Check again.</p>
          <ul>
            {(st.install ?? []).map((i) => (
              <li key={i.os}>
                <span>{i.os}</span>
                <code>{i.cmd}</code>
              </li>
            ))}
          </ul>
          <button type="button" className="secondary" onClick={load}>
            Check again
          </button>
        </div>
      )}

      {st.installed && st.namedConfigured && !on && (
        <div className="rp-mode" role="radiogroup" aria-label="Tunnel">
          <label><input type="radio" name="rp-mode" checked={mode === "quick"} onChange={() => setMode("quick")} /> Quick link (new each time)</label>
          <label><input type="radio" name="rp-mode" checked={mode === "named"} onChange={() => setMode("named")} /> My domain</label>
        </div>
      )}

      {st.viaRemote && !on && <p className="rp-note">You're connected through remote play. Turn it on from the host computer.</p>}
      {phase && (
        <p className="rp-phase" role="status">
          <span className="rp-spinner" aria-hidden="true" /> {phase}
        </p>
      )}
      {st.state === "error" && st.error && <p className="error rp-err" role="alert">{st.error}</p>}

      {st.state === "on" && st.url && (
        <div className="rp-live">
          <div className="rp-qr">{invite ? <QrCode value={invite} size={148} label={`Scan to join from anywhere: ${invite}`} /> : <div className="rp-qr-wait" />}</div>
          <div className="rp-share">
            <span className="rp-kicker">Invite link</span>
            <code className="rp-url" title={invite ?? st.url}>{(invite ?? st.url).replace(/^https:\/\//, "")}</code>
            <div className="rp-actions">
              <button type="button" onClick={() => copy(invite ?? st.url!, "link")}>{copied === "link" ? "Copied ✓" : "Copy link"}</button>
              <button type="button" className="secondary" onClick={() => copy(`Join my Tableforge table: ${invite ?? st.url}${code ? ` (code ${code})` : ""}`, "invite")}>
                {copied === "invite" ? "Copied ✓" : "Copy invite"}
              </button>
              {portable && (
                <button type="button" className="secondary" onClick={() => copy(portable, "portable")} title={scheme ?? portable}>
                  {copied === "portable" ? "Copied ✓" : "Copy portable invite"}
                </button>
              )}
              <button type="button" className="ghost" onClick={rotate} title="Retire the current code and links">New code</button>
            </div>
            {portable && (
              <code className="rp-url rp-portable" title={portable}>{portable}</code>
            )}
            <small className="muted">
              Code <b>{code ?? "…"}</b> · players sign in, then land on their sheet. Works in the room too: HTTPS turns on push-to-talk on phones.
              Store apps: paste the portable invite or open the HTTPS link.
            </small>
          </div>
        </div>
      )}
      {(st.state === "on" || st.state === "error") && (st.log?.length ?? 0) > 0 && (
        <details className="rp-log">
          <summary>Tunnel details{st.version ? ` · cloudflared ${st.version}` : ""}</summary>
          <pre>{(st.log ?? []).slice(-6).join("\n")}</pre>
        </details>
      )}
      <p className="muted rp-foot">
        Through the link, players can only join, sign in and play. Backups, imports and other DM tools refuse anyone but the DM; new campaigns can only be made here.
      </p>
    </div>
  );
}
