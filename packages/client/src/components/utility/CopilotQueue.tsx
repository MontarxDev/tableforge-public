import { Icon } from "../ui/Icon";
import { useEffect, useState } from "react";
import { api } from "../../api";

/** Copy shown on a pending check so the DM does not also hit Ask for a roll. */
export function copilotCheckLine(check: { skill?: string; dc?: number; who?: string }): string {
  const skill = check.skill || "check";
  const dc = check.dc ?? "?";
  const who = check.who || "the player";
  return `Approving sends a ${skill} check (DC ${dc}) to ${who}'s phone. The outcome waits for ${who}'s roll.`;
}

/** Phase 5.3: the human DM's co-pilot queue — approve, edit or veto every AI suggestion. Nothing reaches the table otherwise. */
export function CopilotQueue(props: { sessionId: string | null }) {
  const [items, setItems] = useState<any[]>([]);
  const [edits, setEdits] = useState<Record<string, { narration: string; damage: any[] }>>({});
  const [ask, setAsk] = useState("");
  const [err, setErr] = useState("");
  const load = () => props.sessionId && api<{ proposals: any[] }>(`/api/sessions/${props.sessionId}/copilot/proposals`).then((r) => setItems(r.proposals)).catch(() => {});
  useEffect(() => {
    load();
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [props.sessionId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!props.sessionId) return null;
  const ed = (p: any) => edits[p.id] ?? { narration: p.narration, damage: p.damage };
  const decide = async (p: any, action: "approve" | "veto") => {
    setErr("");
    try {
      const e = edits[p.id];
      await api(`/api/sessions/${props.sessionId}/copilot/proposals/${p.id}/${action}`, { method: "POST", body: JSON.stringify(action === "approve" ? (e ? { narration: e.narration, damage: e.damage } : {}) : { reason: "DM veto" }) });
      load();
    } catch (x: any) {
      setErr(x.message);
    }
  };
  const propose = async () => {
    if (!ask.trim()) return;
    await api(`/api/sessions/${props.sessionId}/copilot/propose`, { method: "POST", body: JSON.stringify({ message: ask }) }).catch((x) => setErr(x.message));
    setAsk("");
    load();
  };
  return (
    <section className="panel copilot-queue" data-testid="copilot-queue" aria-label="Co-pilot suggestions">
      <h3>Co-pilot <small className="muted">AI drafts · you decide</small></h3>
      {!items.length && <p className="muted">No suggestions waiting. When a player acts, a draft lands here — nothing reaches the table until you approve it.</p>}
      {items.map((p) => (
        <article key={p.id} className={`cp-card s-${p.status}`} data-testid="cp-card">
          <div className="cp-player">“{p.playerText}”</div>
          {p.status === "drafting" && <p className="muted">Drafting…</p>}
          {p.status === "failed" && (
            <>
              <p className="error">Draft failed: {p.reason || "The co-pilot could not finish this suggestion."}</p>
              <button type="button" className="secondary" onClick={() => void decide(p, "veto")} data-testid="cp-dismiss-failed">Dismiss</button>
            </>
          )}
          {p.status === "pending" && (
            <>
              <textarea rows={3} value={ed(p).narration} onChange={(e) => setEdits((m) => ({ ...m, [p.id]: { ...ed(p), narration: e.target.value } }))} aria-label="Narration (edit before approving)" />
              {p.check && <div className="cp-check">{copilotCheckLine(p.check)}</div>}
              {ed(p).damage.map((d: any, i: number) => (
                <div key={i} className="util-row cp-dmg">
                  <span>Damage → {d.target}</span>
                  {d.resolution && <span className="muted cp-roll" data-testid="cp-roll">{d.resolution.kind === "attack" ? `${d.resolution.d20}${d.resolution.bonus >= 0 ? "+" : ""}${d.resolution.bonus}=${d.resolution.total} vs AC ${d.resolution.vsAc} · ${d.resolution.crit ? "crit" : d.resolution.hit ? "hit" : "miss"}` : `${d.resolution.ability.toUpperCase()} save ${d.resolution.total} vs DC ${d.resolution.dc} · ${d.resolution.saved ? "saved" : "failed"}`}{d.resolution.rolls?.length ? ` · ${d.resolution.dice} [${d.resolution.rolls.join(",")}]` : ""}</span>}
                  <input type="number" min={0} value={d.amount} style={{ width: "5rem" }} onChange={(e) => setEdits((m) => ({ ...m, [p.id]: { ...ed(p), damage: ed(p).damage.map((x: any, n: number) => (n === i ? { ...x, amount: Number(e.target.value) } : x)) } }))} aria-label={`Damage to ${d.target}`} />
                </div>
              ))}
              {(p.rejectedDamage ?? []).map((r: any, i: number) => <div key={`rj${i}`} className="muted cp-rejected" data-testid="cp-rejected">Engine dropped damage to {r.target}: {r.reason}</div>)}
              <div className="util-row">
                <button type="button" onClick={() => void decide(p, "approve")} data-testid="cp-approve">✓ {edits[p.id] ? "Approve edited" : "Approve"}</button>
                <button type="button" className="secondary" onClick={() => void decide(p, "veto")} data-testid="cp-veto"><Icon name="close" /> Veto</button>
              </div>
            </>
          )}
        </article>
      ))}
      <div className="util-row">
        <input placeholder="Ask the co-pilot (e.g. describe the bog hag's lair)…" value={ask} onChange={(e) => setAsk(e.target.value)} aria-label="Ask the co-pilot" />
        <button type="button" className="secondary" onClick={() => void propose()}>Draft</button>
      </div>
      {err && <p className="error">{err}</p>}
    </section>
  );
}
