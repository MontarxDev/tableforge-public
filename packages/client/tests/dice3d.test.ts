import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { applyQuat, dieShape, expandPercentile, faceNormal, faceUpAxis, faceUprightQuat, geom, settleFacing, tumbleMs, type Vec3 } from "../src/dice3d/geometry";
import { throwFromRoll, diceBus } from "../src/dice3d/bus";
import { TRAY_MAX_H, TRAY_MAX_W, trayFor } from "../src/dice3d/tray";
import { modifierLine, rollSequenceState } from "../src/dice3d/Dice3DLayer";

describe("3D dice geometry", () => {
  it.each([
    [4, 4, 3],
    [6, 6, 4],
    [8, 8, 3],
    [10, 10, 4],
    [12, 12, 5],
    [20, 20, 3],
  ])("d%i has %i faces of %i vertices, planar and outward-facing, labelled 1..n", (sides, faces, verts) => {
    const d = dieShape(sides);
    expect(d.faces).toHaveLength(faces);
    for (const f of d.faces) {
      expect(f).toHaveLength(verts);
      const n = faceNormal(d.vertices, f);
      const c = f.reduce((a, i) => [a[0] + d.vertices[i][0], a[1] + d.vertices[i][1], a[2] + d.vertices[i][2]], [0, 0, 0]).map((v) => v / f.length);
      expect(n[0] * c[0] + n[1] * c[1] + n[2] * c[2]).toBeGreaterThan(0); // outward
      for (const i of f) {
        const p = d.vertices[i];
        const q = d.vertices[f[0]];
        expect(Math.abs((p[0] - q[0]) * n[0] + (p[1] - q[1]) * n[1] + (p[2] - q[2]) * n[2])).toBeLessThan(1e-3); // planar
      }
    }
    const labels = (sides === 4 ? d.vertexLabels! : d.labels).map(Number).sort((a, b) => a - b);
    expect(labels).toEqual(Array.from({ length: sides }, (_, i) => i + 1));
  });
  it("opposite faces of d6/d8/d12/d20 sum to n+1", () => {
    for (const sides of [6, 8, 12, 20]) {
      const d = dieShape(sides);
      d.faces.forEach((f, i) => {
        const n = faceNormal(d.vertices, f);
        const j = d.faces.findIndex((g) => {
          const m = faceNormal(d.vertices, g);
          return Math.abs(m[0] + n[0]) + Math.abs(m[1] + n[1]) + Math.abs(m[2] + n[2]) < 1e-6;
        });
        expect(Number(d.labels[i]) + Number(d.labels[j])).toBe(sides + 1);
      });
    }
  });
  it("percentile units die reads 0–9 (no 10)", () => {
    expect(dieShape(10, { units: true }).labels.slice().sort()).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
    expect(dieShape(10).labels).toContain("10");
  });

  it("percentile tens die reads 00–90", () => {
    expect(dieShape(10, { tens: true }).labels.slice().sort()).toEqual(["00", "10", "20", "30", "40", "50", "60", "70", "80", "90"]);
  });
});

describe("dice bus", () => {
  it("turns server rolls into throws (advantage keeps one die)", () => {
    const t = throwFromRoll("e1", { expr: "1d20+5", dice: [4, 17], kept: 17, mode: "advantage", modifier: 5, total: 22, label: "Stealth check", characterName: "Mira", nat20: false })!;
    expect(t.dice).toEqual([
      { sides: 20, value: 4, kept: false },
      { sides: 20, value: 17, kept: true },
    ]);
    expect(t.total).toBe(22);
    expect(t.detail).toMatch(/Advantage · kept 17 \+ 5/);
    expect(throwFromRoll("e2", { expr: "1d20", dice: [20], total: 20, nat20: true })!.crit).toBe(true);
    expect(throwFromRoll("e3", { expr: "1d7", dice: [3], total: 3 })).toBeNull();
  });
  it("delivers each roll once, and afterLanding waits for the dice", async () => {
    const got: string[] = [];
    const off = diceBus.subscribe((t) => got.push(t.id));
    const t = throwFromRoll("once", { expr: "2d6", dice: [3, 4], total: 7 })!;
    expect(diceBus.throw(t)).toBe(true);
    expect(diceBus.throw(t)).toBe(false);
    expect(got).toEqual(["once"]);
    let land!: () => void;
    diceBus.setPending(new Promise<void>((r) => (land = r)), 5000);
    let fired = false;
    diceBus.afterLanding(() => (fired = true));
    await Promise.resolve();
    expect(fired).toBe(false);
    land();
    await new Promise((r) => setTimeout(r, 0));
    expect(fired).toBe(true);
    off();
    expect(diceBus.throw(throwFromRoll("nobody", { expr: "1d6", dice: [2], total: 2 })!)).toBe(false);
  });
});

