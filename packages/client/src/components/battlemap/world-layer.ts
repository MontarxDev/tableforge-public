import { ALERT_LABEL, SURFACES, type BattleMap, type MapToken, type PlayerWorld } from "@tableforge/shared";

/**
 * The reactive world on the canvas: hazards, fire, prop states, rooftops, stimuli, token elevation,
 * and (DM only) what each enemy is up to. Players draw from `worldView` (server-redacted per viewer);
 * the DM's copy also carries `world.minds`.
 */
type Cell = { x: number; y: number };
const unkey = (k: string): Cell => {
  const [x, y] = k.split(",").map(Number);
  return { x, y };
};
// Cheap stable per-cell noise for flicker phases.
const hash = (x: number, y: number) => ((x * 73856093) ^ (y * 19349663)) >>> 0;

const HAZARD_STYLE: Record<string, { fill: string; edge?: string }> = {
  smoke: { fill: "rgba(70,68,66,0.55)" },
  stench: { fill: "rgba(120,150,40,0.28)", edge: "rgba(150,190,60,0.55)" },
  grease: { fill: "rgba(30,24,10,0.45)", edge: "rgba(200,170,90,0.35)" },
  difficult: { fill: "rgba(110,80,40,0.22)", edge: "rgba(200,150,80,0.45)" },
  water: { fill: "rgba(40,110,170,0.32)", edge: "rgba(120,190,240,0.5)" },
  fire: { fill: "rgba(255,110,30,0.25)" },
  ice: { fill: "rgba(190,230,255,0.38)", edge: "rgba(240,250,255,0.7)" },
  acid: { fill: "rgba(120,200,40,0.3)", edge: "rgba(180,255,90,0.6)" },
  web: { fill: "rgba(230,230,230,0.18)", edge: "rgba(250,250,250,0.55)" },
  darkness: { fill: "rgba(8,6,16,0.6)" },
};

/** tactical-RPG-style surface name chip ("Grease · DEX 10 or prone") for a hazard patch. */
export function surfaceChipText(kind: string): string | null {
  const sf = (SURFACES as Record<string, { label: string; save?: { ability: string; dc: number; fail: string }; difficult: boolean }>)[kind];
  if (!sf) return null;
  return `${sf.label}${sf.save ? ` · ${sf.save.ability.toUpperCase()} ${sf.save.dc} or ${sf.save.fail}` : sf.difficult ? " · difficult" : ""}`;
}

/** High ground vs. the creature whose turn it is (tactical house rule threshold: 8 ft / 2.5 m). */
export function heightMark(activeFt: number, tokenFt: number): "high" | "low" | null {
  const d = tokenFt - activeFt;
  return d >= 8 ? "high" : d <= -8 ? "low" : null;
}

export function worldOf(m: BattleMap): PlayerWorld | undefined {
  return (m as any).worldView as PlayerWorld | undefined;
}

export function worldAnimating(m: BattleMap): boolean {
  const w = worldOf(m);
  return Boolean(w && (w.fire.length || w.hazards.some((h) => h.kind === "smoke") || w.stimuli.some((s) => s.round >= w.round)));
}

