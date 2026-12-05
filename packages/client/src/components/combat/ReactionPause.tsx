import { useEffect, useRef, useState } from "react";

const LABELS: Record<string, string> = {
  shield: "Shield",
  opportunity_attack: "Opportunity Attack",
  counterspell: "Counterspell",
  readied: "Readied action",
  divine_smite: "Divine Smite",
  touch_of_death: "Touch of Death",
};

/** Use wins. Skip, or a timeout with no click, skips. */
export function reactionDecision(input: { elapsedSec: number; timeoutSec: number; click: "use" | "skip" | null }): "taken" | "skipped" | "pending" {
  if (input.click === "use") return "taken";
  if (input.click === "skip") return "skipped";
  if (input.elapsedSec >= input.timeoutSec) return "skipped";
  return "pending";
}

/**
 * The reacting player's prompt. High contrast, large type, Use and Skip.
 * The timeout is `timeoutSec` (default 8) and defaults to Skip.
 * The DM sees a waiting line instead of the buttons.
 */
export function ReactionPause(props: {
  kind: string;
  summary: string;
  reactorName: string;
  mine: boolean;
  timeoutSec?: number;
  /** Set in tests to render a moment in the countdown. Omit for the live timer. */
  elapsedSec?: number;
  onUse?: () => void;
  onSkip?: () => void;
}) {
  const timeoutSec = props.timeoutSec ?? 8;
  const [left, setLeft] = useState(Math.max(0, timeoutSec - (props.elapsedSec ?? 0)));
  const fired = useRef(false);
  const skipRef = useRef(props.onSkip);
  skipRef.current = props.onSkip;
  useEffect(() => {
    if (!props.mine || props.elapsedSec != null) return;
    fired.current = false;
    const started = Date.now();
    const t = window.setInterval(() => {
      const elapsed = (Date.now() - started) / 1000;
      const remain = Math.max(0, Math.ceil(timeoutSec - elapsed));
      setLeft(remain);
      if (reactionDecision({ elapsedSec: elapsed, timeoutSec, click: null }) === "skipped" && !fired.current) {
        fired.current = true;
        skipRef.current?.();
      }
    }, 200);
    return () => window.clearInterval(t);
  }, [props.mine, props.elapsedSec, timeoutSec, props.summary]);

  const decision = reactionDecision({ elapsedSec: props.elapsedSec ?? 0, timeoutSec, click: null });
  const timedOut = props.elapsedSec != null && decision === "skipped";
  const title = LABELS[props.kind] ?? props.kind;
  if (!props.mine) {
    return (
      <p className="rx-wait" data-testid="reaction-waiting" role="status" style={{ background: "#1a1206", color: "#fff8e7", border: "3px solid #ffe14a", padding: "12px 14px", fontSize: 18, fontWeight: 700 }}>
        Waiting for {props.reactorName} — {title}
      </p>
    );
  }
  return (
    <div
      className="rx-pause"
      role="alertdialog"
      aria-label={`Reaction: ${title}`}
      data-testid="reaction-pause"
      data-choice={timedOut ? "skip" : "pending"}
      data-timeout={timeoutSec}
      style={{ background: "#1a1206", color: "#fff8e7", border: "3px solid #ffe14a", padding: 16 }}
    >
      <strong style={{ display: "block", fontSize: 28, lineHeight: 1.2 }}>{timedOut ? "Skipped" : `Reaction: ${title}`}</strong>
      <p style={{ fontSize: 20, margin: "8px 0" }}>{props.summary}</p>
      <p style={{ fontSize: 18, fontWeight: 700 }}>{timedOut ? "Time ran out — skipped" : `${left}s — waiting skips`}</p>
      {!timedOut && (
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" data-testid="reaction-use" onClick={props.onUse} style={{ flex: 1, minHeight: 52, fontSize: 22, fontWeight: 800, background: "#ffe14a", color: "#1a1206", border: "3px solid #ffe14a" }}>
            Use
          </button>
          <button type="button" data-testid="reaction-skip" onClick={props.onSkip} style={{ flex: 1, minHeight: 52, fontSize: 22, fontWeight: 800, background: "#1a1206", color: "#fff8e7", border: "3px solid #fff8e7" }}>
            Skip
          </button>
        </div>
      )}
    </div>
  );
}
