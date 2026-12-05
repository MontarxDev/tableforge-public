import { useEffect, type RefObject } from "react";

/**
 * Desktop + tablet "app shell" breakpoint: wide/tall enough for map + chat + sidebar.
 * Lowered to 768 so iPad portrait/landscape can DM in a fitted layout.
 */
export const FIT_QUERY = "(min-width: 768px) and (min-height: 600px)";
export const FIT_MIN = 480;
const BOTTOM_GAP = 12;

/** Height for the table's main row so it ends at the bottom of the viewport (never below FIT_MIN). */
export function fitHeight(viewportH: number, top: number, min = FIT_MIN, gap = BOTTOM_GAP): number {
  return Math.max(min, Math.round(viewportH - top - gap));
}

/**
 * Keeps `--tf-fit-h` on the element equal to the space from its top (at scroll 0) to the bottom of the
 * window, and toggles the `fit` class on desktop/tablet. The chat column then fills the screen (map shares
 * it with the chat; the ruling card and composer stay on screen) and the sidebar scrolls on its own.
 */
export function useFitHeight(ref: RefObject<HTMLElement | null>, key?: unknown) {
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia(FIT_QUERY);
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const on = mq.matches;
        el.classList.toggle("fit", on);
        if (!on) return el.style.removeProperty("--tf-fit-h");
        const top = el.getBoundingClientRect().top + window.scrollY;
        el.style.setProperty("--tf-fit-h", `${fitHeight(window.innerHeight, top)}px`);
      });
    };
    update();
    window.addEventListener("resize", update);
    mq.addEventListener?.("change", update);
    // The header above (title row, dice strip with its result box) can change height.
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    for (let s = el.previousElementSibling; s; s = s.previousElementSibling) ro?.observe(s);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", update);
      mq.removeEventListener?.("change", update);
      ro?.disconnect();
    };
  }, [ref, key]);
}
