import { useEffect } from "react";
import { createPortal } from "react-dom";
import { SpellbookPanel } from "./SpellbookPanel";
import "./spellbook.css";

/** Full-screen spellbook (phone-first); a bottom sheet on small screens, a centered tome on desktop. */
export function SpellbookSheet(props: {
  open: boolean;
  onClose: () => void;
  characterId: string;
  catalogId: string;
  sessionId?: string | null;
  readOnly?: boolean;
  onTableEvent?: (text: string) => void;
  onSheetChanged?: () => void;
}) {
  useEffect(() => {
    if (!props.open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [props.open, props.onClose]);
  if (!props.open) return null;
  return createPortal(
    <div className="sb-overlay" role="dialog" aria-modal="true" aria-label="Spellbook" onClick={props.onClose}>
      <div className="sb-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sb-grabber" aria-hidden />
        <button type="button" className="sb-close secondary" onClick={props.onClose} aria-label="Close spellbook">
          ✕
        </button>
        <SpellbookPanel
          characterId={props.characterId}
          catalogId={props.catalogId}
          sessionId={props.sessionId}
          readOnly={props.readOnly}
          onTableEvent={props.onTableEvent}
          onSheetChanged={props.onSheetChanged}
        />
      </div>
    </div>,
    document.body,
  );
}

/** Floating "Spellbook" button for phones (hidden on wide screens where the tab is visible). */
export function SpellbookFab(props: { onClick: () => void; concentrating?: boolean }) {
  // Portaled so page stacking contexts (panels, portraits) can't cover it.
  return createPortal(
    <button type="button" className="sb-fab" onClick={props.onClick} aria-label="Open spellbook">
      <BookIcon />
      <span>Spellbook</span>
      {props.concentrating && <i className="sb-fab-conc" aria-label="Concentrating" />}
    </button>,
    document.body,
  );
}

export function BookIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4 5.5C4 4.1 5.1 3 6.5 3H20v15H6.5C5.1 18 4 19.1 4 20.5v-15Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M4 20.5C4 21.9 5.1 23 6.5 23H20v-5" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M12 6.5l1.1 2.4 2.4 1.1-2.4 1.1L12 13.5l-1.1-2.4L8.5 10l2.4-1.1L12 6.5Z" fill="currentColor" />
    </svg>
  );
}
