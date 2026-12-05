import { useEffect, useRef, useState } from "react";
import type { CombatFx } from "@tableforge/shared";
import { fxBus, reducedMotion } from "./fxBus";
import "./fx.css";

type Tok = { id: string; name: string; x: number; y: number; size?: number; combatantId?: string | null; characterId?: string | null };
type View = { s: number; ox: number; oy: number };
type Live = CombatFx & { born: number; ttl: number; slot: number };

const TTL: Record<string, number> = { hit: 1100, miss: 1100, crit: 1500, damage: 1500, heal: 1500, down: 2000, death: 2200, bark: 2600, round: 1600 };

/** Find the map token an fx belongs to (combatant id, character id, then name). */
function tokenFor(tokens: Tok[], id?: string | null, name?: string | null): Tok | null {
  if (id) {
    const t = tokens.find((t) => t.combatantId === id || t.characterId === id || t.id === id);
    if (t) return t;
  }
  if (name) return tokens.find((t) => t.name === name) ?? tokens.find((t) => t.name.toLowerCase() === name.toLowerCase()) ?? null;
  return null;
}

/**
 * Floating combat feedback over map tokens: HIT / MISS / CRIT pop-ups, damage and healing numbers,
 * knock-out / death bursts and monster bark bubbles. Purely cosmetic — the engine already decided.
 * Under reduced motion everything is a short static fade (no float, shake or burst).
 */
export function FxLayer(props: { tokens: Tok[]; view: View; variant: "tv" | "phone" | "full" }) {
  const [live, setLive] = useState<Live[]>([]);
  const tokRef = useRef(props.tokens);
  tokRef.current = props.tokens;
  useEffect(
    () =>
      fxBus.on((fx) => {
        const now = performance.now();
        setLive((cur) => {
          const next = cur.filter((f) => now - f.born < f.ttl);
          for (const f of fx) {
            const key = f.kind === "bark" ? f.attackerId ?? f.attackerName : f.targetId ?? f.targetName;
            // Stack pop-ups on the same token so "HIT" and "−7" don't overlap.
            const slot = next.filter((n) => (n.kind === "bark" ? n.attackerId ?? n.attackerName : n.targetId ?? n.targetName) === key && n.kind !== "bark").length;
            next.push({ ...f, born: now, ttl: TTL[f.kind] ?? 1400, slot: f.kind === "bark" ? 0 : slot });
          }
          return next.slice(-24);
        });
      }),
    [],
  );
  useEffect(() => {
    if (!live.length) return;
    const t = setTimeout(() => {
      const now = performance.now();
      setLive((cur) => cur.filter((f) => now - f.born < f.ttl));
    }, 400);
    return () => clearTimeout(t);
  }, [live]);

  const calm = reducedMotion();
  const { s, ox, oy } = props.view;
  return (
    <div className={`fx-layer v-${props.variant}${calm ? " calm" : ""}`} aria-hidden data-testid="fx-layer">
      {live.map((f) => {
        if (f.kind === "round") {
          return (
            <div key={f.id} className="fx-round">
              {f.text ?? "Next round"}
            </div>
          );
        }
        const anchor = f.kind === "bark" ? tokenFor(tokRef.current, f.attackerId, f.attackerName) : tokenFor(tokRef.current, f.targetId, f.targetName);
        if (!anchor) return null;
        const size = anchor.size ?? 1;
        const cx = ox + (anchor.x + size / 2) * s;
        const top = oy + anchor.y * s;
        const cy = oy + (anchor.y + size / 2) * s;
        const style = { left: cx, top: f.kind === "down" || f.kind === "death" ? cy : top - f.slot * Math.max(14, s * 0.42), "--fx-cell": `${s * size}px` } as React.CSSProperties;
        const text =
          f.kind === "hit"
            ? f.text ?? "HIT"
            : f.kind === "miss"
              ? f.text ?? "MISS"
              : f.kind === "crit"
                ? f.text ?? "CRIT!"
                : f.kind === "damage"
                  ? `−${f.amount ?? 0}`
                  : f.kind === "heal"
                    ? `+${f.amount ?? 0}`
                    : f.kind === "down"
                      ? f.isPc ? "DOWN" : "KO"
                      : f.kind === "death"
                        ? "☠"
                        : f.text ?? "";
        return (
          <div key={f.id} className={`fx fx-${f.kind}${f.isPc ? " pc" : ""}`} style={style} data-fx={f.kind}>
            {(f.kind === "down" || f.kind === "death") && <span className="fx-burst" />}
            <span className="fx-t">{text}</span>
          </div>
        );
      })}
    </div>
  );
}

/** No map on the table screen: the same beats as a big caption ticker ("Goblin 2 — CRIT! −12"). */
export function FxTicker(props: { variant?: "tv" | "phone" | "full" }) {
  const [lines, setLines] = useState<{ id: string; text: string; kind: string; born: number }[]>([]);
  useEffect(
    () =>
      fxBus.on((fx) => {
        const now = Date.now();
        const add = fx
          .filter((f) => f.kind !== "round")
          .map((f) => {
            const who = f.kind === "bark" ? f.attackerName : f.targetName;
            const what = f.kind === "damage" ? `−${f.amount}` : f.kind === "heal" ? `+${f.amount}` : f.kind === "bark" ? `“${f.text}”` : f.kind === "down" ? (f.isPc ? "is down!" : "drops!") : f.kind === "death" ? "dies" : (f.text ?? f.kind).toUpperCase();
            return { id: f.id, text: `${who ?? ""} ${what}`.trim(), kind: f.kind, born: now };
          });
        setLines((cur) => [...cur.filter((l) => now - l.born < 4000), ...add].slice(-5));
      }),
    [],
  );
  useEffect(() => {
    if (!lines.length) return;
    const t = setTimeout(() => setLines((cur) => cur.filter((l) => Date.now() - l.born < 4000)), 1000);
    return () => clearTimeout(t);
  }, [lines]);
  if (!lines.length) return null;
  return (
    <div className={`fx-ticker v-${props.variant ?? "tv"}${reducedMotion() ? " calm" : ""}`} aria-live="polite" data-testid="fx-ticker">
      {lines.map((l) => (
        <div key={l.id} className={`fx-line fx-${l.kind}`}>
          {l.text}
        </div>
      ))}
    </div>
  );
}
