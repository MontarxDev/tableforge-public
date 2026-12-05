import { useEffect, useState } from "react";
import type { RollMode } from "@tableforge/shared";
import { RuleTerm } from "../rules/RuleHelp";
import type { RollRequest } from "./PlayerScreen";
import { QuickRollToggle } from "../../dice3d/Dice3DLayer";

const DICE = [4, 6, 8, 10, 12, 20, 100];

/** Dice tray: any die, count and modifier; d20 can roll with Advantage/Disadvantage. Rolls go to the table. */
export function DiceTray(props: { onRoll: (r: RollRequest) => Promise<void>; recent: { text: string; mine?: boolean }[] }) {
  const [die, setDie] = useState(20);
  const [count, setCount] = useState(1);
  const [mod, setMod] = useState(0);
  const [mode, setMode] = useState<RollMode>("normal");
  const [busy, setBusy] = useState(false);
  const d20Single = die === 20 && count === 1;
  const expr = `${count}d${die}${mod ? (mod > 0 ? `+${mod}` : mod) : ""}`;

  async function roll() {
    if (busy) return;
    setBusy(true);
    try {
      await props.onRoll({ kind: "dice", expr, mode: d20Single ? mode : "normal" });
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      e.preventDefault();
      void roll();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="dt" data-testid="dice-tray">
      <h3 className="dt-title">Rolling {expr}</h3>
      <div className="dt-dice" role="radiogroup" aria-label="Die">
        {DICE.map((d) => (
          <button key={d} type="button" role="radio" aria-checked={die === d} className={die === d ? "on" : ""} onClick={() => setDie(d)}>
            <span>d{d}</span>
          </button>
        ))}
      </div>
      <div className="dt-steppers">
        <Stepper label="Dice" value={count} min={1} max={10} onChange={setCount} />
        <Stepper label="Modifier" value={mod} min={-10} max={15} onChange={setMod} signed />
      </div>
      {d20Single && (
        <div className="ps-mode" role="radiogroup" aria-label="d20 mode">
          {(["normal", "advantage", "disadvantage"] as RollMode[]).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
              {m === "normal" ? "Normal" : m === "advantage" ? "Advantage" : "Disadvantage"}
            </button>
          ))}
        </div>
      )}
      <button type="button" className="dt-roll" disabled={busy} onClick={roll}>
        Roll {expr}
        {d20Single && mode !== "normal" ? ` with ${mode === "advantage" ? "Advantage" : "Disadvantage"}` : ""}
      </button>
      <p className="dt-hint">
        Rolls show up for the whole table and the DM. Need to know what to roll? Ask the DM, or read up on an{" "}
        <RuleTerm kind="rule" termKey="Ability Check">
          Ability Check
        </RuleTerm>
        .
      </p>
      <QuickRollToggle />
      {props.recent.length > 0 && (
        <ol className="dt-recent" aria-label="Recent rolls">
          {props.recent.slice(-8).reverse().map((r, i) => (
            <li key={i} className={r.mine ? "mine" : ""}>
              {r.text}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Stepper(props: { label: string; value: number; min: number; max: number; onChange: (n: number) => void; signed?: boolean }) {
  const v = props.value;
  return (
    <div className="dt-step">
      <span className="dt-step-l">{props.label}</span>
      <div className="dt-step-c">
        <button type="button" className="secondary" aria-label={`Decrease ${props.label}`} disabled={v <= props.min} onClick={() => props.onChange(v - 1)}>
          −
        </button>
        <output aria-live="polite">{props.signed && v > 0 ? `+${v}` : v}</output>
        <button type="button" className="secondary" aria-label={`Increase ${props.label}`} disabled={v >= props.max} onClick={() => props.onChange(v + 1)}>
          +
        </button>
      </div>
    </div>
  );
}
