import { useEffect, useRef, useState, type CSSProperties } from "react";

/**
 * `<img>` that crossfades when `src` changes (e.g. the preset NPC face is replaced by the
 * finished painting): the old picture stays until the new one has loaded, then the new one
 * fades in on top. No flash of empty frame; instant under prefers-reduced-motion.
 */
export function FadeImg(props: { src: string | null | undefined; alt?: string; className?: string; style?: CSSProperties; loading?: "lazy" | "eager" }) {
  const [shown, setShown] = useState(props.src ?? "");
  const [prev, setPrev] = useState<string | null>(null);
  const [fading, setFading] = useState(false);
  const want = useRef(props.src ?? "");

  useEffect(() => {
    const next = props.src ?? "";
    want.current = next;
    if (!next || next === shown) return;
    if (!shown) {
      setShown(next);
      return;
    }
    const img = new Image();
    img.onload = img.onerror = () => {
      if (want.current !== next) return;
      setPrev(shown);
      setShown(next);
      setFading(true);
    };
    img.src = next;
  }, [props.src]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!fading) return;
    const t = window.setTimeout(() => {
      setFading(false);
      setPrev(null);
    }, 900);
    return () => window.clearTimeout(t);
  }, [fading, shown]);

  if (!shown) return null;
  return (
    <span className={`fade-img${props.className ? ` ${props.className}` : ""}`} style={props.style}>
      {prev && <img className="fade-img-prev" src={prev} alt="" aria-hidden />}
      <img key={shown} className={`fade-img-cur${fading ? " in" : ""}`} src={shown} alt={props.alt ?? ""} loading={props.loading} />
    </span>
  );
}
