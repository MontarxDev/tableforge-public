import { useEffect, useRef, useState } from "react";
import "./cinematic.css";

export type SceneView = {
  url: string;
  title: string;
  source: "generated" | "preset" | "upload";
  mood?: string | null;
} | null;

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/**
 * Cinematic scene backdrop: two stacked layers crossfade when the scene changes (the new image
 * is preloaded first), and the front layer drifts with a slow Ken Burns pan. The pan and the
 * crossfade are disabled under prefers-reduced-motion (CSS).
 */
export function SceneBackdrop(props: { scene: SceneView; pending?: boolean; variant: "tv" | "full" | "thumb"; caption?: boolean }) {
  const url = props.scene?.url ?? null;
  const [layers, setLayers] = useState<{ a: string | null; b: string | null; front: "a" | "b" }>({ a: url, b: null, front: "a" });
  const latest = useRef(url);
  latest.current = url;

  useEffect(() => {
    if (url === (layers.front === "a" ? layers.a : layers.b)) return;
    if (!url) {
      setLayers((l) => ({ ...l, a: null, b: null }));
      return;
    }
    const img = new Image();
    const swap = () => {
      if (latest.current !== url) return;
      setLayers((l) => {
        const back = l.front === "a" ? "b" : "a";
        return { ...l, [back]: url, front: back };
      });
    };
    img.onload = swap;
    img.onerror = swap;
    img.src = url;
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!url && !layers.a && !layers.b) return null;

  if (props.variant === "thumb") {
    return (
      <figure className="scene-thumb" aria-label={props.scene ? `Scene: ${props.scene.title}` : "Scene"}>
        {url && <img src={url} alt="" loading="lazy" onError={(e) => ((e.target as HTMLImageElement).style.visibility = "hidden")} />}
        {props.scene && (
          <figcaption>
            <span className="scene-thumb-kicker">Scene</span>
            <span className="scene-thumb-title">{props.scene.title}</span>
            {props.pending && <span className="scene-painting">painting…</span>}
          </figcaption>
        )}
      </figure>
    );
  }

  const layer = (k: "a" | "b") => {
    const u = layers[k];
    if (!u) return null;
    return (
      <div
        key={`${k}-${u}`}
        className={`scene-layer kb-${hash(u) % 3}${layers.front === k ? " on" : ""}`}
        style={{ backgroundImage: `url("${u}")` }}
        aria-hidden
      />
    );
  };

  return (
    <div className={`scene-backdrop ${props.variant}`} aria-hidden={!props.caption}>
      {layer("a")}
      {layer("b")}
      <div className="scene-scrim" aria-hidden />
      {props.caption && props.scene && (
        <div className="scene-caption">
          <span className="scene-caption-mark" aria-hidden>
            ◈
          </span>
          <span>{props.scene.title}</span>
          {props.pending && <span className="scene-painting">painting the scene…</span>}
        </div>
      )}
    </div>
  );
}
