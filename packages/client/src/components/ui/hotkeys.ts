/** Keyboard helpers for the Gilded Tome HUD. */

export function isEditableHotkeyTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el.isContentEditable);
}

/** Index 0–9 for keys 1–9 and 0 (0 is the tenth slot). */
export function digitHotkeyIndex(e: KeyboardEvent): number | null {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  if (e.key === "0") return 9;
  if (e.key >= "1" && e.key <= "9") return Number(e.key) - 1;
  return null;
}

export function isSpaceHotkey(e: KeyboardEvent): boolean {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
  return e.key === " " || e.code === "Space";
}
