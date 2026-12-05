import { useEffect, useMemo, useState } from "react";
import { formatPurse, resolvePortraitUrl } from "@tableforge/shared";
import { api } from "../api";
import type { RollView } from "./DiceOverlay";
import { SpellbookSheet } from "./spellbook/SpellbookSheet";
import { hasSpellbook } from "./PlayerTabs";
import { DmGrowthPanel } from "./growth/DmGrowthPanel";
import { DmEconomyPanel } from "./economy/DmEconomyPanel";
import { DmHandoutComposer } from "./handouts/DmHandoutComposer";
import { DmBackupsPanel } from "./backups/DmBackupsPanel";
import { DmRemotePanel } from "./remote/DmRemotePanel";

function groupItemsByCategory(items: any[]) {
  const groups = new Map<string, any[]>();
  for (const it of items) {
    const cat = String(it.data?.category ?? it.category ?? "other");
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat)!.push(it);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function dedupeCharacters(chars: any[]) {
  const seen = new Set<string>();
  const out: any[] = [];
  for (const ch of chars) {
    if (!ch?.id || seen.has(ch.id)) continue;
    seen.add(ch.id);
    out.push(ch);
  }
  return out;
}

/**
 * DM tools: party sheets, secret give/take, conditions, whispers, growth, handouts, shops & loot,
 * remote play and backups. DM-only: renders nothing for anyone else (the host refuses every
 * endpoint behind it for non-DMs too; see host/tests/dm-tools-access.test.ts).
 */
export function DmPartyPanel(props: { isDm: boolean } & DmPartyProps) {
  if (!props.isDm) return null;
  return <DmPartyTools {...props} />;
}

type DmPartyProps = {
  campaignId?: string;
  sessionId: string | null;
  characters: any[];
  catalogItems: any[];
  catalogConditions: any[];
  onRefresh: () => void;
  onRoll?: (roll: RollView) => void;
};

function DmPartyTools(props: DmPartyProps) {
  const characters = useMemo(() => dedupeCharacters(props.characters), [props.characters]);
  const itemGroups = useMemo(() => groupItemsByCategory(props.catalogItems), [props.catalogItems]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [itemSlug, setItemSlug] = useState("");
  const [condSlug, setCondSlug] = useState("poisoned");
  const [whisper, setWhisper] = useState("");
  const [secret, setSecret] = useState(true);
  const [secretStatus, setSecretStatus] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [bookFor, setBookFor] = useState<any | null>(null);
  const [members, setMembers] = useState<{ userId: string; displayName: string; role: string; guest: boolean }[]>([]);
  const [reassignTo, setReassignTo] = useState("");

  useEffect(() => {
    if (!msg) return;
    const t = window.setTimeout(() => setMsg(""), 3200);
    return () => window.clearTimeout(t);
  }, [msg]);
  useEffect(() => {
    if (!props.campaignId) return;
    api<{ members: { userId: string; displayName: string; role: string; guest: boolean }[] }>(`/api/campaigns/${props.campaignId}/members`)
      .then((r) => setMembers(r.members ?? []))
      .catch(() => setMembers([]));
  }, [props.campaignId, props.characters]);

  const selected = useMemo(
    () => characters.find((c) => c.id === selectedId) ?? characters[0] ?? null,
    [characters, selectedId],
  );

  async function giveTake(action: "give" | "take") {
    if (!selected || !itemSlug) return;
    setErr("");
    setMsg("");
    try {
      await api(`/api/characters/${selected.id}/inventory`, {
        method: "POST",
        body: JSON.stringify({
          action,
          slug: itemSlug,
          qty: 1,
          sessionId: props.sessionId,
          secret,
        }),
      });
      setMsg(`${action === "give" ? "Gave" : "Took"} ${itemSlug}`);
      props.onRefresh();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function gold(delta: number) {
    if (!selected) return;
    setErr("");
    setMsg("");
    try {
      await api(`/api/characters/${selected.id}/gold`, {
        method: "POST",
        body: JSON.stringify({ delta, sessionId: props.sessionId, secret }),
      });
      setMsg(`Gold ${delta >= 0 ? "+" : ""}${delta} gp`);
      props.onRefresh();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function condition(action: "add" | "remove") {
    if (!selected || !condSlug) return;
    setErr("");
    setMsg("");
    try {
      const res = await api<{ sheet: any; roll?: RollView | null }>(
        `/api/characters/${selected.id}/conditions`,
        {
          method: "POST",
          body: JSON.stringify({
            action,
            slug: condSlug,
            rollExpr: action === "add" ? "1d20" : undefined,
            sessionId: props.sessionId,
            secret: action === "add" ? secretStatus : undefined,
          }),
        },
      );
      if (res.roll && typeof res.roll.total === "number") {
        props.onRoll?.(res.roll);
        setMsg(
          `${action === "add" ? "Applied" : "Removed"} ${condSlug}` +
            (action === "add" ? ` · d20 → ${res.roll.total}` : ""),
        );
      } else {
        setMsg(`${action === "add" ? "Applied" : "Removed"} ${condSlug}`);
      }
      props.onRefresh();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function sendWhisper() {
    if (!selected || !props.sessionId || !whisper.trim()) return;
    setErr("");
    setMsg("");
    try {
      await api(`/api/sessions/${props.sessionId}/whisper`, {
        method: "POST",
        body: JSON.stringify({ toUserId: selected.ownerUserId, text: whisper.trim() }),
      });
      setWhisper("");
      setMsg("Whisper sent");
      props.onRefresh();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  if (!characters.length) {
    return (
      <div className="panel dm-party-panel">
        <h3>DM tools</h3>
        <p className="muted">No characters at the table yet.</p>
        {msg && <p className="muted dm-status">{msg}</p>}
        {err && <p className="error">{err}</p>}
        {/* Invite friends before anyone has made a hero. */}
        {props.campaignId && (
          <>
            <h3 style={{ marginTop: "1rem" }}>Play from anywhere</h3>
            <DmRemotePanel campaignId={props.campaignId} onStatus={(m, isErr) => (isErr ? (setErr(m), setMsg("")) : (setMsg(m), setErr("")))} />
            <h3 style={{ marginTop: "1rem" }}>Backups & campaign file</h3>
            <DmBackupsPanel campaignId={props.campaignId} onStatus={(m, isErr) => (isErr ? (setErr(m), setMsg("")) : (setMsg(m), setErr("")))} />
          </>
        )}
      </div>
    );
  }

  return (
    <div className="panel dm-party-panel">
      <h3>DM tools</h3>
      <p className="muted" style={{ fontSize: "0.85rem" }}>
        See party sheets, give/take items or gold (secret for thieves), apply conditions, whisper one player.
      </p>
      <div className="party-portrait-row" aria-label="Party portraits">
        {characters.map((ch) => {
          const url = resolvePortraitUrl({
            portraitUrl: ch.sheet?.portraitUrl,
            speciesSlug: ch.sheet?.speciesSlug,
            raceSlug: ch.sheet?.raceSlug,
            classSlug: ch.sheet?.classSlug,
          });
          const active = (selected?.id ?? "") === ch.id;
          return (
            <button
              key={ch.id}
              type="button"
              className={`party-portrait-chip ${active ? "active" : ""}`}
              title={ch.name}
              onClick={() => setSelectedId(ch.id)}
            >
              <img
                src={url}
                alt=""
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = "none";
                  (e.target as HTMLImageElement).nextElementSibling?.classList.remove("hidden");
                }}
              />
              <span className="party-portrait-initial hidden">{(ch.name || "?").charAt(0)}</span>
              <span className="party-portrait-name">{ch.name}</span>
            </button>
          );
        })}
      </div>
      <label>
        Character
        <select
          className="tf-select"
          value={selected?.id ?? ""}
          onChange={(e) => setSelectedId(e.target.value)}
        >
          {characters.map((ch) => (
            <option key={ch.id} value={ch.id}>
              {ch.name} · L{ch.sheet?.level ?? 1}{ch.sheet?.pendingLevels ? `→${(ch.sheet.level ?? 1) + ch.sheet.pendingLevels}` : ""} · HP {ch.sheet?.currentHp}/{ch.sheet?.maxHp} · {formatPurse(ch.sheet?.coins ?? { gp: ch.sheet?.gold ?? 0 })}
              {(ch.sheet?.conditions?.length ?? 0) > 0 ? ` · [${ch.sheet.conditions.join(", ")}]` : ""}
            </option>
          ))}
        </select>
      </label>
      {selected && members.length > 0 && (
        <div className="reassign-seat" data-testid="reassign-seat">
          <label>
            Reassign seat
            <select className="tf-select" value={reassignTo} onChange={(e) => setReassignTo(e.target.value)}>
              <option value="">Give {selected.name} to…</option>
              {members.filter((m) => m.userId !== selected.ownerUserId).map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.displayName}{m.guest ? " (guest)" : ""}{m.role === "dm" ? " · DM" : ""}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="secondary"
            disabled={!reassignTo || !props.campaignId}
            onClick={async () => {
              if (!props.campaignId || !reassignTo || !selected) return;
              setErr("");
              setMsg("");
              try {
                await api(`/api/campaigns/${props.campaignId}/characters/${selected.id}/reassign`, { method: "POST", body: JSON.stringify({ toUserId: reassignTo }) });
                setMsg(`Seat moved to ${members.find((m) => m.userId === reassignTo)?.displayName ?? "that player"}`);
                setReassignTo("");
                props.onRefresh();
              } catch (e: any) {
                setErr(e.message);
              }
            }}
          >
            Reassign seat
          </button>
        </div>
      )}
      {props.campaignId && (
        <DmGrowthPanel
          campaignId={props.campaignId}
          sessionId={props.sessionId}
          selected={selected}
          party={characters}
          onRefresh={props.onRefresh}
          onStatus={(m, isErr) => (isErr ? (setErr(m), setMsg("")) : (setMsg(m), setErr("")))}
        />
      )}
      {selected && hasSpellbook(selected.sheet) && (
        <button type="button" className="secondary" style={{ marginBottom: 8 }} onClick={() => setBookFor(selected)}>
          View {selected.name}'s spellbook
        </button>
      )}
      {bookFor && (
        <SpellbookSheet
          open
          readOnly
          onClose={() => setBookFor(null)}
          characterId={bookFor.id}
          catalogId={bookFor.catalogId ?? bookFor.sheet?.catalogId}
          sessionId={props.sessionId}
        />
      )}
      {selected && (
        <div style={{ fontSize: "0.9rem", marginBottom: 8 }}>
          <div className="muted">Purse: {formatPurse(selected.sheet?.coins ?? { gp: selected.sheet?.gold ?? 0 }, { empty: "empty" })} · Pack</div>
          <ul style={{ margin: "0.25rem 0 0.5rem", paddingLeft: "1.1rem" }}>
            {(selected.sheet?.inventory ?? []).map((it: any) => (
              <li key={it.slug}>
                {it.name} ×{it.qty}
              </li>
            ))}
            {(selected.sheet?.inventory ?? []).length === 0 && <li className="muted">Empty</li>}
          </ul>
        </div>
      )}
      <label className="check-row">
        <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} />
        <span>Secret give/take (hidden from History for players)</span>
      </label>
      <label>
        Item
        <select className="tf-select" value={itemSlug} onChange={(e) => setItemSlug(e.target.value)}>
          <option value="">Choose…</option>
          {itemGroups.map(([cat, items]) => (
            <optgroup key={cat} label={cat}>
              {items.map((it) => (
                <option key={it.slug} value={it.slug}>
                  {it.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <div className="dm-action-row">
        <button type="button" onClick={() => giveTake("give")} disabled={!itemSlug}>
          Give item
        </button>
        <button type="button" className="secondary" onClick={() => giveTake("take")} disabled={!itemSlug}>
          Take item
        </button>
        <button type="button" className="secondary dm-gp-btn" onClick={() => gold(5)}>
          +5 gp
        </button>
        <button type="button" className="secondary dm-gp-btn" onClick={() => gold(-5)}>
          −5 gp
        </button>
      </div>
      <label className="check-row">
        <input type="checkbox" checked={secretStatus} onChange={(e) => setSecretStatus(e.target.checked)} />
        <span>Secret status (hidden on the table screen)</span>
      </label>
      <label>
        Condition
        <select className="tf-select" value={condSlug} onChange={(e) => setCondSlug(e.target.value)}>
          {props.catalogConditions.map((it) => (
            <option key={it.slug} value={it.slug}>
              {it.name}
            </option>
          ))}
        </select>
      </label>
      <div className="dm-action-row">
        <button type="button" onClick={() => condition("add")}>
          Apply (+d20 note)
        </button>
        <button type="button" className="secondary" onClick={() => condition("remove")}>
          Remove
        </button>
      </div>
      <label>
        Private message
        <textarea
          rows={2}
          value={whisper}
          onChange={(e) => setWhisper(e.target.value)}
          placeholder="Only this player will see it in History"
        />
      </label>
      <button type="button" className="secondary" onClick={sendWhisper}>
        Whisper player
      </button>
      {(msg || err) && (
        <p className={err ? "error dm-status" : "muted dm-status"} role="status">
          {err || msg}
        </p>
      )}
      {props.campaignId && (
        <>
          <h3 style={{ marginTop: "1rem" }}>Handouts</h3>
          <DmHandoutComposer
            campaignId={props.campaignId}
            sessionId={props.sessionId}
            party={characters.map((c) => ({ id: c.id, name: c.name }))}
            catalogItems={props.catalogItems}
            onStatus={(m, isErr) => (isErr ? (setErr(m), setMsg("")) : (setMsg(m), setErr("")))}
          />
          <h3 style={{ marginTop: "1rem" }}>Shops & treasure</h3>
          <DmEconomyPanel
            campaignId={props.campaignId}
            sessionId={props.sessionId}
            party={characters.map((c) => ({ id: c.id, name: c.name }))}
            catalogItems={props.catalogItems}
            onStatus={(m, isErr) => (isErr ? (setErr(m), setMsg("")) : (setMsg(m), setErr("")))}
          />
          <h3 style={{ marginTop: "1rem" }}>Play from anywhere</h3>
          <DmRemotePanel campaignId={props.campaignId} onStatus={(m, isErr) => (isErr ? (setErr(m), setMsg("")) : (setMsg(m), setErr("")))} />
          <h3 style={{ marginTop: "1rem" }}>Backups & campaign file</h3>
          <DmBackupsPanel campaignId={props.campaignId} onStatus={(m, isErr) => (isErr ? (setErr(m), setMsg("")) : (setMsg(m), setErr("")))} />
        </>
      )}
    </div>
  );
}
