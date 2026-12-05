import { useEffect, useState } from "react";

/** Side-by-side table: one pane from 900px. Phone stays a column below that. */
export const STAGE_QUERY = "(min-width: 900px)";

export function stageMatches(width: number): boolean {
  return width >= 900;
}

/** Phone under 600, large phone 600–899, then the desktop tiers. */
export function layoutTier(width: number): "phone" | "large-phone" | "side" | "desk" | "wide" | "ultra" {
  if (width >= 2560) return "ultra";
  if (width >= 1680) return "wide";
  if (width >= 1280) return "desk";
  if (width >= 900) return "side";
  if (width >= 600) return "large-phone";
  return "phone";
}

/** Right-pane width. 0 below the side-by-side tier. */
export function paneWidth(width: number): number {
  if (width >= 2560) return 640;
  if (width >= 1680) return 420;
  if (width >= 1280) return 380;
  if (width >= 900) return 320;
  return 0;
}

/** How many side panes the width can hold (the map stays in the middle). */
export function paneCount(width: number): number {
  if (width >= 2560) return 3;
  if (width >= 1680) return 2;
  if (width >= 900) return 1;
  return 0;
}

/**
 * Turns on the side-by-side stage at 900px and wider, and sets
 * `data-layout` on <html> so CSS and tests can see the mode.
 * Pass false on phone and TV surfaces so they keep their own layouts.
 */
export function useStageLayout(enabled: boolean): boolean {
  const [stage, setStage] = useState(() => {
    if (!enabled || typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia(STAGE_QUERY).matches;
  });

  useEffect(() => {
    if (!enabled || typeof window === "undefined" || !window.matchMedia) {
      setStage(false);
      return;
    }
    const mq = window.matchMedia(STAGE_QUERY);
    const onChange = () => setStage(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [enabled]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const html = document.documentElement;
    if (stage) html.dataset.layout = "stage";
    else html.dataset.layout = "column";
    const tier = () => {
      html.dataset.tier = layoutTier(window.innerWidth);
    };
    tier();
    window.addEventListener("resize", tier);
    return () => {
      delete html.dataset.layout;
      delete html.dataset.tier;
      window.removeEventListener("resize", tier);
    };
  }, [stage]);

  return enabled && stage;
}
