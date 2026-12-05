/**
 * DM view switcher for the Gilded Tome stage.
 *
 * Shortcuts are Alt+1–6, not bare 1–5. Bare digit keys already arm hotbar
 * slots (see digitHotkeyIndex in hotkeys.ts), so a modifier is required.
 * Alt is ignored by digitHotkeyIndex, so the two never fire together.
 * Shortcuts are also ignored while typing in an input, textarea, or
 * contenteditable field.
 */
import { isEditableHotkeyTarget } from "../ui/hotkeys";

export const DM_VIEWS = [
  { id: "battle", label: "Battle", key: "1" },
  { id: "encounter", label: "Encounter", key: "2" },
  { id: "prep", label: "Prep", key: "3" },
  { id: "story", label: "Story", key: "4" },
  { id: "preview", label: "Preview", key: "5" },
  { id: "build", label: "Build", key: "6" },
] as const;

export type DmView = (typeof DM_VIEWS)[number]["id"];

export const DM_VIEW_STORAGE_KEY = "tf-dm-view";
/** Shown on the tab keycaps and in help text. */
export const DM_VIEW_SHORTCUT = "Alt+1–6";

export function isDmView(v: unknown): v is DmView {
  return typeof v === "string" && DM_VIEWS.some((x) => x.id === v);
}

export function readDmView(): DmView {
  try {
    const v = sessionStorage.getItem(DM_VIEW_STORAGE_KEY);
    if (isDmView(v)) return v;
  } catch {
    /* ignore */
  }
  return "battle";
}

export function writeDmView(v: DmView): void {
  try {
    sessionStorage.setItem(DM_VIEW_STORAGE_KEY, v);
  } catch {
    /* ignore */
  }
}

/**
 * Map a keydown to a DM view. Only Alt+Digit1–6 (no Ctrl/Meta).
 * Uses event.code so layout-specific alt-glyphs still work.
 */
export function dmViewFromHotkey(e: KeyboardEvent): DmView | null {
  if (isEditableHotkeyTarget(e.target)) return null;
  if (!e.altKey || e.ctrlKey || e.metaKey) return null;
  const m = /^Digit([1-6])$/.exec(e.code);
  if (!m) return null;
  return DM_VIEWS[Number(m[1]) - 1]!.id;
}
