import { useEffect, useState } from "react";
import { api } from "../../api";
import { OVERRIDE_ACTIONS, OVERRIDE_KINDS, type OverrideKind } from "@tableforge/shared";
import "./table-rules.css";

type Entry = { id: string; payload?: any; createdAt?: string };

export function DmOverridePanel(props: { campaignId: string; sessionId?: string | null; characters?: { id: string; name: string }[]; variant?: "panel" | "phone" }) {
  const [kind, setKind] = useState<OverrideKind>("rest");
  const [action, setAction] = useState("force_long");
  const [characterId, setCharacterId] = useState(props.characters?.[0]?.id ?? "");
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<Entry[]>([]);
  const actions = OVERRIDE_ACTIONS[kind];

  useEffect(() => {
    if (!actions.includes(action)) setAction(actions[0]);
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = () => {
    api<{ overrides: Entry[] }>(`/api/campaigns/${props.campaignId}/overrides`)
      .then((r) => setLog(r.overrides ?? []))
      .catch(() => setLog([]));
  };
  useEffect(() => {
    load();
  }, [props.campaignId]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async () => {
    setBusy(true);
    setMsg("");
    try {
      const payload: Record<string, unknown> = {};
      if (detail.trim()) {
        if (kind === "hp") payload.hp = Number(detail) || payload.amount;
        if (kind === "hp" && action === "heal") payload.amount = Number(detail);
        if (kind === "spell" && action === "grant_slot") payload.level = Number(detail) || 1;
        if (kind === "condition" || kind === "item" || kind === "attunement" || kind === "sheet") payload.slug = detail.trim();
        if (kind === "jump") payload.feet = Number(detail);
        if (kind === "death_saves") {
          const [s, f] = detail.split("/").map((x) => Number(x.trim()));
          payload.success = s;
          payload.fail = f;
        }
        if (kind === "rest" && action === "partial") payload.what = detail.trim() || "hp";
        if (kind === "action") payload.slot = detail.trim() || "action";
        if (kind === "level_up") payload.classSlug = detail.trim();
        if (!Object.keys(payload).length) payload.detail = detail.trim();
      }
      const r = await api<{ text: string }>(`/api/campaigns/${props.campaignId}/overrides`, {
        method: "POST",
        body: JSON.stringify({ kind, action, characterId: characterId || undefined, reason, sessionId: props.sessionId, payload }),
      });
      setMsg(r.text);
      setReason("");
      load();
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`tr-panel tr-dm-override ${props.variant === "phone" ? "phone" : ""}`} data-testid="dm-override-panel" aria-label="DM override">
      <div className="tr-head">
        <h3>DM override</h3>
      </div>
      <p className="tr-lede">You can overrule any table rule — short rests, the 24-hour long-rest limit, spell slots, HP, conditions, the sheet gate, and more. Every ruling is logged and shows up in the recap. Players never see this.</p>
      <label className="tr-field">
        <span className="tr-label">Rule</span>
        <select className="tf-select" value={kind} onChange={(e) => setKind(e.target.value as OverrideKind)} data-testid="dm-ov-kind">
          {OVERRIDE_KINDS.map((k) => (
            <option key={k} value={k}>{k.replace(/_/g, " ")}</option>
          ))}
        </select>
      </label>
      <label className="tr-field">
        <span className="tr-label">Action</span>
        <select className="tf-select" value={action} onChange={(e) => setAction(e.target.value)} data-testid="dm-ov-action">
          {actions.map((a) => (
            <option key={a} value={a}>{a.replace(/_/g, " ")}</option>
          ))}
        </select>
      </label>
      {!!props.characters?.length && (
        <label className="tr-field">
          <span className="tr-label">Character</span>
          <select className="tf-select" value={characterId} onChange={(e) => setCharacterId(e.target.value)} data-testid="dm-ov-character">
            <option value="">— none —</option>
            {props.characters.map((ch) => (
              <option key={ch.id} value={ch.id}>{ch.name}</option>
            ))}
          </select>
        </label>
      )}
      <label className="tr-field">
        <span className="tr-label">Detail (optional)</span>
        <input value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="HP, slug, feet, slot…" data-testid="dm-ov-detail" />
      </label>
      <label className="tr-field">
        <span className="tr-label">Reason</span>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why this ruling?" data-testid="dm-ov-reason" />
      </label>
      <button type="button" disabled={busy} onClick={() => void apply()} data-testid="dm-ov-apply">
        Apply override
      </button>
      {msg && <p className="tr-help" data-testid="dm-ov-msg">{msg}</p>}
      {log.length > 0 && (
        <ul className="tr-ov-log" data-testid="dm-ov-log">
          {log.slice(0, 8).map((e) => (
            <li key={e.id}>{e.payload?.text ?? `${e.payload?.kind}.${e.payload?.action}`}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
