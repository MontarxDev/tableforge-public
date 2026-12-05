import { useEffect, useRef, type ReactNode } from "react";

/**
 * DM Battle view header: clock, stage bar, quick sound and rules in one wrapping row, with the
 * turn order under it. Its height is published as --dm-top-h so the map starts below it
 * (nothing covers the top of the map at 1280px).
 */
export function DmBattleTop(props: { strips: ReactNode; turnOrder?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty("--dm-top-h", `${Math.ceil(el.getBoundingClientRect().height)}px`);
    set();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(set) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      root.style.removeProperty("--dm-top-h");
    };
  }, []);
  return (
    <div className="dm-battle-top" ref={ref} data-testid="dm-battle-top">
      <div className="dm-battle-strips">{props.strips}</div>
      {props.turnOrder ? <div className="stage-init dm-battle-init" data-testid="stage-init">{props.turnOrder}</div> : null}
    </div>
  );
}
