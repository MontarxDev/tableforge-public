import { useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { encodePortableInvite } from "@tableforge/shared";
import { api } from "../../api";

/** QR code as a crisp SVG path, generated locally (no external service). */
export function QrCode(props: { value: string; size?: number; label?: string }) {
  const { d, n } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(props.value);
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4},${r + 4}h1v1h-1z`;
    return { d, n };
  }, [props.value]);
  const size = props.size ?? 168;
  return (
    <svg className="qr" width={size} height={size} viewBox={`0 0 ${n + 8} ${n + 8}`} role="img" aria-label={props.label ?? `QR code for ${props.value}`} shapeRendering="crispEdges">
      <rect width={n + 8} height={n + 8} rx="2" fill="#fbf4e6" />
      <path d={d} fill="#1a1410" />
    </svg>
  );
}

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** Join link a phone on the same network can open (swaps localhost for the host's LAN IP). */
export function useJoinUrl(code: string | null) {
  const [origin, setOrigin] = useState(() => window.location.origin);
  const [remoteOn, setRemoteOn] = useState(false);
  useEffect(() => {
    // Remote play on: the HTTPS tunnel link works everywhere (and turns on the phone mic).
    let remote = false;
    api<{ on: boolean; url: string | null }>("/api/remote/public")
      .then((r) => {
        if (r.on && r.url) {
          remote = true;
          setRemoteOn(true);
          setOrigin(r.url);
        }
      })
      .catch(() => {});
    if (!LOCAL.test(window.location.hostname)) return;
    api<{ addresses: string[] }>("/api/lan-info")
      .then((r) => {
        if (r.addresses[0] && !remote) setOrigin(`${window.location.protocol}//${r.addresses[0]}${window.location.port ? `:${window.location.port}` : ""}`);
      })
      .catch(() => {});
  }, []);
  if (!code) return { url: null as string | null, origin, remoteOn };
  return { url: `${origin}/j/${code}`, origin, remoteOn };
}

/** Host/table-screen card: scan to join from a phone, or type the short link. */
export function JoinCard(props: { campaignId: string; isDm: boolean; joinCode?: string | null; variant?: "panel" | "tv"; tight?: boolean }) {
  const [code, setCode] = useState<string | null>(props.joinCode ?? null);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (code || !props.isDm) return;
    api<{ code: string }>(`/api/campaigns/${props.campaignId}/join-code/current`, { method: "POST" })
      .then((r) => setCode(r.code))
      .catch((e) => setErr(e.message));
  }, [code, props.isDm, props.campaignId]);
  const { url, origin, remoteOn } = useJoinUrl(code);
  const short = url?.replace(/^https?:\/\//, "");
  const portable = code && remoteOn ? (() => { try { return encodePortableInvite(code, origin); } catch { return null; } })() : null;
  if (!props.isDm && !code) return null;

  const copyPortable = async () => {
    if (!portable) return;
    try {
      await navigator.clipboard.writeText(portable);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className={`join-card ${props.variant === "tv" ? "tv" : "panel"}${props.tight ? " tight" : ""}`}>
      <div className="join-card-text">
        <div className="join-kicker">Join from your phone</div>
        {code ? <div className="join-code" aria-label={`Join code ${code.split("").join(" ")}`}>{code}</div> : <div className="muted">{err || "Making a join code…"}</div>}
        {short && <div className="join-link">{short}</div>}
        {portable && (
          <div className="join-portable">
            <code className="join-portable-token" title={portable}>{portable}</code>
            <button type="button" className="secondary join-portable-btn" onClick={copyPortable}>
              {copied ? "Copied ✓" : "Copy portable invite"}
            </button>
          </div>
        )}
        <div className="join-hint">
          {remoteOn
            ? "Scan the QR (HTTPS), or send the portable invite to the store app."
            : `Scan with your phone camera → type your name → make or pick a hero.${code && short ? ` Or open ${short} and type code ${code}.` : ""}`}
        </div>
      </div>
      {url && <QrCode value={url} size={props.variant === "tv" ? (props.tight ? 104 : 188) : 132} label={`Scan to join: ${short}`} />}
    </div>
  );
}
