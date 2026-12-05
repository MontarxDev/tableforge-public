import { useEffect, useState } from "react";
import { advantageSummary, checkRollMoment, movementBar, carryState, RARITY_COLOR, REACTIONS, type AdvSource, type ReactionPref } from "@tableforge/shared";
import "./tactical-cards.css";

/** 3. Movement bar in feet (with Dash). */
export function MovementBar({ speedFt, movedFt, dashFt = 0, compact }: { speedFt: number; movedFt: number; dashFt?: number; compact?: boolean }) {
  const m = movementBar(speedFt, movedFt, dashFt);
  return (
    <div className={`tactical-move${compact ? " compact" : ""}`} role="meter" aria-valuemin={0} aria-valuemax={m.totalFt} aria-valuenow={m.leftFt} aria-label="Movement left" data-testid="move-bar">
      <span className="tactical-move-fill" style={{ width: `${m.pct}%` }} />
      {!compact && <small>{m.leftFt} / {m.totalFt} ft</small>}
    </div>
  );
}

/** 5. Every advantage / disadvantage source, and when they cancel. */
export function AdvantageChips({ sources }: { sources: AdvSource[] }) {
  if (!sources.length) return null;
  const s = advantageSummary(sources);
  return (
    <div className={`tactical-adv mode-${s.mode}${s.cancelled ? " cancelled" : ""}`} data-testid="adv-chips" aria-label={s.line}>
      {s.adv.map((l) => <span key={`a${l}`} className="chip adv">▲ {l}</span>)}
      {s.dis.map((l) => <span key={`d${l}`} className="chip dis">▼ {l}</span>)}
      <small>{s.cancelled ? "They cancel: one d20" : s.mode === "normal" ? "" : s.mode === "advantage" ? "Roll 2, keep high" : "Roll 2, keep low"}</small>
    </div>
  );
}

/** 4. Skill-check roll moment: big d20, bonus breakdown, animated total, DC shown or hidden by the DM. */
export function rollKindFromLabel(label: string): string {
  const l = label.toLowerCase();
  if (/sav(e|ing)/.test(l)) return "Saving Throw";
  if (/attack/.test(l)) return "Attack Roll";
  return "Ability Check";
}

export function RollMomentCard(props: { label: string; d20s: number[]; mode: "advantage" | "disadvantage" | "normal"; parts: { label: string; value: number }[]; dc?: number | null; showDc?: boolean; sources?: AdvSource[] }) {
  const r = checkRollMoment(props);
  const [shown, setShown] = useState(r.kept);
  const [skip, setSkip] = useState(false);
  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce || skip) return setShown(r.total);
    let n = r.kept;
    const id = window.setInterval(() => {
      n += Math.sign(r.total - n) || 0;
      setShown(n);
      if (n === r.total) window.clearInterval(id);
    }, 60);
    return () => window.clearInterval(id);
  }, [r.kept, r.total, skip]);
  const plaque = r.dcLabel && (props.showDc && props.dc != null ? `Difficulty Class ${props.dc}` : r.dcLabel);
  const seal = r.success == null ? null : r.success ? "SUCCESS" : "FAILURE";
  return (
    <section
      className={`tactical-roll${r.success === true ? " ok" : r.success === false ? " fail" : ""}${r.nat ? ` nat${r.nat}` : ""}`}
      data-testid="roll-moment"
      aria-live="polite"
      title="Tap to skip"
      onClick={() => setSkip(true)}
    >
      <p className="tactical-roll-kind">{rollKindFromLabel(props.label)}</p>
      <header className="tactical-roll-name">{props.label}{plaque && <span className="tactical-dc tactical-dc-plaque">{plaque}</span>}</header>
      <div className="tactical-d20" aria-label={`d20 rolled ${r.kept}`}>
        <span>{r.kept}</span>
        {r.dropped != null && <small className="tactical-dropped">{r.dropped}</small>}
      </div>
      <ol className="tactical-chips">
        <li className="tactical-chip" style={{ ["--i" as string]: 0 }}>d20 {r.kept}</li>
        {props.parts.map((p, i) => (
          <li key={p.label} className="tactical-chip" style={{ ["--i" as string]: i + 1 }}>
            {p.value >= 0 ? "+" : "−"}{Math.abs(p.value)} {p.label}
          </li>
        ))}
        {r.dropped != null && (
          <li className="tactical-chip" style={{ ["--i" as string]: props.parts.length + 1 }}>
            {props.mode === "advantage" ? "Advantage" : "Disadvantage"} dropped {r.dropped}
          </li>
        )}
      </ol>
      {props.sources && <AdvantageChips sources={props.sources} />}
      <p className="tactical-break">{r.breakdown}</p>
      <p className="tactical-total">= <strong>{shown}</strong>{seal && <em className="tactical-seal">{seal}</em>}</p>
    </section>
  );
}

/** 2. Reaction prompt (Use / Skip) and the per-reaction preference. */
export function ReactionPrompt(props: { reaction: string; trigger: string; secondsLeft?: number; onUse: () => void; onSkip: () => void; onAlways?: () => void }) {
  const [left, setLeft] = useState(props.secondsLeft);
  useEffect(() => {
    setLeft(props.secondsLeft);
    if (props.secondsLeft == null) return;
    const t = window.setInterval(() => setLeft((n) => (n == null ? n : Math.max(0, n - 1))), 1000);
    return () => window.clearInterval(t);
  }, [props.secondsLeft]);
  return (
    <div className="tactical-react" role="alertdialog" aria-label={`Reaction: ${props.reaction}`} data-testid="reaction-prompt">
      <strong>Reaction: {props.reaction.replace(/-/g, " ")}</strong>
      <p>{props.trigger}</p>
      {left != null && (
        <p className="tactical-react-time" aria-live="polite">{left}s to decide</p>
      )}
      <div className="tactical-react-btns">
        <button type="button" onClick={props.onUse}>Use</button>
        <button type="button" className="secondary" onClick={props.onSkip}>Skip</button>
        {props.onAlways && <button type="button" className="ghost" onClick={props.onAlways}>Always use</button>}
      </div>
    </div>
  );
}
export function ReactionPrefs(props: { prefs: Record<string, ReactionPref>; onChange: (p: Record<string, ReactionPref>) => void }) {
  return (
    <fieldset className="tactical-prefs" data-testid="reaction-prefs">
      <legend>Reactions</legend>
      {REACTIONS.map((r) => (
        <label key={r}>
          <span>{r.replace(/-/g, " ")}</span>
          <select className="tf-select" value={props.prefs[r] ?? "ask"} onChange={(e) => props.onChange({ ...props.prefs, [r]: e.target.value as ReactionPref })}>
            <option value="ask">Always ask</option>
            <option value="always">Always use</option>
            <option value="never">Never</option>
          </select>
        </label>
      ))}
    </fieldset>
  );
}

/** 10. Carrying bar (STR × 15) and rarity border helper. */
export function CarryBar({ weightLb, str, size }: { weightLb: number; str: number; size?: string }) {
  const c = carryState(weightLb, str, size);
  return (
    <div className={`tactical-carry${c.over ? " over" : ""}`} data-testid="carry-bar" title={c.line}>
      <span style={{ width: `${c.pct}%` }} />
      <small>{c.line}</small>
    </div>
  );
}
export const rarityStyle = (rarity?: string | null) => ({ borderColor: RARITY_COLOR[(rarity ?? "common").toLowerCase()] ?? RARITY_COLOR.common });
