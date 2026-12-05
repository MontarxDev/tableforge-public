import { useState } from "react";
import { api } from "../../api";
import { linkify } from "@tableforge/shared";
import { RuleTerm, useRuleHelp } from "../rules/RuleHelp";

type Suggestion = { label: string; why: string; rule?: string | null };

/**
 * "I'm stuck": asks the AI DM for 2–3 sensible next actions. Chips only fill the input —
 * the player still decides and sends; nothing is posted to the table.
 */
export function StuckBar(props: { sessionId: string; characterId: string | null; onPick: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<Suggestion[] | null>(null);
  const [err, setErr] = useState("");
  const help = useRuleHelp();
  /** Resolve the suggestion's rule tag to a spell/condition/item when it names one. */
  const resolve = (rule: string) => {
    const seg = help?.linker ? linkify(rule, help.linker).find((x) => typeof x !== "string") : undefined;
    return seg && typeof seg !== "string" ? { kind: seg.kind, key: seg.key } : { kind: "rule" as const, key: rule };
  };

  async function ask() {
    setBusy(true);
    setErr("");
    try {
      const r = await api<{ suggestions: Suggestion[] }>(`/api/sessions/${props.sessionId}/suggest`, {
        method: "POST",
        body: JSON.stringify({ characterId: props.characterId }),
      });
      setList(r.suggestions);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stuck">
      {list && list.length > 0 && (
        <div className="stuck-list" aria-label="Suggested actions">
          <div className="stuck-head">
            <span>Ideas for your next move</span>
            <button type="button" className="stuck-x" aria-label="Dismiss suggestions" onClick={() => setList(null)}>
              ✕
            </button>
          </div>
          {list.map((s) => {
            const rule = s.rule && !/^none$/i.test(s.rule.trim()) ? s.rule : null;
            return (
            <div
              key={s.label}
              role="button"
              tabIndex={0}
              className="stuck-chip"
              onClick={() => props.onPick(s.label)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  props.onPick(s.label);
                }
              }}
            >
              <span className="stuck-label">{s.label}</span>
              <span className="stuck-why">
                {s.why}
                {rule && (
                  <>
                    {" "}
                    <RuleTerm kind={resolve(rule).kind} termKey={resolve(rule).key}>
                      {rule}
                    </RuleTerm>
                  </>
                )}
              </span>
            </div>
            );
          })}
          <div className="stuck-foot">Tap one to put it in your message. You can edit it before sending.</div>
        </div>
      )}
      {err && <div className="stuck-err">{err}</div>}
      <button type="button" className="stuck-btn secondary" disabled={busy} onClick={ask} aria-busy={busy}>
        {busy ? "Thinking…" : list ? "Other ideas" : "I'm stuck"}
      </button>
    </div>
  );
}
