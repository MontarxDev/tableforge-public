import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../../api";
import { HandoutCard } from "./HandoutCard";
import type { HandoutView } from "./types";
import "./handouts.css";

/**
 * Full-screen reveal for a handout arriving at the table: a wax seal breaks and the letter unfolds,
 * maps unroll, pictures and item cards turn over. Marks the handout as seen.
 */
export function HandoutReveal(props: { campaignId: string; queue: string[]; onDone: (id: string) => void; variant?: "phone" | "table" | "full"; markSeen?: boolean }) {
  const id = props.queue[0] ?? null;
  const [h, setH] = useState<HandoutView | null>(null);
  const [stage, setStage] = useState<"sealed" | "open">("sealed");
  useEffect(() => {
    setH(null);
    setStage("sealed");
    if (!id) return;
    let alive = true;
    api<HandoutView>(`/api/campaigns/${props.campaignId}/handouts/${id}`)
      .then((x) => alive && setH(x))
      .catch(() => alive && props.onDone(id));
    return () => {
      alive = false;
    };
  }, [id, props.campaignId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!h) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const t = setTimeout(() => setStage("open"), reduce ? 50 : h.kind === "letter" ? 1100 : 450);
    if (props.markSeen !== false) void api(`/api/campaigns/${props.campaignId}/handouts/${h.id}/seen`, { method: "POST", body: "{}" }).catch(() => {});
    return () => clearTimeout(t);
  }, [h]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!id || !h) return null;
  const close = () => props.onDone(h.id);
  return createPortal(
    <div className={`ho-reveal ${props.variant ?? "phone"} k-${h.kind} ${stage}`} role="dialog" aria-modal="true" aria-label={`Handout: ${h.title}`} onClick={stage === "open" ? close : undefined}>
      <div className="ho-reveal-kicker">{h.everyone || h.shownOnTable ? "For the table" : "For your eyes only"}</div>
      {h.kind === "letter" && (
        <div className="ho-envelope" aria-hidden>
          <span className="ho-seal">
            <span className="ho-seal-half l" />
            <span className="ho-seal-half r" />
          </span>
        </div>
      )}
      <div className="ho-reveal-card" onClick={(e) => e.stopPropagation()}>
        <HandoutCard h={h} />
        <div className="ho-reveal-actions">
          <span className="muted">Kept in your Journal → Handouts</span>
          <button type="button" onClick={close}>
            {props.queue.length > 1 ? "Next" : "Keep it"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
