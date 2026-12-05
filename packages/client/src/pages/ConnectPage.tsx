import { QrScan } from "../components/remote/QrScan";
import { useMemo, useState, type FormEvent } from "react";
import {
  encodeHttpsJoinUrl,
  inviteJoinHref,
  isPrivateOrLocalHost,
  parsePortableInvite,
} from "@tableforge/shared";
import {
  getAllowLanHttp,
  getApiOrigin,
  setAllowLanHttp,
  setApiOrigin,
} from "../api";
import "./connect.css";

export type ConnectResult = { origin: string; code: string | null; href: string | null };

/**
 * Store-app / native home screen: paste an invite URL, portable tf1_ token, or host + code
 * before the WebView knows which Cloudflare tunnel (or LAN host) is live.
 */
export function ConnectPage(props: {
  onConnected: (r: ConnectResult) => void;
  onSkip?: () => void;
  onCharacters?: () => void;
  initialInvite?: string;
}) {
  const last = useMemo(() => getApiOrigin(), []);
  const [invite, setInvite] = useState(props.initialInvite ?? "");
  const [host, setHost] = useState(last.replace(/^https?:\/\//, "") || "");
  const [code, setCode] = useState("");
  const [lan, setLan] = useState(getAllowLanHttp());
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const apply = (origin: string, joinCode: string | null) => {
    setBusy(true);
    setErr("");
    try {
      const u = new URL(origin);
      if (u.protocol === "http:" && !isPrivateOrLocalHost(u.hostname) && !lan) {
        throw new Error("Turn on Local network to use plain HTTP, or use an https:// invite");
      }
      setAllowLanHttp(lan);
      setApiOrigin(origin);
      const href = joinCode ? encodeHttpsJoinUrl(joinCode, origin) : `${origin}/`;
      props.onConnected({ origin, code: joinCode, href });
    } catch (e: any) {
      setErr(e?.message || "Could not connect");
      setBusy(false);
    }
  };

  const [scan, setScan] = useState(false);
  const onScanned = (text: string) => {
    setScan(false);
    setInvite(text);
    try {
      const parsed = parsePortableInvite(text);
      if (parsed.origin) apply(parsed.origin, parsed.code);
    } catch (e: any) {
      setErr(e?.message || "That QR code isn't a Tableforge invite");
    }
  };

  const submitInvite = (e: FormEvent) => {
    e.preventDefault();
    try {
      const parsed = parsePortableInvite(invite);
      if (!parsed.origin) {
        if (!host.trim() && !last) throw new Error("This is only a table code — also enter the host / tunnel URL");
        const origin = host.trim()
          ? (host.trim().startsWith("http") ? host.trim() : lan || isPrivateOrLocalHost(host.trim().split(":")[0]!) ? `http://${host.trim()}` : `https://${host.trim()}`)
          : last;
        apply(origin.replace(/\/$/, ""), parsed.code);
        return;
      }
      apply(parsed.origin, parsed.code);
    } catch (e: any) {
      setErr(e?.message || "Unrecognized invite");
    }
  };

  const submitManual = (e: FormEvent) => {
    e.preventDefault();
    try {
      if (!host.trim()) throw new Error("Enter a host (e.g. xxx.trycloudflare.com or 10.x.x.x:8787)");
      const h = host.trim();
      const origin = h.startsWith("http")
        ? h.replace(/\/$/, "")
        : `${lan || isPrivateOrLocalHost(h.split("/")[0]!.split(":")[0]!) ? "http" : "https"}://${h.replace(/\/$/, "")}`;
      const c = code.trim().toUpperCase() || null;
      if (c) parsePortableInvite(c); // validate
      apply(origin, c);
    } catch (e: any) {
      setErr(e?.message || "Could not connect");
    }
  };

  const useLast = () => {
    if (!last) return;
    apply(last, code.trim().toUpperCase() || null);
  };

  return (
    <div className="connect-page">
      <div className="connect-hero">
        <div className="join-kicker">Tableforge</div>
        <h1>Connect to a table</h1>
        <p className="muted">
          Paste the invite your DM shared (HTTPS link or <code>tf1_…</code> token), or enter the tunnel host and join code.
        </p>
      </div>

      <div className="connect-card panel connect-scan">
        <button type="button" className="connect-scan-btn" data-testid="connect-scan" onClick={() => setScan(true)}>
          📷 Scan the DM's QR code
        </button>
        {scan && <QrScan onCode={onScanned} onClose={() => setScan(false)} />}
      </div>

      <form className="connect-card panel" onSubmit={submitInvite}>
        <label className="connect-label" htmlFor="tf-invite">
          Invite link or portable code
        </label>
        <textarea
          id="tf-invite"
          className="connect-invite"
          rows={3}
          placeholder="https://….trycloudflare.com/j/CODE   or   tf1_CODE_…"
          value={invite}
          onChange={(e) => setInvite(e.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <button type="submit" disabled={busy || !invite.trim()}>
          {busy ? "Connecting…" : "Connect with invite"}
        </button>
      </form>

      <form className="connect-card panel" onSubmit={submitManual}>
        <label className="connect-label" htmlFor="tf-host">
          Host
        </label>
        <input
          id="tf-host"
          value={host}
          onChange={(e) => setHost(e.target.value)}
          placeholder="random-words.trycloudflare.com"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <label className="connect-label" htmlFor="tf-code">
          Join code <span className="muted">(optional if the invite already has one)</span>
        </label>
        <input
          id="tf-code"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="AB23CD"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
        />
        <label className="connect-lan">
          <input
            type="checkbox"
            checked={lan}
            onChange={(e) => {
              setLan(e.target.checked);
              setAllowLanHttp(e.target.checked);
            }}
          />
          Local network (allow <code>http://10.x</code> / LAN)
        </label>
        <div className="connect-actions">
          <button type="submit" disabled={busy || !host.trim()}>
            {busy ? "Connecting…" : "Connect"}
          </button>
          {last && (
            <button type="button" className="secondary" disabled={busy} onClick={useLast}>
              Reuse last host
            </button>
          )}
          {props.onCharacters && (
            <button type="button" className="secondary" onClick={props.onCharacters} data-testid="connect-characters">
              My characters (offline)
            </button>
          )}
          {props.onSkip && (
            <button type="button" className="ghost" onClick={props.onSkip}>
              Continue without host
            </button>
          )}
        </div>
      </form>

      {err && <p className="error connect-err" role="alert">{err}</p>}
      <p className="muted connect-foot">
        Quick tunnel URLs change whenever the DM restarts remote play — ask for a fresh invite if connect fails.
        Camera QR: scan with your phone camera / share sheet (opens the HTTPS link); in-app barcode scan is optional.
      </p>
    </div>
  );
}

/** Resolve a pasted invite without mounting the full page (deep links). */
export function resolveConnectInput(raw: string): ConnectResult {
  const parsed = parsePortableInvite(raw);
  if (!parsed.origin) throw new Error("Invite has no host");
  setApiOrigin(parsed.origin);
  return { origin: parsed.origin, code: parsed.code, href: inviteJoinHref(parsed) };
}
