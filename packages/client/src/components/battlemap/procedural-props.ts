import type { MapDecor } from "@tableforge/shared";

/**
 * Vector props drawn in code (no image generation): a top-down conifer and cave stalagmites.
 * Deterministic per position so the cached base never shimmers between renders.
 */

function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seedOf = (d: MapDecor) => Math.floor(d.x * 7919 + d.y * 104729 + (d.r ?? 0) * 31) >>> 0;
/** Light comes from the upper left. */
const LIGHT = (-3 * Math.PI) / 4;

const mix = (a: [number, number, number], b: [number, number, number], k: number) =>
  `rgb(${Math.round(a[0] + (b[0] - a[0]) * k)},${Math.round(a[1] + (b[1] - a[1]) * k)},${Math.round(a[2] + (b[2] - a[2]) * k)})`;

/**
 * Top-down conifer: a dark jagged skirt, then thousands of fine needle strokes in tiers from the
 * skirt to the crown, each bucketed by how much it faces the light (upper left).
 */
export function drawPine(g: CanvasRenderingContext2D, d: MapDecor, cell: number, widthSquares = 2.2, night = false) {
  const R = ((d.w ?? widthSquares) * cell) / 2;
  const cx = d.x * cell,
    cy = d.y * cell;
  const r = rng(seedOf(d));
  g.save();
  // Soft cast shadow, down-right.
  const sg = g.createRadialGradient(cx + R * 0.3, cy + R * 0.4, R * 0.25, cx + R * 0.3, cy + R * 0.4, R * 1.12);
  sg.addColorStop(0, "rgba(0,0,0,0.55)");
  sg.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = sg;
  g.beginPath();
  g.arc(cx + R * 0.3, cy + R * 0.4, R * 1.12, 0, Math.PI * 2);
  g.fill();
  const dark: [number, number, number] = night ? [10, 24, 22] : [16, 36, 24];
  const mid: [number, number, number] = night ? [26, 52, 44] : [34, 72, 40];
  const lite: [number, number, number] = night ? [70, 104, 92] : [104, 150, 82];
  // Skirt: an irregular dark disc so no ground shows through the needles.
  g.fillStyle = mix(dark, dark, 0);
  g.beginPath();
  const n0 = 26;
  for (let i = 0; i <= n0; i++) {
    const a = (i / n0) * Math.PI * 2;
    const rr = R * (0.6 + r() * 0.12);
    if (i === 0) g.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    else g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  g.fill();
  const tiers = 5;
  const B = 6; // light buckets
  g.lineCap = "round";
  const rot0 = r() * Math.PI * 2;
  for (let i = 0; i < tiers; i++) {
    const k = i / (tiers - 1); // 0 skirt → 1 crown
    const tr = R * (1 - k * 0.78);
    const n = Math.round(34 - k * 20);
    const stems: number[][] = Array.from({ length: B }, () => []);
    const needles: number[][] = Array.from({ length: B }, () => []);
    for (let j = 0; j < n; j++) {
      const a = rot0 + i * 0.29 + (j / n) * Math.PI * 2 + (r() - 0.5) * 0.22;
      const len = tr * (0.86 + r() * 0.16);
      const lit = (Math.cos(a - LIGHT) + 1) / 2;
      const b = Math.min(B - 1, Math.floor((lit * 0.75 + r() * 0.25) * B));
      const ca = Math.cos(a),
        sa = Math.sin(a);
      // Branches droop a little: a slight curve.
      const bend = (r() - 0.5) * 0.25;
      const at = (t: number) => {
        const aa = a + bend * t;
        return [cx + Math.cos(aa) * len * t, cy + Math.sin(aa) * len * t];
      };
      const [x1, y1] = at(1);
      stems[b].push(cx + ca * tr * 0.1, cy + sa * tr * 0.1, x1, y1);
      const steps = Math.max(6, Math.round(len / Math.max(2, R * 0.045)));
      for (let s2 = 1; s2 <= steps; s2++) {
        const t = s2 / steps;
        const [px, py] = at(t);
        const nl = R * 0.15 * (1 - t * 0.55) * (0.8 + r() * 0.4) * (1 - k * 0.35);
        for (const side of [-1, 1]) {
          const na = a + bend * t + side * (0.75 + r() * 0.35);
          needles[b].push(px, py, px + Math.cos(na) * nl, py + Math.sin(na) * nl);
        }
      }
    }
    const col = (q: number, boost: number) => (q < 0.5 ? mix(dark, mid, q * 2 * (0.55 + k * 0.45)) : mix(mid, lite, (q - 0.5) * 2 * (0.35 + k * 0.65) + boost));
    for (let b = 0; b < B; b++) {
      const q = b / (B - 1);
      g.strokeStyle = col(q, 0);
      g.lineWidth = Math.max(0.5, R * 0.016);
      g.beginPath();
      const L = needles[b];
      for (let t = 0; t < L.length; t += 4) {
        g.moveTo(L[t], L[t + 1]);
        g.lineTo(L[t + 2], L[t + 3]);
      }
      g.stroke();
      g.strokeStyle = mix(dark, dark, 0);
      g.globalAlpha = 0.55;
      g.lineWidth = Math.max(0.6, R * 0.02);
      g.beginPath();
      const S = stems[b];
      for (let t = 0; t < S.length; t += 4) {
        g.moveTo(S[t], S[t + 1]);
        g.lineTo(S[t + 2], S[t + 3]);
      }
      g.stroke();
      g.globalAlpha = 1;
    }
    // Self-shadow ring under the next tier.
    if (i < tiers - 1) {
      const inner = R * (1 - ((i + 1) / (tiers - 1)) * 0.78);
      const ss = g.createRadialGradient(cx + R * 0.04, cy + R * 0.05, inner * 0.6, cx + R * 0.04, cy + R * 0.05, inner * 1.12);
      ss.addColorStop(0, "rgba(0,0,0,0.26)");
      ss.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = ss;
      g.beginPath();
      g.arc(cx, cy, inner * 1.12, 0, Math.PI * 2);
      g.fill();
    }
  }
  // Sunlit sheen on the upper-left side.
  const sh = g.createRadialGradient(cx - R * 0.45, cy - R * 0.45, 0, cx - R * 0.45, cy - R * 0.45, R * 1.1);
  sh.addColorStop(0, night ? "rgba(160,190,255,0.12)" : "rgba(255,240,190,0.22)");
  sh.addColorStop(1, "rgba(255,240,190,0)");
  g.globalCompositeOperation = "soft-light";
  g.fillStyle = sh;
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

/** One rock cone seen from above: irregular base, drip rings, a wet highlight at the tip. */
function cone(g: CanvasRenderingContext2D, x: number, y: number, R: number, r: () => number, tone: [number, number, number]) {
  const pts: [number, number][] = [];
  const n = 14;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = R * (0.72 + r() * 0.42);
    pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]);
  }
  const path = (scale: number, ox = 0, oy = 0) => {
    g.beginPath();
    pts.forEach(([px, py], i) => {
      const qx = x + (px - x) * scale + ox,
        qy = y + (py - y) * scale + oy;
      if (i === 0) g.moveTo(qx, qy);
      else {
        const [p0x, p0y] = pts[i - 1];
        const mx = x + ((p0x + px) / 2 - x) * scale + ox,
          my = y + ((p0y + py) / 2 - y) * scale + oy;
        g.quadraticCurveTo(x + (p0x - x) * scale + ox, y + (p0y - y) * scale + oy, mx, my);
      }
    });
    g.closePath();
  };
  // Long cast shadow (it's tall), down-right.
  g.save();
  g.fillStyle = "rgba(0,0,0,0.42)";
  g.filter = "none";
  for (let s = 0; s < 4; s++) {
    path(1 - s * 0.18, R * (0.35 + s * 0.28), R * (0.45 + s * 0.36));
    g.fill();
  }
  g.restore();
  const [tr, tg, tb] = tone;
  // Flowstone skirt: a flat, wet apron where it meets the floor.
  g.fillStyle = `rgba(${tr + 30},${tg + 28},${tb + 24},0.35)`;
  path(1.35, R * 0.05, R * 0.08);
  g.fill();
  const base = g.createRadialGradient(x - R * 0.3, y - R * 0.34, R * 0.05, x, y, R * 1.05);
  base.addColorStop(0, `rgb(${tr + 70},${tg + 64},${tb + 56})`);
  base.addColorStop(0.45, `rgb(${tr + 18},${tg + 14},${tb + 10})`);
  base.addColorStop(1, `rgb(${Math.max(0, tr - 30)},${Math.max(0, tg - 30)},${Math.max(0, tb - 28)})`);
  g.fillStyle = base;
  path(1);
  g.fill();
  // Mineral speckle so it reads as rock, not a bulb.
  g.save();
  path(1);
  g.clip();
  for (let i = 0; i < 40; i++) {
    const a = r() * Math.PI * 2,
      d = Math.sqrt(r()) * R;
    g.fillStyle = r() < 0.5 ? "rgba(0,0,0,0.18)" : "rgba(255,248,230,0.12)";
    g.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d, Math.max(1, R * 0.07), Math.max(1, R * 0.07));
  }
  g.restore();
  // Drip rings climbing to the tip.
  for (let k = 1; k <= 3; k++) {
    const s = 1 - k * 0.22;
    g.strokeStyle = `rgba(0,0,0,${0.22 - k * 0.03})`;
    g.lineWidth = Math.max(0.8, R * 0.06);
    path(s, R * 0.04 * k, R * 0.05 * k);
    g.stroke();
    g.strokeStyle = `rgba(255,245,225,${0.12 + k * 0.03})`;
    g.lineWidth = Math.max(0.6, R * 0.035);
    path(s * 0.97, -R * 0.03 * k, -R * 0.035 * k);
    g.stroke();
  }
  // Tip with a wet glint.
  const tip = g.createRadialGradient(x - R * 0.08, y - R * 0.1, 0, x - R * 0.08, y - R * 0.1, R * 0.3);
  tip.addColorStop(0, "rgba(255,250,235,0.85)");
  tip.addColorStop(1, "rgba(255,250,235,0)");
  g.fillStyle = tip;
  g.beginPath();
  g.arc(x - R * 0.08, y - R * 0.1, R * 0.3, 0, Math.PI * 2);
  g.fill();
}

/** Stalagmites: a main cone with one or two smaller siblings. */
export function drawStalagmite(g: CanvasRenderingContext2D, d: MapDecor, cell: number) {
  const r = rng(seedOf(d));
  const R = ((d.w ?? 1) * cell) / 2;
  const cx = d.x * cell,
    cy = d.y * cell;
  const tone: [number, number, number] = [84 + Math.round(r() * 10), 80 + Math.round(r() * 8), 74 + Math.round(r() * 6)];
  const kids = 1 + Math.floor(r() * 2);
  const small: [number, number, number][] = [];
  for (let i = 0; i < kids; i++) {
    const a = r() * Math.PI * 2;
    small.push([cx + Math.cos(a) * R * 0.72, cy + Math.sin(a) * R * 0.72, R * (0.32 + r() * 0.16)]);
  }
  g.save();
  // Smaller ones behind (further from light) first.
  for (const [x, y, rr] of small.filter(([x, y]) => x + y > cx + cy)) cone(g, x, y, rr, r, tone);
  cone(g, cx, cy, R * 0.78, r, tone);
  for (const [x, y, rr] of small.filter(([x, y]) => x + y <= cx + cy)) cone(g, x, y, rr, r, tone);
  g.restore();
}