/** Under tokens: hazards, scorch / broken props, flames, rooftops. */
export function drawWorldUnder(g: CanvasRenderingContext2D, m: BattleMap, s: number, now: number, isDm: boolean) {
  const w = worldOf(m);
  if (!w) return;
  g.save();
  // Rooftops / platforms: a gilt outline and the height (what you'd have to climb).
  for (const sf of w.surfaces) {
    // A one-square perch is shown by the climber's own height tab; outline real rooftops / platforms.
    if (sf.heightFt <= 0 || s < 7 || sf.w * sf.h <= 1) continue;
    g.save();
    g.strokeStyle = "rgba(255,220,150,0.55)";
    g.lineWidth = Math.max(1, s * 0.04);
    g.setLineDash([s * 0.22, s * 0.12]);
    g.strokeRect(sf.x * s + 1.5, sf.y * s + 1.5, sf.w * s - 3, sf.h * s - 3);
    g.setLineDash([]);
    // Height tag in the middle of the roof (tokens stand at the edges they climbed).
    if (s >= 14) chip(g, `${sf.name ? `${sf.name} · ` : ""}${sf.heightFt} ft`, (sf.x + sf.w / 2) * s, (sf.y + sf.h / 2) * s, Math.max(9, Math.min(13, s * 0.26)), "rgba(24,18,10,0.72)", "#ffe2a8", true);
    g.restore();
  }
  // Hazards.
  for (const h of w.hazards) {
    const st = HAZARD_STYLE[h.kind] ?? HAZARD_STYLE.difficult;
    for (const c of h.cells) {
      if (h.kind === "smoke") {
        // Rolling smoke: soft billows drifting with time.
        const ph = hash(c.x, c.y) % 628;
        const k = (Math.sin(now / 900 + ph / 100) + 1) / 2;
        const gr = g.createRadialGradient((c.x + 0.5) * s, (c.y + 0.4 + 0.1 * k) * s, s * 0.05, (c.x + 0.5) * s, (c.y + 0.5) * s, s * 0.85);
        gr.addColorStop(0, `rgba(120,116,110,${0.5 + 0.15 * k})`);
        gr.addColorStop(1, "rgba(60,58,56,0)");
        g.fillStyle = gr;
        g.fillRect((c.x - 0.35) * s, (c.y - 0.35) * s, s * 1.7, s * 1.7);
        continue;
      }
      g.fillStyle = st.fill;
      g.fillRect(c.x * s, c.y * s, s, s);
      if (st.edge && s >= 12) {
        g.strokeStyle = st.edge;
        g.lineWidth = 1;
        g.beginPath();
        if (h.kind === "stench") {
          // Wavy stink lines.
          for (let i = 0; i < 2; i++) {
            const x0 = (c.x + 0.3 + i * 0.4) * s;
            g.moveTo(x0, (c.y + 0.8) * s);
            g.bezierCurveTo(x0 - s * 0.12, (c.y + 0.6) * s, x0 + s * 0.12, (c.y + 0.4) * s, x0, (c.y + 0.2) * s);
          }
        } else if (h.kind === "water") {
          g.moveTo((c.x + 0.15) * s, (c.y + 0.5) * s);
          g.quadraticCurveTo((c.x + 0.35) * s, (c.y + 0.38) * s, (c.x + 0.5) * s, (c.y + 0.5) * s);
          g.quadraticCurveTo((c.x + 0.65) * s, (c.y + 0.62) * s, (c.x + 0.85) * s, (c.y + 0.5) * s);
        } else {
          g.moveTo(c.x * s, (c.y + 1) * s);
          g.lineTo((c.x + 1) * s, c.y * s);
        }
        g.stroke();
      }
    }
    const label = s >= 16 && h.cells.length ? surfaceChipText(h.kind) : null;
    if (label) {
      const cx = h.cells.reduce((a, c) => a + c.x + 0.5, 0) / h.cells.length;
      const cy = h.cells.reduce((a, c) => a + c.y + 0.5, 0) / h.cells.length;
      chip(g, label, cx * s, cy * s, Math.max(9, Math.min(12, s * 0.24)), "rgba(18,14,10,0.78)", "#f4e3c0", true);
    }
  }
  // Prop states.
  for (const p of w.props) {
    if (s < 8) break;
    for (const c of p.cells) {
      const x = c.x * s,
        y = c.y * s;
      if (p.state === "burnt") {
        const gr = g.createRadialGradient(x + s / 2, y + s / 2, s * 0.05, x + s / 2, y + s / 2, s * 0.6);
        gr.addColorStop(0, "rgba(10,8,6,0.85)");
        gr.addColorStop(1, "rgba(30,20,12,0.15)");
        g.fillStyle = gr;
        g.fillRect(x, y, s, s);
      } else if (p.state === "broken") {
        g.strokeStyle = "rgba(255,236,200,0.75)";
        g.lineWidth = Math.max(1, s * 0.035);
        g.beginPath();
        g.moveTo(x + s * 0.22, y + s * 0.2);
        g.lineTo(x + s * 0.45, y + s * 0.48);
        g.lineTo(x + s * 0.36, y + s * 0.62);
        g.lineTo(x + s * 0.7, y + s * 0.82);
        g.moveTo(x + s * 0.45, y + s * 0.48);
        g.lineTo(x + s * 0.78, y + s * 0.34);
        g.stroke();
        g.fillStyle = "rgba(160,120,70,0.8)";
        for (let i = 0; i < 4; i++) {
          const hx = (hash(c.x + i, c.y) % 70) / 100 + 0.15,
            hy = (hash(c.x, c.y + i) % 70) / 100 + 0.15;
          g.fillRect(x + hx * s, y + hy * s, s * 0.07, s * 0.05);
        }
      } else if (p.state === "toppled") {
        g.save();
        g.translate(x + s / 2, y + s / 2);
        g.rotate(0.5);
        g.fillStyle = "rgba(90,60,32,0.55)";
        g.fillRect(-s * 0.42, -s * 0.12, s * 0.84, s * 0.24);
        g.strokeStyle = "rgba(255,230,190,0.55)";
        g.lineWidth = 1;
        g.strokeRect(-s * 0.42, -s * 0.12, s * 0.84, s * 0.24);
        g.restore();
      } else if (isDm && p.kind === "door" && p.state === "locked" && s >= 14) {
        chip(g, "🔒", x + s * 0.22, y + s * 0.18, Math.max(9, s * 0.3), "rgba(20,14,8,0.75)", "#ffe2a8");
      }
    }
  }
  // Fire: flickering flames with an ember glow.
  if (w.fire.length) {
    g.save();
    g.globalCompositeOperation = "lighter";
    for (const k of w.fire) {
      const c = unkey(k);
      const cx = (c.x + 0.5) * s,
        cy = (c.y + 0.5) * s;
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, s * 1.1);
      gr.addColorStop(0, "rgba(255,150,40,0.45)");
      gr.addColorStop(1, "rgba(255,80,10,0)");
      g.fillStyle = gr;
      g.fillRect(cx - s * 1.1, cy - s * 1.1, s * 2.2, s * 2.2);
    }
    g.restore();
    for (const k of w.fire) {
      const c = unkey(k);
      const ph = hash(c.x, c.y) % 1000;
      for (let i = 0; i < 3; i++) {
        const f = (Math.sin(now / (130 + i * 40) + ph + i * 2.1) + 1) / 2;
        const fx = (c.x + 0.25 + i * 0.25) * s,
          base = (c.y + 0.92) * s;
        const h = s * (0.5 + 0.28 * f - i * 0.04 * ((i + 1) % 2));
        const wdt = s * 0.17;
        const gr = g.createLinearGradient(fx, base, fx, base - h);
        gr.addColorStop(0, "rgba(255,90,20,0.95)");
        gr.addColorStop(0.55, "rgba(255,170,40,0.9)");
        gr.addColorStop(1, "rgba(255,240,170,0.2)");
        g.fillStyle = gr;
        g.beginPath();
        g.moveTo(fx - wdt, base);
        g.quadraticCurveTo(fx - wdt * 1.1, base - h * 0.5, fx + (f - 0.5) * wdt, base - h);
        g.quadraticCurveTo(fx + wdt * 1.1, base - h * 0.5, fx + wdt, base);
        g.closePath();
        g.fill();
      }
    }
  }
  g.restore();
}

