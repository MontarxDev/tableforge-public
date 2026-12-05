import { useEffect, useRef, useState } from "react";
import { audioEngine } from "../audio/engine";
import { diceBus, quickRoll, reducedMotion, setQuickRoll, type DiceThrow } from "./bus";
import type { DiceEngine } from "./engine";
import { trayFor, type Tray } from "./tray";
import "./dice3d.css";

type Card = { t: DiceThrow; phase: "rolling" | "landed"; inTray?: boolean };

/** Dice stay on the table this long after the result card appears, then fade away. */
export const DICE_LINGER_MS = 2000;
/** If the physics throw never reports a landing (headless WebGL, a stalled rAF), clear anyway. */
export const DICE_THROW_TIMEOUT_MS = 5000;

/**
 * Full-screen, click-through layer that throws physical 3D dice for every server roll it is
 * handed through `diceBus`. three.js + cannon-es load lazily on the first roll, so screens that
 * never roll never download them. Quick-roll skips to the card. prefers-reduced-motion skips the tumble and shows the face.
 */
export function Dice3DLayer({ variant }: { variant: "tv" | "phone" | "full" }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<DiceEngine | null>(null);
  const loading = useRef<Promise<DiceEngine | null> | null>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [showCanvas, setShowCanvas] = useState(false);
  const [tray, setTray] = useState<Tray>(() => trayFor(variant, window.innerWidth, window.innerHeight));
  const timers = useRef<number[]>([]);

  useEffect(() => {
    const clearTimers = () => {
      timers.current.forEach((t) => clearTimeout(t));
      timers.current = [];
    };
    const later = (fn: () => void, ms: number) => timers.current.push(window.setTimeout(fn, ms));

    const getEngine = () => {
      if (engineRef.current) return Promise.resolve(engineRef.current);
      if (!loading.current) {
        loading.current = import("./engine")
          .then((m) => {
            if (!m.webglAvailable() || !canvasRef.current) return null;
            const e = new m.DiceEngine(canvasRef.current, m.paletteFor(document.documentElement.dataset.theme));
            engineRef.current = e;
            return e;
          })
          .catch(() => null);
      }
      return loading.current;
    };

    const unsub = diceBus.subscribe((t) => {
      clearTimers();
      const instant = quickRoll();
      const holdMs = variant === "phone" ? 3000 : 3600;
      if (instant) {
        setShowCanvas(false);
        setCard({ t, phase: "landed" });
        later(() => setCard(null), holdMs);
        return;
      }
      let resolveLanded!: () => void;
      let settled = false;
      const landed = new Promise<void>((r) => (resolveLanded = r));
      const finish = (engine?: DiceEngine | null, inTray = false) => {
        if (settled) return;
        settled = true;
        setCard({ t, phase: "landed", inTray });
        resolveLanded();
        later(() => setCard(null), holdMs);
        later(() => setShowCanvas(false), DICE_LINGER_MS);
        if (engine) later(() => engine.fadeOut(), DICE_LINGER_MS + 700);
      };
      diceBus.setPending(landed, 7000);
      setCard({ t, phase: "rolling" });
      setShowCanvas(true);
      later(() => {
        if (!settled) {
          setShowCanvas(false);
          finish(engineRef.current, false);
        }
      }, DICE_THROW_TIMEOUT_MS);
      void getEngine().then(async (engine) => {
        if (!engine) {
          setShowCanvas(false);
          finish(null, false);
          return;
        }
        const m = await import("./engine");
        engine.setPalette(m.paletteFor(document.documentElement.dataset.theme));
        const tr = trayFor(variant, window.innerWidth, window.innerHeight);
        setTray(tr);
        engine.setTray({ x0: 0, y0: 0, x1: 1, y1: 1 });
        const seed = [...t.id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
        const res = engine.throw(t.dice, { seed, flourish: t.crit ? "crit" : t.fumble ? "fumble" : null, skipTumble: reducedMotion() });
        await res.landed;
        if (settled) return;
        if (!reducedMotion()) await new Promise<void>((r) => window.setTimeout(r, 280));
        if (settled) return;
        // What the dice actually show (used by the browser tests to check the faces match the server).
        document.documentElement.dataset.diceTop = engine.topLabels().join(",");
        document.documentElement.dataset.diceAt = engine
          .screenPositions()
          .map((p) => `${Math.round(p.x)}:${Math.round(p.y)}`)
          .join(",");
        finish(engine, true);
      });
    });
    const onResize = () => {
      const tr = trayFor(variant, window.innerWidth, window.innerHeight);
      setTray(tr);
      requestAnimationFrame(() => engineRef.current?.setTray({ x0: 0, y0: 0, x1: 1, y1: 1 }));
    };
    window.addEventListener("resize", onResize);
    return () => {
      unsub();
      clearTimers();
      window.removeEventListener("resize", onResize);
      engineRef.current?.dispose();
      engineRef.current = null;
      loading.current = null;
    };
  }, [variant]);

  const t = card?.t;
  const dismiss = () => {
    setCard(null);
    setShowCanvas(false);
    engineRef.current?.fadeOut();
  };
  useEffect(() => {
    if (!card) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        dismiss();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [card]);
  const kind = t ? (/sav(e|ing)/i.test(t.label) ? "Saving Throw" : /attack/i.test(t.label) ? "Attack Roll" : "Check") : "";
  return (
    <div className={`d3-layer d3-${variant}${card ? " has-moment" : ""}`} aria-live="polite">
      {card && (
        <button
          type="button"
          className="d3-scrim"
          data-testid="dice-scrim"
          aria-label="Skip dice moment"
          title="Tap to skip"
          onClick={dismiss}
        />
      )}
      <div
        className={`d3-tray${showCanvas ? " on" : ""}`}
        aria-hidden
        style={{ left: `${tray.x0 * 100}%`, top: `${tray.y0 * 100}%`, width: `${(tray.x1 - tray.x0) * 100}%`, height: `${(tray.y1 - tray.y0) * 100}%` }}
      />
      <canvas
        ref={canvasRef}
        className={`d3-canvas${showCanvas ? " on" : ""}`}
        aria-hidden
        style={{ left: `${tray.x0 * 100}%`, top: `${tray.y0 * 100}%`, width: `${(tray.x1 - tray.x0) * 100}%`, height: `${(tray.y1 - tray.y0) * 100}%` }}
      />
      {t && card?.phase === "landed" && (
        <RollSequence t={t} kind={kind} inTray={card.inTray} tray={tray} onDismiss={dismiss} />
      )}
      {t && card?.phase === "rolling" && <span className="sr-only">Rolling {t.label}…</span>}
    </div>
  );
}

function playTick() {
  const eng = audioEngine();
  if (!eng.unlocked || eng.mix.muted || !eng.ctx) return;
  const ctx = eng.ctx;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "triangle";
  o.frequency.value = 740;
  const now = ctx.currentTime;
  const vol = Math.max(0.001, 0.12 * eng.mix.master * eng.mix.sfx);
  g.gain.setValueAtTime(0.0001, now);
  g.gain.exponentialRampToValueAtTime(vol, now + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
  o.connect(g).connect(ctx.destination);
  o.start(now);
  o.stop(now + 0.1);
}

/** "STR −1" when the label is just the name; leave a label that already carries its sign. */
export function modifierLine(p: { label: string; value: number }): string {
  if (/[+\u2212-]\s*\d/.test(p.label)) return p.label;
  const sign = p.value > 0 ? "+" : "\u2212";
  return `${p.label} ${sign}${Math.abs(p.value)}`;
}

/** One beat per number: the natural, then each modifier, then the total. */
export function rollSequenceState(
  step: number,
  natural: number,
  parts: { label: string; value: number }[],
  total: number,
): { big: number; chips: string[]; settled: boolean } {
  if (parts.length === 0) return { big: total, chips: [String(natural)], settled: true };
  const revealed = Math.min(Math.max(0, step), parts.length);
  const settled = step > parts.length;
  const chips = [String(natural), ...parts.slice(0, revealed).map((p) => modifierLine(p))];
  if (settled) chips.push(`= ${natural + parts.reduce((n, p) => n + p.value, 0)}`);
  return { big: settled ? total : natural, chips, settled };
}

/** Natural roll, then each modifier, then the total. A tick marks every step. */
function RollSequence(props: { t: DiceThrow; kind: string; inTray?: boolean; tray: Tray; onDismiss: () => void }) {
  const { t } = props;
  const parts = t.parts ?? [];
  const natural = t.natural ?? t.dice.filter((d) => d.kept !== false).reduce((n, d) => n + d.value, 0);
  const reduce = reducedMotion();
  const [step, setStep] = useState(reduce ? parts.length + 1 : 0);
  useEffect(() => {
    if (reduce) return;
    playTick();
    if (step > parts.length) return;
    const id = window.setTimeout(() => setStep((n) => n + 1), 480);
    return () => window.clearTimeout(id);
  }, [step, parts.length, t.id, reduce]);
  const frame = rollSequenceState(step, natural, parts, t.total);
  const dcKnown = t.dc != null && t.showDc !== false;
  const seal = frame.settled && t.success === true ? "Success" : frame.settled && t.success === false ? "Fail" : t.crit ? "Natural 20" : t.fumble ? "Natural 1" : null;
  return (
    <div
      key={t.id}
      className={`d3-card${t.crit ? " crit" : t.fumble ? " fumble" : ""}${t.success === true ? " ok" : t.success === false ? " fail" : ""}${props.inTray ? " over-tray" : ""}`}
      role="status"
      data-testid="dice-result-card"
      data-step={step}
      title="Tap to dismiss"
      onClick={props.onDismiss}
      style={props.inTray ? { top: `calc(${props.tray.y1 * 100}% + 0.4rem)`, bottom: "auto" } : undefined}
    >
      <p className="d3-kind">{props.kind}</p>
      <span className="d3-label">
        {t.who ? `${t.who} · ` : ""}
        {t.label}
      </span>
      {dcKnown && <span className="d3-dc-plaque">{/ac\b|armor/i.test(t.label) ? "AC" : "DC"} {t.dc}</span>}
      <b className={`d3-total${t.crit ? " nat20" : t.fumble ? " nat1" : ""}`}>{frame.big}</b>
      <ol className="d3-mods">
        {frame.chips.map((chip, i) => (
          <li key={`${i}-${chip}`}>{chip}</li>
        ))}
      </ol>
      {seal && <em className="d3-seal">{seal}</em>}
      {frame.settled && t.detail && <small>{t.detail}</small>}
    </div>
  );
}

export function QuickRollToggle({ compact }: { compact?: boolean }) {
  const [on, setOn] = useState(quickRoll);
  useEffect(() => {
    const f = (e: Event) => setOn(Boolean((e as CustomEvent).detail));
    window.addEventListener("tf:dice-quick", f);
    return () => window.removeEventListener("tf:dice-quick", f);
  }, []);
  return (
    <label className={`d3-quick${compact ? " compact" : ""}`} title="Skip the 3D dice animation and show results instantly">
      <input type="checkbox" checked={on} onChange={(e) => setQuickRoll(e.target.checked)} />
      <span>Quick rolls</span>
    </label>
  );
}
