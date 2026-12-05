import { useCallback, useEffect, useState } from "react";
import { canReadAloud, readAloud } from "./readAloud";
import "./journal.css";

export type RecapView = { sessionId: string; title: string; beats: Array<{ title: string; text: string; artUrl?: string | null; entryId?: string | null }>; text: string; source?: string; status?: "draft" | "published" };

const TITLE_MS = 3600;
const BEAT_MS = 7200;

/** Portrait-shaped art (NPC busts, PC portraits, monster plates) is framed rather than full-bleed. */
export function isBust(url: string | null | undefined) {
  return !!url && /\/(npc-art|art\/npcs|art\/portraits|art\/monsters)\//.test(url);
}

function reduced() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * "Previously on…" — a cinematic sequence of 4–8 illustrated beats for the table screen and
 * full view. Auto-advances with slow Ken Burns pans (fade only under reduced motion); arrow
 * keys step, Escape or Skip closes. Text is exposed for the voice system ("Read aloud").
 */
export function RecapOverlay(props: { recap: RecapView; onClose: () => void; variant?: "tv" | "full" }) {
  const { recap } = props;
  const [i, setI] = useState(-1); // -1 = title card
  const n = recap.beats.length;
  const { onClose } = props;
  const next = useCallback(() => {
    if (i + 1 >= n) onClose();
    else setI(i + 1);
  }, [i, n, onClose]);
  const prev = useCallback(() => setI((x) => Math.max(-1, x - 1)), []);

  useEffect(() => {
    const t = window.setTimeout(next, i < 0 ? TITLE_MS : BEAT_MS);
    return () => window.clearTimeout(t);
  }, [i, next]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" || e.key === " " || e.key === "Enter") (e.preventDefault(), next());
      else if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, onClose]);

  const still = reduced();
  const beat = i >= 0 ? recap.beats[i] : null;
  // Title card prefers a landscape (scene) image; portrait busts would crop to a chin full-bleed.
  const firstScene = recap.beats.find((b) => b.artUrl && !isBust(b.artUrl))?.artUrl || recap.beats.find((b) => b.artUrl)?.artUrl || "";
  const bgFor = (k: number) => (k < 0 ? firstScene : recap.beats[k]?.artUrl || firstScene);
  const bust = beat?.artUrl && isBust(beat.artUrl) ? beat.artUrl : null;
  return (
    <div className={`recap-root ${props.variant ?? "tv"}${still ? " still" : ""}`} role="dialog" aria-modal="true" aria-label={recap.title} data-recap-text={recap.text}>
      <div className="recap-stage" aria-hidden>
        {[-1, ...recap.beats.map((_, k) => k)].map((k) => (
          <div
            key={k}
            className={`recap-layer kb-${(k + 3) % 3}${k === i ? " on" : ""}${isBust(bgFor(k)) ? " bust" : ""}`}
            style={{ backgroundImage: bgFor(k) ? `url("${bgFor(k)}")` : undefined }}
          />
        ))}
        <div className="recap-scrim" />
        {bust && <img key={bust} className="recap-bust" src={bust} alt="" />}
      </div>
      {i < 0 ? (
        <div className="recap-title" key="t">
          <div className="recap-kicker">Last time at the table</div>
          <h2>{recap.title}</h2>
        </div>
      ) : (
        <div className={`recap-beat${bust ? " has-bust" : ""}`} key={i} aria-live="polite">
          <div className="recap-beat-n">
            {i + 1} / {n}
          </div>
          <h3>{beat!.title}</h3>
          <p>{beat!.text}</p>
        </div>
      )}
      <div className="recap-bar">
        <div className="recap-dots" aria-hidden>
          {recap.beats.map((_, k) => (
            <span key={k} className={k < i ? "done" : k === i ? "on" : ""} style={k === i ? { animationDuration: `${BEAT_MS}ms` } : undefined} />
          ))}
        </div>
        <div className="recap-ctrls">
          <button type="button" className="secondary small" onClick={prev} aria-label="Previous beat" disabled={i < 0}>
            ‹
          </button>
          <button type="button" className="secondary small" onClick={next} aria-label="Next beat">
            ›
          </button>
          {canReadAloud() && (
            <button type="button" className="secondary small" onClick={() => readAloud(recap.text)}>
              Read aloud
            </button>
          )}
          <button type="button" className="small" onClick={props.onClose}>
            Skip recap
          </button>
        </div>
      </div>
    </div>
  );
}

/** Summary card (phones, journal): title, beats with thumbnails, read aloud / replay. */
export function RecapCard(props: { recap: RecapView; compact?: boolean; onReplay?: () => void; onEdit?: () => void }) {
  const [open, setOpen] = useState(!props.compact);
  const r = props.recap;
  const hero = r.beats.find((b) => b.artUrl)?.artUrl;
  return (
    <section className={`recap-card${props.compact ? " compact" : ""}`} aria-label={r.title}>
      <button type="button" className="recap-card-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {hero && <img src={hero} alt="" />}
        <span className="recap-card-titles">
          <span className="recap-kicker">Previously on…</span>
          <span className="recap-card-title">{r.title.replace(/^Previously (on|in) /i, "").replace(/…$/, "") || r.title}</span>
        </span>
        <span className="recap-card-toggle" aria-hidden>
          {open ? "▴" : "▾"}
        </span>
      </button>
      {open && (
        <>
          <ol className="recap-card-beats">
            {r.beats.map((b, k) => (
              <li key={k}>
                {b.artUrl && <img src={b.artUrl} alt="" loading="lazy" />}
                <span>
                  <b>{b.title}</b> {b.text}
                </span>
              </li>
            ))}
          </ol>
          <div className="row recap-card-actions">
            {canReadAloud() && (
              <button type="button" className="secondary small" onClick={() => readAloud(r.text)}>
                Read aloud
              </button>
            )}
            {props.onReplay && (
              <button type="button" className="secondary small" onClick={props.onReplay}>
                Play on screen
              </button>
            )}
            {props.onEdit && (
              <button type="button" className="secondary small" onClick={props.onEdit}>
                Edit
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
