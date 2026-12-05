import { useEffect, useState } from "react";
import { api } from "../../api";
import { rulingBus } from "./useRulings";
import "./referee.css";

const SKILLS = ["Perception", "Athletics", "Acrobatics", "Stealth", "Investigation", "Insight", "Persuasion", "Deception", "Intimidation", "Survival", "Arcana", "History", "Religion", "Nature", "Medicine", "Sleight of Hand", "Animal Handling", "Performance"];
const SAVES = ["Strength save", "Dexterity save", "Constitution save", "Intelligence save", "Wisdom save", "Charisma save"];
const DCS: [number, string][] = [[5, "very easy"], [10, "easy"], [12, "fair"], [15, "medium"], [20, "hard"], [25, "very hard"]];

type Pc = { id: string; name: string };

/**
 * DM "Ask for a roll" (Phase 3.1): a check or save card lands on that player's phone with their
 * sheet's modifiers; they roll it (or you roll for them from the card).
 */
export function AskForRoll(props: { sessionId: string | null; party: Pc[]; compact?: boolean }) {
  const [pc, setPc] = useState("");
  const [check, setCheck] = useState("Perception");
  const [dc, setDc] = useState(12);
  const [mode, setMode] = useState<"normal" | "advantage" | "disadvantage">("normal");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (!pc && props.party[0]) setPc(props.party[0].id);
  }, [props.party, pc]);
  if (!props.sessionId || !props.party.length) return null;
  async function ask() {
    setBusy(true);
    setMsg("");
    try {
      await api(`/api/sessions/${props.sessionId}/check-requests`, { method: "POST", body: JSON.stringify({ characterId: pc, check, dc, mode, reason: reason.trim() || undefined }) });
      setMsg(`Sent to ${props.party.find((p) => p.id === pc)?.name ?? "the player"}'s phone`);
      setReason("");
      rulingBus.emit({ kind: "ruling", payload: {} });
    } catch (e: any) {
      setMsg(e.message ?? "Couldn't ask");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card dm-ask-roll" aria-label="Ask for a roll" data-testid="dm-ask-roll">
      <h3>Ask for a roll</h3>
      <div className="dar-grid">
        <label>
          <span>Who</span>
          <select className="tf-select" value={pc} onChange={(e) => setPc(e.target.value)}>
            {props.party.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Check</span>
          <select className="tf-select" value={check} onChange={(e) => setCheck(e.target.value)} data-testid="dm-ask-check">
            <optgroup label="Skills">
              {SKILLS.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </optgroup>
            <optgroup label="Saving throws">
              {SAVES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </optgroup>
          </select>
        </label>
        <label>
          <span>DC</span>
          <select className="tf-select" value={dc} onChange={(e) => setDc(Number(e.target.value))}>
            {DCS.map(([v, l]) => (
              <option key={v} value={v}>
                {v} · {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Roll</span>
          <select className="tf-select" value={mode} onChange={(e) => setMode(e.target.value as any)}>
            <option value="normal">Straight</option>
            <option value="advantage">Advantage</option>
            <option value="disadvantage">Disadvantage</option>
          </select>
        </label>
      </div>
      <input className="tf-input" placeholder="What for? (e.g. spot the tripwire)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={120} />
      <button type="button" onClick={() => void ask()} disabled={busy || !pc} data-testid="dm-ask-send">
        {busy ? "Sending…" : "Send roll card"}
      </button>
      {msg && <p className="muted dar-msg">{msg}</p>}
    </section>
  );
}

type Entry = { characterId: string; name: string; actions: number; mentions: number; seconds: number; turnsSince: number; share: number };

/** DM spotlight meter (Phase 3.2): who has had the table's attention this session. */
export function SpotlightMeter(props: { sessionId: string | null; version?: number }) {
  const [rep, setRep] = useState<{ entries: Entry[]; turns: number; quietest: Entry | null; nudge: string | null } | null>(null);
  useEffect(() => {
    if (!props.sessionId) return;
    let alive = true;
    const load = () =>
      api<any>(`/api/sessions/${props.sessionId}/spotlight`)
        .then((r) => alive && setRep(r))
        .catch(() => {});
    void load();
    const t = setInterval(load, 15_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [props.sessionId, props.version]);
  if (!rep || !rep.entries.length) return null;
  const max = Math.max(0.01, ...rep.entries.map((e) => e.share));
  return (
    <section className="card spotlight-meter" aria-label="Spotlight" data-testid="spotlight-meter">
      <h3>Spotlight</h3>
      <ul>
        {rep.entries.map((e) => (
          <li key={e.characterId} className={rep.quietest?.characterId === e.characterId ? "quiet" : ""}>
            <span className="sm-name">{e.name}</span>
            <span className="sm-bar" aria-hidden>
              <i style={{ width: `${Math.round((e.share / max) * 100)}%` }} />
            </span>
            <span className="sm-stat">
              {Math.round(e.share * 100)}% · {e.actions} act{e.actions === 1 ? "" : "s"}
              {e.turnsSince > 0 ? ` · ${e.turnsSince} turn${e.turnsSince === 1 ? "" : "s"} ago` : ""}
            </span>
          </li>
        ))}
      </ul>
      {rep.nudge && <p className="muted sm-nudge">{rep.nudge}</p>}
    </section>
  );
}
