/**
 * Token name plates that never pile on top of each other (phones especially, where tokens sit
 * shoulder to shoulder at ~40 px per square).
 *
 * - Every plate is capped to roughly its token's width (+ a little) and truncated with "…".
 * - The selected token (tap it) always shows its full name, drawn last; your own token and the
 *   active combatant come next, then PCs, then everyone else.
 * - A plate that would overlap one already placed tries the slot above its token (only if that
 *   doesn't cover another creature); otherwise it is skipped — the name is one tap away (selection
 *   shows it in full, plus the token card).
 */
export type LabelItem = {
  id: string;
  text: string;
  /** Token centre x and the plate's preferred top (below the token) / alternate bottom (above it). */
  cx: number;
  below: number;
  above: number;
  /** Footprint width in px (size × cell). */
  tokenW: number;
  priority: number;
  /** Selected: full name, never truncated, always placed. */
  full?: boolean;
};
export type PlacedLabel = { id: string; text: string; x: number; y: number; w: number; h: number; full: boolean };

const ELL = "…";

export function fitText(text: string, maxW: number, measure: (s: string) => number): string {
  if (measure(text) <= maxW) return text;
  let lo = 0,
    hi = text.length;
  // Longest prefix (trimmed) that fits with an ellipsis.
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(text.slice(0, mid).trimEnd() + ELL) <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? text.slice(0, lo).trimEnd() + ELL : text.charAt(0) + ELL;
}

/**
 * Phase 4.1: shorter forms tried before an ellipsis, so "Goblin lookout 2" reads "Goblin 2" instead
 * of "Goblin l…" (the number is what tells two goblins apart).
 */
export function shortForms(text: string): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length < 2) return [];
  const last = words[words.length - 1]!;
  const out: string[] = [];
  if (/^\d+$|^[A-Z]$/.test(last)) {
    out.push(`${words[0]} ${last}`);
    out.push(`${words[0]!.slice(0, 4)} ${last}`);
  } else {
    out.push(words[0]!);
  }
  return out;
}

export function fitLabel(text: string, maxW: number, measure: (s: string) => number): string {
  if (measure(text) <= maxW) return text;
  for (const s of shortForms(text)) if (measure(s) <= maxW) return s;
  const forms = shortForms(text);
  return fitText(forms[0] ?? text, maxW, measure);
}

type Rect = { x: number; y: number; w: number; h: number };

export function layoutLabels(items: LabelItem[], o: { measure: (s: string) => number; h: number; pad?: number; gap?: number; discs?: (Rect & { id: string })[] }): PlacedLabel[] {
  const pad = o.pad ?? 4,
    gap = o.gap ?? 2;
  const order = [...items].sort((a, b) => Number(Boolean(b.full)) - Number(Boolean(a.full)) || b.priority - a.priority || a.below - b.below || a.cx - b.cx);
  const placed: PlacedLabel[] = [];
  const hits = (x: number, y: number, w: number) =>
    placed.some((p) => x < p.x + p.w + gap && x + w + gap > p.x && y < p.y + p.h + gap && y + o.h + gap > p.y);
  for (const it of order) {
    const maxW = it.full ? Infinity : Math.max(it.tokenW * 1.35, 40) - pad * 2;
    const text = it.full ? it.text : fitLabel(it.text, maxW, o.measure);
    const w = o.measure(text) + pad * 2;
    const x = it.cx - w / 2;
    if (it.full || !hits(x, it.below, w)) placed.push({ id: it.id, text, x, y: it.below, w, h: o.h, full: Boolean(it.full) });
    else if (!hits(x, it.above - o.h, w) && !(o.discs ?? []).some((d) => d.id !== it.id && x < d.x + d.w && x + w > d.x && it.above - o.h < d.y + d.h && it.above > d.y)) placed.push({ id: it.id, text, x, y: it.above - o.h, w, h: o.h, full: false });
  }
  // Draw order: the full (selected) plate last so it sits on top.
  return placed.sort((a, b) => Number(a.full) - Number(b.full));
}
