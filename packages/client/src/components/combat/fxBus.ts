import type { CombatFx } from "@tableforge/shared";

type Listener = (fx: CombatFx[]) => void;
const listeners = new Set<Listener>();
let userReduced = false;

/** Combat VFX bus (Phase 3.4): the table stream pushes engine-emitted fx; map layers subscribe. */
export const fxBus = {
  emit(fx: CombatFx[]) {
    if (!fx?.length) return;
    for (const l of listeners) {
      try {
        l(fx);
      } catch {
        /* a broken layer never stops the others */
      }
    }
  },
  on(l: Listener) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  /** The device's "Reduce motion" toggle (voice settings), on top of the OS preference. */
  setReducedMotion(v: boolean) {
    userReduced = v;
    if (typeof document !== "undefined") document.documentElement.dataset.reducedMotion = v ? "true" : "false";
  },
};

export function reducedMotion(): boolean {
  if (userReduced) return true;
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}