describe("dice tray and settle", () => {
  it("caps the tray on an ultrawide and turns the top face upright", () => {
    const tray = trayFor("full", 3440, 1440);
    expect((tray.x1 - tray.x0) * 3440).toBeLessThanOrEqual(TRAY_MAX_W + 1);
    expect((tray.y1 - tray.y0) * 1440).toBeLessThanOrEqual(TRAY_MAX_H + 1);
    expect((tray.x1 - tray.x0) * 3440).toBeGreaterThan(800);
    const q = faceUprightQuat([0, 1, 0], [0, 0, 1], [0, 1, 0], [0, 0, -1]);
    const n = applyQuat(q, [0, 1, 0]);
    const up = applyQuat(q, [0, 0, 1]);
    expect(n[1]).toBeGreaterThan(0.99);
    expect(up[2]).toBeLessThan(-0.99);
  });
  it("keeps the natural roll and each modifier for the tick sequence", () => {
    const t = throwFromRoll("m1", { expr: "1d20-1", dice: [7], modifier: -1, total: 6, label: "Athletics", parts: [{ label: "STR −1", value: -1 }], dc: 15, showDc: true })!;
    expect(t.natural).toBe(7);
    expect(t.parts).toEqual([{ label: "STR −1", value: -1 }]);
    expect(t.total).toBe(6);
    expect(t.success).toBe(false);
    expect(t.dc).toBe(15);
    expect(modifierLine({ label: "STR", value: -1 })).toBe("STR −1");
    expect(modifierLine(t.parts![0]!)).toBe("STR −1");
    // Face is already upright: the card mounts only after landing. Then 7, then −1, then 6.
    const src = readFileSync(new URL("../src/dice3d/Dice3DLayer.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/phase === "landed"/);
    expect(src).toMatch(/step > parts\.length/);
    expect(rollSequenceState(0, 7, t.parts!, 6)).toEqual({ big: 7, chips: ["7"], settled: false });
    expect(rollSequenceState(1, 7, t.parts!, 6)).toEqual({ big: 7, chips: ["7", "STR −1"], settled: false });
    expect(rollSequenceState(2, 7, t.parts!, 6)).toEqual({ big: 6, chips: ["7", "STR −1", "= 6"], settled: true });
  });

  it("keeps a phone-width tray small and a 3440 player tray at the desktop cap", () => {
    const wide = trayFor("phone", 3440, 1440);
    expect((wide.x1 - wide.x0) * 3440).toBeGreaterThan(800);
    expect((wide.x1 - wide.x0) * 3440).toBeLessThanOrEqual(TRAY_MAX_W + 1);
    expect((wide.y1 - wide.y0) * 1440).toBeGreaterThan(360);
    expect((wide.y1 - wide.y0) * 1440).toBeLessThanOrEqual(TRAY_MAX_H + 1);
    const phone = trayFor("phone", 390, 844);
    expect((phone.x1 - phone.x0) * 390).toBeLessThanOrEqual(420);
    expect((phone.y1 - phone.y0) * 844).toBeLessThanOrEqual(241);
  });
});

describe("3D dice layer safety", () => {
  it("times out a stalled throw and lets the player dismiss the result card", () => {
    const src = readFileSync(new URL("../src/dice3d/Dice3DLayer.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/export const DICE_THROW_TIMEOUT_MS = 5000/);
    expect(src).toMatch(/data-testid="dice-result-card"/);
    expect(src).toMatch(/onClick=\{/);
    expect(src).toMatch(/setShowCanvas\(false\)/);
    expect(src).toMatch(/skipTumble: reducedMotion\(\)/);
    expect(src).toMatch(/tray\.y1/);
  });

  it("draws crisp underlined numerals, a dark bevel, and dims the dropped die", () => {
    const src = readFileSync(new URL("../src/dice3d/engine.ts", import.meta.url), "utf8");
    expect(src).toMatch(/anisotropy = 16/);
    expect(src).toMatch(/LinearMipmapLinearFilter/);
    expect(src).toMatch(/\[69\]/);
    expect(src).toMatch(/kept === false/);
    expect(src).toMatch(/opacity = 0\.34/);
    const css = readFileSync(new URL("../src/dice3d/dice3d.css", import.meta.url), "utf8");
    expect(css).toMatch(/font-size: calc\(32px \* var\(--tf-text, 1\)\)/);
    expect(css).toMatch(/\.d3-total \{ font-size: 3em/);
    expect(css).toMatch(/\.d3-mods li \{ font-size: 0\.75em/);
    expect(css).toMatch(/\.d3-kind \{ font-size: 0\.875em/);
    expect(css).toMatch(/min-height: 2\.4em/);
    expect(css).not.toMatch(/border-radius: 999px/);
  });

  it("keeps the settled result card bright enough to read", () => {
    const css = readFileSync(new URL("../src/dice3d/dice3d.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.d3-total \{[^}]*color: #f6c94e/);
    expect(css).toMatch(/\.d3-label \{[^}]*color: #f4e6c8/);
    expect(css).toMatch(/\.d3-kind \{[^}]*color: #f4e6c8/);
    expect(css).not.toMatch(/\.d3-kind \{[^}]*opacity:\s*0\.75/);
    expect(css).toMatch(/\.d3-mods li \{[^}]*color: #fff8e7/);
    expect(css).toMatch(/\.d3-dc-plaque \{[^}]*background: #f6c94e;[^}]*color: #1a1206/);
    expect(css).toMatch(/\.d3-seal \{[^}]*font-weight: 800/);
    expect(css).toMatch(/\.d3-card\.ok \.d3-seal \{ color: #8ef0a4/);
    expect(css).toMatch(/\.d3-card\.fail \.d3-seal \{ color: #ff8f80/);
    const layer = readFileSync(new URL("../src/dice3d/Dice3DLayer.tsx", import.meta.url), "utf8");
    expect(layer).toMatch(/t\.success === true \? " ok"/);
    expect(layer).toMatch(/t\.success === false \? " fail"/);
  });
});

describe("settle facing", () => {
  const toCam: Vec3 = [0.1, 0.78, 0.62];
  const screenUp: Vec3 = [-0.04, 0.62, -0.78];
  const cam = geom.norm(toCam);
  const project = (v: Vec3): Vec3 => {
    const d = geom.dot(v, cam);
    return geom.norm([v[0] - cam[0] * d, v[1] - cam[1] * d, v[2] - cam[2] * d]);
  };
  const wantUp = project(screenUp);

  it.each([4, 6, 8, 10, 12, 20])("d%i turns every value toward the camera, upright, and that face's label is the value", (sides) => {
    const shape = dieShape(sides);
    for (let value = 1; value <= sides; value++) {
      const fi = shape.labels.indexOf(String(value));
      expect(fi).toBeGreaterThanOrEqual(0);
      const q = settleFacing(shape, fi, toCam, screenUp);
      const n = geom.norm(applyQuat(q, faceNormal(shape.vertices, shape.faces[fi])));
      expect(geom.dot(n, cam)).toBeGreaterThan(0.999);
      let best = 0;
      let bestD = -Infinity;
      shape.faces.forEach((f, i) => {
        const dd = geom.dot(applyQuat(q, faceNormal(shape.vertices, f)), cam);
        if (dd > bestD) (bestD = dd), (best = i);
      });
      expect(shape.labels[best]).toBe(String(value));
      const up = project(applyQuat(q, faceUpAxis(shape, fi)));
      expect(geom.dot(up, wantUp)).toBeGreaterThan(0.99);
    }
  });

  it("sits a d6 with a side level, not a corner up", () => {
    const shape = dieShape(6);
    for (let fi = 0; fi < shape.faces.length; fi++) {
      const f = shape.faces[fi];
      const edge = geom.norm(geom.sub(shape.vertices[f[1]], shape.vertices[f[0]]));
      expect(Math.abs(geom.dot(faceUpAxis(shape, fi), edge))).toBeLessThan(0.05);
    }
  });

  it("keeps a d100 as two d10s and the tumble inside 0.9–1.4s", () => {
    expect(tumbleMs(200)).toBe(900);
    expect(tumbleMs(1600)).toBe(1000);
    expect(tumbleMs(9000)).toBe(1400);
    expect(expandPercentile([{ sides: 100, value: 100, kept: true }])).toEqual([
      { sides: 10, value: 0, kept: true, tens: true },
      { sides: 10, value: 0, kept: true, units: true },
    ]);
    expect(expandPercentile([{ sides: 100, value: 42 }])).toEqual([
      { sides: 10, value: 4, tens: true },
      { sides: 10, value: 2, units: true },
    ]);
    expect(expandPercentile([{ sides: 20, value: 7 }])).toEqual([{ sides: 20, value: 7 }]);
  });
});
