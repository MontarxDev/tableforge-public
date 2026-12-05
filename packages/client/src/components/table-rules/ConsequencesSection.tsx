import { useState } from "react";
import { useConsequences, type RepView } from "./useTableRules";
import "./table-rules.css";

const ATT_LABEL = { hostile: "Hostile", indifferent: "Indifferent", friendly: "Friendly" } as const;
const KIND_ICON = { faction: "⚑", settlement: "⌂", npc: "☺" } as const;

/**
 * Consequences that stick: fame, notoriety tags, rumors, reputation (SRD attitudes) with factions / settlements /
 * NPCs, bounties and what NPCs remember. Players see public items and attitudes; the DM sees scores and secrets and edits.
 */
export function ConsequencesSection(props: { campaignId: string; isDm: boolean; variant?: "panel" | "phone" }) {
  const c = useConsequences(props.campaignId);
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState("");
  const v = c.view;
  const run = async (fn: () => Promise<void>) => {
    setErr("");
    try {
      await fn();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  if (!v) return <p className="jr-empty">Asking around town…</p>;
  const empty = !v.reputation.length && !v.deeds.length;
  return (
    <div className={`tr-cons ${props.variant ?? "panel"}`}>
      <div className="tr-fame">
        <span className={`tr-fame-badge l${v.fame.level}`}>{v.fame.label}</span>
        <span className="muted">Fame {v.fame.total}</span>
        {v.tags.map((t) => (
          <span key={t} className="tr-tag">
            {t}
          </span>
        ))}
        {props.isDm && (
          <button type="button" className="small tr-add" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
            {adding ? "Cancel" : "+ Deed"}
          </button>
        )}
      </div>
      {adding && props.isDm && <AddDeed onAdd={(body) => run(async () => (await c.call("/deeds", "POST", body), setAdding(false)))} />}
      {empty && <p className="jr-empty">The party hasn't made a name for themselves yet. Do something memorable.</p>}
      {v.rumors.length > 0 && (
        <div className="tr-block">
          <h4>Word around town</h4>
          <ul className="tr-rumors">
            {v.rumors.map((r) => (
              <li key={r.deedId}>“{r.text}”</li>
            ))}
          </ul>
        </div>
      )}
      {v.bounties.length > 0 && (
        <div className="tr-block">
          <h4>Wanted</h4>
          <ul className="tr-bounties">
            {v.bounties.map((b) => (
              <li key={b.id}>
                <span className={`tr-wanted w${b.wanted}`}>{b.wantedLabel}</span> by <b>{b.name}</b>
                {b.gp > 0 && <span className="tr-bounty"> · {b.gp} gp bounty</span>}
                {b.reason && <span className="muted"> — {b.reason}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {v.reputation.length > 0 && (
        <div className="tr-block">
          <h4>Reputation</h4>
          <ul className="tr-reps">
            {v.reputation.map((r) => (
              <RepCard key={r.id} r={r} isDm={props.isDm} onPatch={(patch) => run(() => c.call(`/reputation/${r.id}`, "PATCH", patch))} onDelete={() => run(() => c.call(`/reputation/${r.id}`, "DELETE"))} />
            ))}
          </ul>
        </div>
      )}
      {v.deeds.length > 0 && (
        <div className="tr-block">
          <h4>Deeds</h4>
          <ol className="tr-deeds">
            {v.deeds.map((d) => (
              <li key={d.id} className={d.visibility === "private" ? "secret" : ""}>
                <span className="tr-notor" aria-label={`Notoriety ${d.notoriety}`}>{"★".repeat(d.notoriety) || "·"}</span>
                <span className="tr-deed-text">{d.text}</span>
                {d.visibility === "private" && <span className="tr-secret">Hidden from players</span>}
                {props.isDm && d.rumor && <span className="muted tr-deed-rumor">Rumor: “{d.rumor}”</span>}
                {props.isDm && (
                  <span className="tr-deed-actions">
                    <button type="button" className="tr-mini" onClick={() => run(() => c.call(`/deeds/${d.id}`, "PATCH", { visibility: d.visibility === "private" ? "public" : "private" }))}>
                      {d.visibility === "private" ? "Reveal" : "Hide"}
                    </button>
                    <button type="button" className="tr-mini danger" onClick={() => run(() => c.call(`/deeds/${d.id}`, "DELETE"))}>
                      Delete
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
      {err && <p className="error">{err}</p>}
    </div>
  );
}

function RepCard(props: { r: RepView; isDm: boolean; onPatch: (p: Record<string, unknown>) => void; onDelete: () => void }) {
  const r = props.r;
  return (
    <li className={`tr-rep att-${r.attitude}${r.visibility === "private" ? " secret" : ""}`}>
      <div className="tr-rep-top">
        <span className="tr-rep-ic" aria-hidden>{KIND_ICON[r.kind]}</span>
        <b className="tr-rep-name">{r.name}</b>
        <span className={`tr-att att-${r.attitude}`}>{ATT_LABEL[r.attitude]}</span>
        {r.wanted > 0 && <span className={`tr-wanted w${r.wanted}`}>{r.wantedLabel}</span>}
      </div>
      {props.isDm && (
        <div className="tr-rep-dm">
          <button type="button" className="tr-mini" aria-label={`Lower ${r.name}'s reputation`} onClick={() => props.onPatch({ score: (r.score ?? 0) - 1 })}>
            −
          </button>
          <meter min={-10} max={10} low={-3} high={3} optimum={10} value={r.score ?? 0} title={`Score ${r.score}`} />
          <button type="button" className="tr-mini" aria-label={`Raise ${r.name}'s reputation`} onClick={() => props.onPatch({ score: (r.score ?? 0) + 1 })}>
            +
          </button>
          <span className="muted">{r.score}</span>
          <select value={r.wanted} onChange={(e) => props.onPatch({ wanted: Number(e.target.value) })} aria-label="Wanted level">
            <option value={0}>Not wanted</option>
            <option value={1}>Watched</option>
            <option value={2}>Wanted</option>
            <option value={3}>Hunted</option>
          </select>
          <button type="button" className="tr-mini" onClick={() => props.onPatch({ visibility: r.visibility === "private" ? "public" : "private" })}>
            {r.visibility === "private" ? "Secret · reveal" : "Hide"}
          </button>
          <button type="button" className="tr-mini danger" onClick={props.onDelete} aria-label={`Forget ${r.name}`}>
            ×
          </button>
        </div>
      )}
      {r.memories.length > 0 && <p className="tr-mem">Remembers: {r.memories.join(" · ")}</p>}
    </li>
  );
}

function AddDeed(props: { onAdd: (body: Record<string, unknown>) => void }) {
  const [text, setText] = useState("");
  const [rumor, setRumor] = useState("");
  const [who, setWho] = useState("");
  const [delta, setDelta] = useState(0);
  const [notoriety, setNotoriety] = useState(1);
  const [secret, setSecret] = useState(false);
  return (
    <form
      className="tr-adddeed"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        props.onAdd({ text, rumor, notoriety, public: !secret, reputation: who.trim() && delta ? [{ name: who.trim(), kind: "settlement", delta }] : [] });
      }}
    >
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="What did they do?" aria-label="Deed" maxLength={200} />
      <input value={rumor} onChange={(e) => setRumor(e.target.value)} placeholder="How townsfolk retell it (optional)" aria-label="Rumor" maxLength={200} />
      <div className="tr-adddeed-row">
        <input value={who} onChange={(e) => setWho(e.target.value)} placeholder="Who cares? (town / faction)" aria-label="Affects" />
        <select value={delta} onChange={(e) => setDelta(Number(e.target.value))} aria-label="Reputation change">
          {[-3, -2, -1, 0, 1, 2, 3].map((d) => (
            <option key={d} value={d}>
              {d > 0 ? `+${d}` : d}
            </option>
          ))}
        </select>
        <select value={notoriety} onChange={(e) => setNotoriety(Number(e.target.value))} aria-label="Notoriety">
          <option value={0}>Unnoticed</option>
          <option value={1}>Gossip</option>
          <option value={2}>Talk of the town</option>
          <option value={3}>Legendary</option>
        </select>
        <label className="tr-inline">
          <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} /> Secret
        </label>
        <button type="submit" disabled={!text.trim()}>
          Record
        </button>
      </div>
    </form>
  );
}