// Labels come from the shared ALERT_LABEL, the same word the reaction lines in the DM log lead with.
const ALERT_GLYPH: Record<string, { t: string; bg: string; fg: string; label: string }> = {
  suspicious: { t: "?", bg: "#5a4a18", fg: "#ffe08a", label: ALERT_LABEL.suspicious },
  investigating: { t: "?", bg: "#a77a12", fg: "#fff4cf", label: ALERT_LABEL.investigating },
  distracted: { t: "?", bg: "#2f6f8a", fg: "#e6f7ff", label: ALERT_LABEL.distracted },
  alerted: { t: "!", bg: "#a1281c", fg: "#ffe9e2", label: ALERT_LABEL.alerted },
  fleeing: { t: "»", bg: "#6d3fa0", fg: "#f2e6ff", label: ALERT_LABEL.fleeing },
  surrendered: { t: "⚐", bg: "#e9e2d0", fg: "#3a2a12", label: ALERT_LABEL.surrendered },
  bribed: { t: "¤", bg: "#7a6514", fg: "#fff2bf", label: ALERT_LABEL.bribed },
  friendly: { t: "♥", bg: "#2f6e45", fg: "#e9ffef", label: ALERT_LABEL.friendly },
};
export const alertGlyph = (alert: string) => ALERT_GLYPH[alert] ?? null;

