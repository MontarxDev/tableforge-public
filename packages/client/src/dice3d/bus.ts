import { diceForRoll, type DieSpec } from "@tableforge/shared";

/**
 * Tiny pub/sub between whoever sees a roll (TablePage's live stream) and the 3D dice layer, plus
 * a "wait until the dice land" hook so crit SFX, cinematic cards and result toasts don't spoil the
 * result before the dice stop rolling.
 */
export type DiceThrow = {
  id: string;
  dice: DieSpec[];
  total: number;
  label: string;
  who?: string;
  crit: boolean;
  fumble: boolean;
  /** Roll details for the result card (modifier etc.). */
  detail?: string;
  /** Face value before modifiers (the kept die, or the sum of the dice). */
  natural?: number;
  parts?: { label: string; value: number }[];
  dc?: number | null;
  showDc?: boolean;
  /** True/false when the DC is known; null when there is nothing to beat. */
  success?: boolean | null;
};

type Listener = (t: DiceThrow) => void;
const listeners = new Set<Listener>();
let pending: Promise<void> | null = null;
let pendingUntil = 0;
const seen = new Set<string>();

const QUICK_KEY = "tf.dice.quick";

export function quickRoll(): boolean {
  try {
    return localStorage.getItem(QUICK_KEY) === "1";
  } catch {
    return false;
  }
}
export function setQuickRoll(on: boolean) {
  try {
    localStorage.setItem(QUICK_KEY, on ? "1" : "0");
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new CustomEvent("tf:dice-quick", { detail: on }));
}
export function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export const diceBus = {
  subscribe(fn: Listener) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  get active() {
    return listeners.size > 0;
  },
  /** Announce a roll. Returns false if nobody animates it (no layer, duplicate, nothing to show). */
  throw(t: DiceThrow): boolean {
    if (!listeners.size || !t.dice.length || seen.has(t.id)) return false;
    seen.add(t.id);
    if (seen.size > 200) seen.delete(seen.values().next().value as string);
    listeners.forEach((fn) => fn(t));
    return true;
  },
  /** The layer reports when the current throw lands. */
  setPending(p: Promise<void>, maxMs: number) {
    pendingUntil = Date.now() + maxMs;
    const mine = p.finally(() => {
      if (pending === mine) pending = null;
    });
    pending = mine;
  },
  /** Run after the dice currently rolling have landed (immediately if none). */
  afterLanding(fn: () => void) {
    if (pending && Date.now() < pendingUntil) {
      const cap = new Promise<void>((r) => setTimeout(r, Math.max(0, pendingUntil - Date.now())));
      void Promise.race([pending, cap]).then(fn);
    } else fn();
  },
};

/** Normalise a server `roll` event / roll_dice tool result into a throw. */
export function throwFromRoll(id: string, p: any): DiceThrow | null {
  if (!p) return null;
  const dice = diceForRoll({ expr: p.expr, dice: p.dice, rolls: p.rolls, kept: p.kept, mode: p.mode });
  if (!dice.length) return null;
  const mod = Number(p.modifier ?? 0);
  const modTxt = mod ? ` ${mod > 0 ? "+" : "−"} ${Math.abs(mod)}` : "";
  const natural = dice.filter((d) => d.kept !== false).reduce((n, d) => n + d.value, 0);
  const parts = Array.isArray(p.parts) && p.parts.length
    ? p.parts.map((x: { label?: string; value?: number }) => ({ label: String(x.label ?? "modifier"), value: Number(x.value) || 0 }))
    : mod ? [{ label: "modifier", value: mod }] : [];
  const total = Number(p.total ?? natural + parts.reduce((n: number, x: { value: number }) => n + x.value, 0));
  const dc = p.dc == null || p.dc === "" || Number.isNaN(Number(p.dc)) ? null : Number(p.dc);
  const showDc = p.showDc !== false;
  const success = typeof p.success === "boolean" ? p.success : dc == null || !showDc ? null : total >= dc;
  return {
    id,
    dice,
    total,
    label: String(p.label ?? p.expr ?? "Roll"),
    who: p.characterName ?? undefined,
    crit: Boolean(p.nat20) || natural === 20 && dice.some((d) => d.sides === 20 && d.kept !== false && d.value === 20),
    fumble: Boolean(p.nat1) || (natural === 1 && dice.some((d) => d.sides === 20 && d.kept !== false && d.value === 1)),
    detail: dice.length > 1 && p.mode && p.mode !== "normal" ? `${p.mode === "advantage" ? "Advantage" : "Disadvantage"} · kept ${p.kept}${modTxt}` : modTxt ? `${(p.dice ?? p.rolls ?? []).join(" + ")}${modTxt}` : undefined,
    natural,
    parts,
    dc,
    showDc,
    success,
  };
}
