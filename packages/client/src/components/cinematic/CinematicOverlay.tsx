import { useCallback, useEffect, useRef, useState } from "react";
import "./cinematic.css";
import "../journal/journal.css";
import { FadeImg } from "../journal/FadeImg";
import { useJournal } from "../journal/useJournal";

export type Moment = {
  id: string;
  kind: "crit" | "fumble" | "killing-blow" | "pc-down" | "level-up" | "rare-loot" | "boss-reveal" | "npc-intro";
  title: string;
  line: string;
  artUrl: string;
  insetUrl?: string | null;
  characterId: string | null;
  /** npc-intro: the journal entry, so the card can swap in the painted face the moment it lands. */
  entryId?: string;
};

const SHOW_MS = 2800;
const NPC_MS = 3400;

function prefersReducedMotion() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Short dramatic overlay card for big table moments. One card at a time (queue), ~2.8s,
 * skippable by click/tap/Escape/Enter/Space, announced to screen readers, and calm
 * (fade only) under prefers-reduced-motion.
 */
export function CinematicOverlay(props: { moments: Moment[]; onDone: (id: string) => void; variant?: "tv" | "phone" | "full" }) {
  const m = props.moments[0] ?? null;
  const { entries } = useJournal();
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(props.onDone);
  doneRef.current = props.onDone;

  const dismiss = useCallback(() => {
    if (!m) return;
    setLeaving(true);
    const id = m.id;
    window.setTimeout(() => {
      setLeaving(false);
      doneRef.current(id);
    }, prefersReducedMotion() ? 0 : 260);
  }, [m]);

  useEffect(() => {
    if (!m) return;
    setLeaving(false);
    const t = window.setTimeout(dismiss, m.kind === "npc-intro" ? NPC_MS : SHOW_MS);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        dismiss();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [m?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!m) return null;
  if (m.kind === "npc-intro") {
    // Lighter name card for an important NPC's first appearance: framed bust + nameplate.
    return (
      <div className={`cine-root light ${props.variant ?? "tv"}${leaving ? " leaving" : ""}`} onClick={dismiss} role="presentation">
        <div className="cine-card k-npc-intro" role="status" aria-live="polite" aria-atomic="true" key={m.id}>
          <div className="npc-card-art">
            <FadeImg src={(m.entryId && entries.find((e) => e.id === m.entryId)?.artUrl) || m.artUrl} />
          </div>
          <div className="npc-card-body">
            <div className="npc-card-kicker">A new face</div>
            <div className="npc-card-name">{m.title}</div>
            <div className="npc-card-rule" aria-hidden />
            {m.line && <div className="npc-card-line">{m.line}</div>}
          </div>
          <div className="cine-progress" style={{ animationDuration: `${NPC_MS}ms` }} aria-hidden />
          <button type="button" className="cine-skip" onClick={(e) => (e.stopPropagation(), dismiss())} aria-label="Dismiss">
            Skip
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className={`cine-root ${props.variant ?? "tv"}${leaving ? " leaving" : ""}`} onClick={dismiss} role="presentation">
      <div className={`cine-card k-${m.kind}`} role="status" aria-live="assertive" aria-atomic="true" key={m.id}>
        <div className="cine-art" style={{ backgroundImage: `url("${m.artUrl}")` }} aria-hidden />
        <div className="cine-sheen" aria-hidden />
        <div className="cine-body">
          {m.insetUrl && <img className="cine-inset" src={m.insetUrl} alt="" onError={(e) => ((e.target as HTMLImageElement).style.display = "none")} />}
          <div className="cine-text">
            <div className="cine-title">{m.title}</div>
            <div className="cine-line">{m.line}</div>
          </div>
        </div>
        <div className="cine-progress" style={{ animationDuration: `${SHOW_MS}ms` }} aria-hidden />
        <button type="button" className="cine-skip" onClick={(e) => (e.stopPropagation(), dismiss())} aria-label="Dismiss">
          Skip
        </button>
      </div>
    </div>
  );
}

/** Small queue helper: keeps at most 4 pending cards, drops duplicates. */
export function pushMoment(prev: Moment[], m: Moment): Moment[] {
  if (prev.some((x) => x.id === m.id)) return prev;
  return [...prev, m].slice(-4);
}