/** Over tokens: elevation badges (everyone), stimulus ripples, and DM-only enemy intent. */
export function drawWorldOver(g: CanvasRenderingContext2D, m: BattleMap, s: number, now: number, isDm: boolean, positions: Map<string, Cell>) {
  const w = worldOf(m);
  g.save();
  // Elevation: a lifted shadow + "15 ft" tab under the disc.
  for (const t of m.tokens as (MapToken & { elevationFt?: number })[]) {
    const ft = t.elevationFt ?? 0;
    if (!ft) continue;
    const p = positions.get(t.id) ?? t;
    const n = t.size || 1;
    const cx = (p.x + n / 2) * s,
      by = (p.y + n) * s;
    const fs = Math.max(9, Math.min(14, s * 0.27));
    chip(g, `▲ ${ft} ft`, cx, by - fs * 0.55, fs, "rgba(22,40,64,0.92)", "#cfe6ff", true);
  }
  // Height vs. the acting creature: who holds the high ground (8 ft+), shown on its turn.
  const act = (m.tokens as (MapToken & { elevationFt?: number })[]).find((t) => t.id === m.activeTokenId);
  if (act && s >= 12) {
    for (const t of m.tokens as (MapToken & { elevationFt?: number })[]) {
      if (t.id === act.id) continue;
      const mark = heightMark(act.elevationFt ?? 0, t.elevationFt ?? 0);
      if (!mark) continue;
      const p = positions.get(t.id) ?? t;
      const n = t.size || 1;
      const fs = Math.max(9, Math.min(13, s * 0.25));
      chip(g, mark === "high" ? "⬆ high ground" : "⬇ below", (p.x + n / 2) * s, p.y * s + fs * 0.6, fs, mark === "high" ? "rgba(90,60,10,0.9)" : "rgba(30,30,40,0.85)", mark === "high" ? "#ffd27a" : "#b8c4d8", true);
    }
  }
  if (w) {
    // Fresh stimuli (this round): expanding rings at the source the viewer knows about.
    for (const st of w.stimuli) {
      if (!st.at || st.round < w.round) continue;
      const cx = (st.at.x + 0.5) * s,
        cy = (st.at.y + 0.5) * s;
      const col = st.kind === "noise" ? "255,226,140" : st.kind === "smell" ? "170,210,80" : st.kind === "light" ? "255,250,210" : "180,220,255";
      for (let i = 0; i < 3; i++) {
        const k = ((now / 1400 + i / 3) % 1 + 1) % 1;
        g.beginPath();
        g.arc(cx, cy, s * (0.4 + k * 2.6), 0, Math.PI * 2);
        g.strokeStyle = `rgba(${col},${0.7 * (1 - k)})`;
        g.lineWidth = Math.max(1.5, s * 0.05);
        g.stroke();
      }
      if (s >= 14) chip(g, st.kind === "noise" ? "♫" : st.kind === "smell" ? "≈" : st.kind === "light" ? "✶" : "◉", cx, cy, Math.max(10, s * 0.32), "rgba(20,14,8,0.8)", `rgb(${col})`, true);
    }
  }
  // DM: what each enemy is doing (investigating a noise → dashed line to where it's headed).
  const minds = isDm ? ((m as any).world?.minds as Record<string, { alert: string; target?: Cell | null; fleeTo?: Cell | null; morale?: number; broken?: boolean }> | undefined) : undefined;
  if (minds) {
    for (const t of m.tokens) {
      const mind = minds[t.id];
      if (!mind || mind.alert === "calm") continue;
      const glyph = ALERT_GLYPH[mind.alert];
      if (!glyph) continue;
      const p = positions.get(t.id) ?? t;
      const n = t.size || 1;
      const cx = (p.x + n / 2) * s,
        top = p.y * s;
      const goal = mind.alert === "fleeing" ? mind.fleeTo : mind.target;
      if (goal && (mind.alert === "investigating" || mind.alert === "fleeing" || mind.alert === "distracted" || mind.alert === "suspicious")) {
        const gx = (goal.x + 0.5) * s,
          gy = (goal.y + 0.5) * s;
        g.save();
        g.setLineDash([s * 0.16, s * 0.12]);
        g.lineDashOffset = -now / 40;
        g.strokeStyle = mind.alert === "fleeing" ? "rgba(190,150,255,0.85)" : "rgba(255,210,110,0.85)";
        g.lineWidth = Math.max(1.5, s * 0.045);
        g.beginPath();
        g.moveTo(cx, (p.y + n / 2) * s);
        g.lineTo(gx, gy);
        g.stroke();
        g.setLineDash([]);
        g.beginPath();
        g.arc(gx, gy, Math.max(3, s * 0.14), 0, Math.PI * 2);
        g.stroke();
        g.restore();
      }
      const bob = Math.sin(now / 300 + hash(t.x, t.y)) * s * 0.04;
      const r = Math.max(7, s * 0.2);
      g.beginPath();
      g.arc(cx + n * s * 0.32, top + r * 0.2 + bob, r, 0, Math.PI * 2);
      g.fillStyle = glyph.bg;
      g.fill();
      g.strokeStyle = "rgba(0,0,0,0.55)";
      g.lineWidth = 1.5;
      g.stroke();
      g.fillStyle = glyph.fg;
      g.font = `800 ${Math.round(r * 1.25)}px system-ui, sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(glyph.t, cx + n * s * 0.32, top + r * 0.25 + bob);
      // The word, so the chip reads the same as the log line ("Goblin 1 is distracted: …").
      if (s >= 26) {
        const fs = Math.max(9, Math.min(12, s * 0.22));
        chip(g, glyph.label, cx + n * s * 0.32 + r + 3, top + r * 0.25 + bob - (fs * 1.45) / 2, fs, glyph.bg, glyph.fg);
      }
    }
  }
  g.restore();
}

function chip(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, bg: string, fg: string, centered = false) {
  g.save();
  g.font = `700 ${size}px system-ui, sans-serif`;
  g.textBaseline = "middle";
  const w = g.measureText(text).width + size * 0.8;
  const h = size * 1.45;
  const x0 = centered ? x - w / 2 : x;
  const y0 = centered ? y - h / 2 : y;
  g.fillStyle = bg;
  g.beginPath();
  if (typeof g.roundRect === "function") g.roundRect(x0, y0, w, h, h / 2);
  else g.rect(x0, y0, w, h);
  g.fill();
  g.strokeStyle = "rgba(255,255,255,0.18)";
  g.lineWidth = 1;
  g.stroke();
  g.fillStyle = fg;
  g.textAlign = "center";
  g.fillText(text, x0 + w / 2, y0 + h / 2 + 0.5);
  g.restore();
}
