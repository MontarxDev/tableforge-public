/** Per-display text scale. 100 / 115 / 130. Stored on this screen, not on the table. */
export const TEXT_SIZES = [100, 115, 130] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

const KEY = "tf-text-size";

export function readTextSize(): TextSize {
  try {
    const n = Number(localStorage.getItem(KEY));
    if (n === 115 || n === 130) return n;
  } catch {
    /* ignore */
  }
  return 100;
}

export function applyTextSize(pct: TextSize): void {
  if (typeof document === "undefined") return;
  document.documentElement.style.setProperty("--tf-text", String(pct / 100));
  try {
    localStorage.setItem(KEY, String(pct));
  } catch {
    /* ignore */
  }
}
