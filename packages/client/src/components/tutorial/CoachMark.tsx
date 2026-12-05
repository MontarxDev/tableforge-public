import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { coachPrefs } from "./useTutorial";

/**
 * A dismissable coach mark: finds the first visible `[data-coach~=anchor]` element, rings it and
 * floats a short tip beside it. "Got it" hides this tip; "Don't show tips again" turns tips off
 * for this user on this device (localStorage tf.coach.<userId>).
 */
export function CoachMark(props: { tipId: string; anchors: string[]; text: string; title?: string; userId: string | null | undefined; placement?: "auto" | "top" | "bottom" }) {
  const prefs = coachPrefs(props.userId);
  const [hidden, setHidden] = useState(() => {
    const p = prefs.read();
    return Boolean(p.off || p.dismissed?.includes(props.tipId));
  });
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [anchor, setAnchor] = useState<string | null>(null);

  useEffect(() => {
    const p = prefs.read();
    setHidden(Boolean(p.off || p.dismissed?.includes(props.tipId)));
  }, [props.tipId]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (hidden) return;
    let raf = 0;
    let last = "";
    const scrolled = new WeakSet<Element>();
    const find = () => {
      let found: { el: Element; a: string } | null = null;
      for (const a of props.anchors) {
        // Prefer an element that is exactly this anchor (e.g. a More-sheet
        // tile) over a catch-all like the More button that lists many.
        const els = Array.from(document.querySelectorAll(`[data-coach~="${a}"]`)).filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        const el = els.find((e) => e.getAttribute("data-coach") === a) ?? els[0];
        if (el) found = { el, a };
        if (found) break;
      }
      if (found && !scrolled.has(found.el)) {
        const r0 = found.el.getBoundingClientRect();
        if (r0.top < 0 || r0.bottom > window.innerHeight) {
          scrolled.add(found.el);
          (found.el as HTMLElement).scrollIntoView?.({ block: "center", behavior: "smooth" });
        }
      }
      const r = found?.el.getBoundingClientRect() ?? null;
      const sig = r ? `${found!.a}:${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}` : "none";
      if (sig !== last) {
        last = sig;
        setRect(r);
        setAnchor(found?.a ?? null);
      }
      raf = window.setTimeout(find, 400) as unknown as number;
    };
    find();
    return () => clearTimeout(raf);
  }, [hidden, props.anchors.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  if (hidden || !rect) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pad = 6;
  const width = Math.min(300, vw - 24);
  const tipH = 160;
  const composer = document.querySelector(".chat-form, [data-coach='chat-input']") as HTMLElement | null;
  const cr = composer?.getBoundingClientRect();
  let below = props.placement === "bottom" || (props.placement !== "top" && rect.top < vh * 0.45);
  if (props.placement === "auto" || !props.placement) {
    const tipTopIfBelow = rect.bottom + 12;
    const overlapsComposer = cr
      ? tipTopIfBelow < cr.bottom && tipTopIfBelow + tipH > cr.top
      : tipTopIfBelow + tipH > vh - 80;
    const isComposerAnchor = (anchor ?? "").includes("chat-input") || (cr && Math.abs((rect.top + rect.bottom) / 2 - (cr.top + cr.bottom) / 2) < 8);
    if (overlapsComposer || isComposerAnchor) below = false;
  }
  const left = Math.max(12, Math.min(vw - width - 12, rect.left + rect.width / 2 - width / 2));
  const arrowLeft = Math.max(16, Math.min(width - 16, rect.left + rect.width / 2 - left));
  const style: React.CSSProperties = below ? { top: rect.bottom + 12, left, width } : { bottom: vh - rect.top + 12, left, width };
  return createPortal(
    <>
      <div className="coach-ring" aria-hidden style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />
      <div className={`coach-tip ${below ? "below" : "above"}`} role="note" aria-label="Tip" style={style} data-anchor={anchor ?? ""}>
        <i className="coach-arrow" style={{ left: arrowLeft }} aria-hidden />
        {props.title && <b className="coach-title">{props.title}</b>}
        <p>{props.text}</p>
        <div className="coach-actions">
          <button
            type="button"
            className="coach-ok"
            onClick={() => {
              prefs.dismiss(props.tipId);
              setHidden(true);
            }}
          >
            Got it
          </button>
          <button
            type="button"
            className="coach-off"
            onClick={() => {
              prefs.turnOff();
              setHidden(true);
            }}
          >
            Don't show tips again
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
