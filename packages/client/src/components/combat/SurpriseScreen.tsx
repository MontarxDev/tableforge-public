import { useMemo, useState } from "react";
import { surpriseFor } from "@tableforge/shared";
import { api } from "../../api";

/**
 * DM surprise screen (PHB p.189): enter the hidden side's Stealth totals and each creature's passive
 * Perception; the app works out who is surprised (per creature) and marks them on the tracker.
 * "surprised" clears itself at the end of that creature's first turn.
 */
export function SurpriseScreen(props: { combat: any; onChange?: (s: any) => void; onClose?: () => void }) {
  const cs: any[] = props.combat?.combatants ?? [];
  const [stealth, setStealth] = useState("");
  const [pp, setPp] = useState<Record<string, number>>(() => Object.fromEntries(cs.map((c) => [c.id, Number(c.passivePerception ?? 10)])));
  const [alert, setAlert] = useState<Record<string, boolean>>({});
  const [skip, setSkip] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const totals = stealth.split(/[\s,;]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  const result = useMemo(
    () => surpriseFor(cs.filter((c) => !skip[c.id]).map((c) => ({ id: c.id, name: c.label || c.name, passivePerception: pp[c.id] ?? 10, alert: alert[c.id] })), totals),
    [cs, pp, alert, skip, stealth],
  );
  async function apply() {
    setBusy(true);
    setMsg("");
    try {
      let st = props.combat;
      for (const r of result) {
        const has = cs.find((c) => c.id === r.id)?.conditions?.includes("surprised");
        if (r.surprised !== Boolean(has)) st = await api(`/api/combat/${props.combat.id}/condition`, { method: "POST", body: JSON.stringify({ combatantId: r.id, condition: "surprised", remove: !r.surprised }) });
      }
      props.onChange?.(st);
      const n = result.filter((r) => r.surprised).length;
      setMsg(n ? `${n} surprised — they skip their first turn and can't react until it ends.` : "Nobody is surprised.");
    } catch (e: any) {
      setMsg(e?.message ?? "Couldn't apply");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="surprise-screen" data-testid="surprise-screen" aria-label="Surprise">
      <header>
        <strong>Surprise check</strong>
        {props.onClose && (
          <button type="button" className="ghost" onClick={props.onClose} aria-label="Close">
            ×
          </button>
        )}
      </header>
      <label>
        Hidden side's Stealth totals
        <input inputMode="numeric" placeholder="e.g. 14, 9, 17" value={stealth} onChange={(e) => setStealth(e.target.value)} data-testid="surprise-stealth" />
      </label>
      <table>
        <thead>
          <tr>
            <th>Creature</th>
            <th>Passive Perc.</th>
            <th>Alert</th>
            <th>Hidden side</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {cs.map((c) => {
            const r = result.find((x) => x.id === c.id);
            return (
              <tr key={c.id} className={r?.surprised ? "surprised" : ""}>
                <td>{c.label || c.name}</td>
                <td>
                  <input type="number" min={1} max={30} value={pp[c.id] ?? 10} onChange={(e) => setPp({ ...pp, [c.id]: Number(e.target.value) })} aria-label={`${c.name} passive Perception`} />
                </td>
                <td>
                  <input type="checkbox" checked={Boolean(alert[c.id])} onChange={(e) => setAlert({ ...alert, [c.id]: e.target.checked })} aria-label={`${c.name} has Alert`} />
                </td>
                <td>
                  <input type="checkbox" checked={Boolean(skip[c.id])} onChange={(e) => setSkip({ ...skip, [c.id]: e.target.checked })} aria-label={`${c.name} is one of the ambushers`} />
                </td>
                <td title={r?.reason}>{skip[c.id] ? "ambusher" : !totals.length ? "—" : r?.surprised ? "Surprised" : "Ready"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button type="button" disabled={busy || !totals.length} onClick={apply} data-testid="surprise-apply">
        Mark surprised on the tracker
      </button>
      {msg && <p className="muted">{msg}</p>}
    </section>
  );
}
