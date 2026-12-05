import { useEffect, useState } from "react";
import { api, getApiOrigin, getToken, setToken } from "../api";
import { LoginPage } from "./LoginPage";
import { offlineSheet } from "@tableforge/shared";
import { PENDING_IMPORT } from "../components/offline/store";
import { markHeroMade } from "../hasHero";

/** Bring an offline (phone) character into the campaign: full SRD payload first, then a minimal one if the DM's catalog differs. */
export async function importPendingCharacter(campaignId: string): Promise<string | null> {
  const code = localStorage.getItem(PENDING_IMPORT);
  if (!code) return null;
  try {
    const c = offlineSheet.decodeOfflineSheet(code);
    const full = offlineSheet.toHostCharacterPayload(c);
    try {
      await api(`/api/campaigns/${campaignId}/characters`, { method: "POST", body: JSON.stringify(full) });
    } catch {
      const { name, classSlug, level, maxHp, currentHp, ac, abilities, gold, inventory, offlineSheet: os } = full;
      await api(`/api/campaigns/${campaignId}/characters`, { method: "POST", body: JSON.stringify({ name, classSlug, level, maxHp, currentHp, ac, abilities, gold, inventory, offlineSheet: os }) });
    }
    localStorage.removeItem(PENDING_IMPORT);
    markHeroMade();
    return c.name;
  } catch {
    return null;
  }
}
import "../table-modes.css";
import "../components/table/table.css";

/**
 * Phone join flow from the QR code / short link (/j/CODE): shows which table you're
 * joining, signs you in (or creates an account), joins, and opens the Player screen.
 */
export function JoinPage(props: { code: string; onJoined: (campaign: any) => void; onCancel: () => void }) {
  const [preview, setPreview] = useState<{ campaignName: string; seats?: { characterId: string; heroName: string; playerName: string }[] } | null>(null);
  const [err, setErr] = useState("");
  const [authed, setAuthed] = useState(Boolean(getToken()));
  const [joining, setJoining] = useState(false);
  const [withAccount, setWithAccount] = useState(false);
  const [guestName, setGuestName] = useState("");

  async function joinAsGuest(e: React.SyntheticEvent, reclaimCharacterId?: string) {
    e.preventDefault();
    if (!reclaimCharacterId && !guestName.trim()) {
      setErr("Type your name, then join.");
      return;
    }
    setErr("");
    setJoining(true);
    try {
      const r = await api<{ token: string; campaign: any }>("/api/join/guest", { method: "POST", body: JSON.stringify({ code: props.code, displayName: guestName, reclaimCharacterId }) });
      setToken(r.token);
      await importPendingCharacter(r.campaign.id);
      props.onJoined(r.campaign);
    } catch (e: any) {
      setErr(e.message);
      setJoining(false);
    }
  }

  useEffect(() => {
    api<{ campaignName: string; seats?: { characterId: string; heroName: string; playerName: string }[] }>(`/api/join-preview/${encodeURIComponent(props.code)}`)
      .then(setPreview)
      .catch(() => setErr("This join code is invalid or has expired. Ask the DM for a fresh QR code."));
  }, [props.code]);

  useEffect(() => {
    if (!authed || !preview || joining) return;
    setJoining(true);
    api<{ campaign: any }>("/api/join", { method: "POST", body: JSON.stringify({ code: props.code }) })
      .then(async (r) => {
        await importPendingCharacter(r.campaign.id);
        props.onJoined(r.campaign);
      })
      .catch((e) => {
        setErr(e.message);
        setJoining(false);
      });
  }, [authed, preview]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="join-page">
      <div className="join-hero">
        <div className="join-kicker">You're invited to</div>
        <h1>{preview?.campaignName ?? (err ? "Join a table" : "…")}</h1>
        <div className="join-code-sm">Code {props.code}</div>
        {getApiOrigin() && getApiOrigin() !== window.location.origin && (
          <div className="muted join-host-hint" style={{ fontSize: "0.8rem", marginTop: "0.35rem" }}>
            via {getApiOrigin().replace(/^https?:\/\//, "")}
          </div>
        )}
      </div>
      {err && (
        <div className="panel">
          <p className="error">{err}</p>
          <button type="button" className="secondary" onClick={props.onCancel}>
            Go to Tableforge
          </button>
        </div>
      )}
      {!err && !authed && preview && !withAccount && (
        <form className="panel auth-card guest-join" onSubmit={(e) => void joinAsGuest(e)} data-testid="guest-join">
          {(preview.seats?.length ?? 0) > 0 && (
            <div className="guest-seats" data-testid="guest-seats">
              <p>Is this you? Sit back down:</p>
              {preview.seats!.map((seat) => (
                <button
                  key={seat.characterId}
                  type="button"
                  className="secondary"
                  disabled={joining}
                  onClick={(e) => void joinAsGuest(e, seat.characterId)}
                >
                  Sit back down as {seat.heroName}
                  {seat.playerName && seat.playerName !== seat.heroName ? ` (${seat.playerName})` : ""}
                </button>
              ))}
            </div>
          )}
          <label>
            Your name at the table
            <input value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="e.g. Sam" maxLength={40} autoFocus required />
          </label>
          <button type="submit" className="btn-primary join-primary" disabled={joining}>{joining ? "Sitting down…" : "Join as guest"}</button>
          <BringExistingCharacter />
          <p className="muted" style={{ fontSize: "0.85rem" }}>No email needed. Your seat stays on this phone.</p>
          <button type="button" className="secondary" onClick={() => setWithAccount(true)}>I have an account</button>
        </form>
      )}
      {!err && !authed && preview && withAccount && (
        <>
          <LoginPage onAuthed={() => setAuthed(true)} compact />
          <button type="button" className="secondary" onClick={() => setWithAccount(false)}>Join as guest instead</button>
        </>
      )}
      {!err && authed && <p className="join-wait">Taking your seat at the table…</p>}
    </div>
  );
}

function BringExistingCharacter() {
  const [open, setOpen] = useState(() => Boolean(typeof localStorage !== "undefined" && localStorage.getItem(PENDING_IMPORT)));
  const [pending, setPending] = useState(() => Boolean(typeof localStorage !== "undefined" && localStorage.getItem(PENDING_IMPORT)));
  if (!open) {
    return (
      <button type="button" className="secondary" data-testid="bring-character" onClick={() => setOpen(true)}>
        I already made a character
      </button>
    );
  }
  return (
    <div className="bring-character" data-testid="bring-character-open">
      {pending && (
        <p className="muted" data-testid="pending-character-chip">Character from this phone ✓</p>
      )}
      <label>
        Paste a character code
        <input
          placeholder="Starts with tfc1_…"
          onChange={(e) => {
            const v = e.target.value.trim();
            if (v.startsWith("tfc1_")) {
              localStorage.setItem(PENDING_IMPORT, v);
              setPending(true);
            }
          }}
        />
      </label>
    </div>
  );
}
