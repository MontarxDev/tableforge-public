/**
 * Polyhedral dice geometry (unit-ish radius). Each die: vertices, faces (vertex index lists, CCW seen
 * from outside) and the face labels in face order. d4 is read from the top vertex, the rest from the
 * face pointing up.
 */
export type Vec3 = [number, number, number];
export type DieShape = { sides: number; vertices: Vec3[]; faces: number[][]; labels: string[]; vertexLabels?: string[]; scale: number };

const PHI = (1 + Math.sqrt(5)) / 2;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const centroid = (pts: Vec3[]): Vec3 => {
  const c: Vec3 = [0, 0, 0];
  for (const p of pts) (c[0] += p[0]), (c[1] += p[1]), (c[2] += p[2]);
  return [c[0] / pts.length, c[1] / pts.length, c[2] / pts.length];
};

export function faceNormal(v: Vec3[], f: number[]): Vec3 {
  return norm(cross(sub(v[f[1]], v[f[0]]), sub(v[f[2]], v[f[0]])));
}

/** Make every face CCW seen from outside (normal points away from the centre). */
function orient(v: Vec3[], faces: number[][]) {
  return faces.map((f) => (dot(faceNormal(v, f), centroid(f.map((i) => v[i]))) < 0 ? [...f].reverse() : f));
}

/** Faces of a convex solid from its face-normal directions (vertices furthest along each normal). */
function facesFromNormals(v: Vec3[], normals: Vec3[]) {
  return normals.map((n0) => {
    const n = norm(n0);
    const max = Math.max(...v.map((p) => dot(p, n)));
    const ids = v.map((p, i) => [dot(p, n), i] as const).filter(([d]) => d > max - 1e-4).map(([, i]) => i);
    const c = centroid(ids.map((i) => v[i]));
    const u = norm(sub(v[ids[0]], c));
    const w = cross(n, u);
    return ids.sort((a, b) => {
      const pa = sub(v[a], c),
        pb = sub(v[b], c);
      return Math.atan2(dot(pa, w), dot(pa, u)) - Math.atan2(dot(pb, w), dot(pb, u));
    });
  });
}

/** Number opposite faces so they add up to n+1, like real dice. */
function oppositeLabels(v: Vec3[], faces: number[][]): string[] {
  const n = faces.length;
  const normals = faces.map((f) => faceNormal(v, f));
  const labels: (string | null)[] = faces.map(() => null);
  let next = 1;
  for (let i = 0; i < n; i++) {
    if (labels[i]) continue;
    labels[i] = String(next);
    let opp = -1,
      best = 0.9;
    normals.forEach((m, j) => {
      if (j !== i && !labels[j] && -dot(m, normals[i]) > best) (best = -dot(m, normals[i])), (opp = j);
    });
    if (opp >= 0) labels[opp] = String(n + 1 - next);
    next++;
  }
  return labels as string[];
}

const scaleAll = (v: Vec3[], s: number): Vec3[] => v.map((p) => [p[0] * s, p[1] * s, p[2] * s]);

function d4(): DieShape {
  const v: Vec3[] = scaleAll(
    [
      [1, 1, 1],
      [-1, -1, 1],
      [-1, 1, -1],
      [1, -1, -1],
    ],
    0.82,
  );
  const faces = orient(v, [
    [1, 2, 3],
    [0, 2, 3],
    [0, 1, 3],
    [0, 1, 2],
  ]);
  return { sides: 4, vertices: v, faces, labels: ["1", "2", "3", "4"], vertexLabels: ["1", "2", "3", "4"], scale: 1.15 };
}

function d6(): DieShape {
  const v: Vec3[] = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) v.push([x * 0.72, y * 0.72, z * 0.72]);
  const normals: Vec3[] = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  const faces = orient(v, facesFromNormals(v, normals));
  return { sides: 6, vertices: v, faces, labels: oppositeLabels(v, faces), scale: 1 };
}

function d8(): DieShape {
  const v: Vec3[] = scaleAll(
    [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ],
    1.05,
  );
  const normals: Vec3[] = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) normals.push([x, y, z]);
  const faces = orient(v, facesFromNormals(v, normals));
  return { sides: 8, vertices: v, faces, labels: oppositeLabels(v, faces), scale: 1 };
}

/** d10: plain 1–10, tens die 00–90, or the d100 units die 0–9 (0 means zero, paired with the tens). */
function d10(tens = false, units = false): DieShape {
  const v: Vec3[] = [];
  const z0 = 0.1056;
  for (let k = 0; k < 10; k++) {
    const a = (k * Math.PI * 2) / 10;
    v.push([Math.cos(a), k % 2 ? z0 : -z0, Math.sin(a)]);
  }
  v.push([0, 1, 0]); // 10 top
  v.push([0, -1, 0]); // 11 bottom
  const faces: number[][] = [];
  for (let i = 0; i < 5; i++) {
    const t = 2 * i;
    faces.push([10, (t + 9) % 10, t, (t + 1) % 10]);
    const b = 2 * i + 1;
    faces.push([11, (b + 9) % 10, b, (b + 1) % 10]);
  }
  const vv = scaleAll(v, 0.98);
  const of = orient(vv, faces);
  const labels = of.map((_, i) => (tens ? `${i === 0 ? "00" : `${i}0`}` : units ? String(i) : String(i + 1)));
  // Alternate top/bottom so opposite faces differ by 5-ish, like the real thing.
  const order = [0, 5, 2, 7, 4, 9, 6, 1, 8, 3];
  return { sides: 10, vertices: vv, faces: of, labels: order.map((o) => labels[o]), scale: 1 };
}

function d12(): DieShape {
  const a = 1 / PHI;
  const v: Vec3[] = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) v.push([x, y, z]);
  for (const s1 of [-1, 1])
    for (const s2 of [-1, 1]) {
      v.push([0, s1 * a, s2 * PHI]);
      v.push([s1 * a, s2 * PHI, 0]);
      v.push([s1 * PHI, 0, s2 * a]);
    }
  const normals: Vec3[] = [];
  for (const s1 of [-1, 1])
    for (const s2 of [-1, 1]) {
      normals.push([0, s1 * PHI, s2]);
      normals.push([s2, 0, s1 * PHI]);
      normals.push([s1 * PHI, s2, 0]);
    }
  const vv = scaleAll(v, 0.62);
  const faces = orient(vv, facesFromNormals(vv, normals));
  return { sides: 12, vertices: vv, faces, labels: oppositeLabels(vv, faces), scale: 1 };
}

function d20(): DieShape {
  const v: Vec3[] = [];
  for (const s1 of [-1, 1])
    for (const s2 of [-1, 1]) {
      v.push([0, s1, s2 * PHI]);
      v.push([s1, s2 * PHI, 0]);
      v.push([s1 * PHI, 0, s2]);
    }
  const a = 1 / PHI;
  const normals: Vec3[] = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) normals.push([x, y, z]);
  for (const s1 of [-1, 1])
    for (const s2 of [-1, 1]) {
      normals.push([0, s1 * PHI, s2 * a]);
      normals.push([s2 * a, 0, s1 * PHI]);
      normals.push([s1 * PHI, s2 * a, 0]);
    }
  const vv = scaleAll(v, 0.62);
  const faces = orient(vv, facesFromNormals(vv, normals));
  return { sides: 20, vertices: vv, faces, labels: oppositeLabels(vv, faces), scale: 1.05 };
}

export function dieShape(sides: number, opts: { tens?: boolean; units?: boolean } = {}): DieShape {
  switch (sides) {
    case 4:
      return d4();
    case 6:
      return d6();
    case 8:
      return d8();
    case 10:
      return d10(opts.tens, opts.units);
    case 12:
      return d12();
    default:
      return d20();
  }
}

export const geom = { sub, dot, cross, norm, centroid };

export type Quat = [number, number, number, number];

function qmul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
function qnorm(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
/** Shortest rotation taking unit vector `from` onto unit vector `to`. */
export function quatFromUnitVectors(from: Vec3, to: Vec3): Quat {
  const c = cross(from, to);
  const d = dot(from, to);
  if (d > 0.999999) return [0, 0, 0, 1];
  if (d < -0.999999) {
    const axis = Math.abs(from[0]) < 0.9 ? norm(cross(from, [1, 0, 0])) : norm(cross(from, [0, 1, 0]));
    return [axis[0], axis[1], axis[2], 0];
  }
  return qnorm([c[0], c[1], c[2], 1 + d]);
}
export function applyQuat(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const ix = w * v[0] + y * v[2] - z * v[1];
  const iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0];
  const iw = -x * v[0] - y * v[1] - z * v[2];
  return [
    ix * w + iw * -x + iy * -z - iz * -y,
    iy * w + iw * -y + iz * -x - ix * -z,
    iz * w + iw * -z + ix * -y - iy * -x,
  ];
}

/**
 * Quaternion that turns a die so `normal` (local, outward) points at the camera and the
 * glyph's up-axis (`faceUp`, in the face plane) stands upright on screen.
 */
export function faceUprightQuat(normal: Vec3, faceUp: Vec3, toCam: Vec3, screenUp: Vec3): Quat {
  const n = norm(normal);
  const cam = norm(toCam);
  const q1 = quatFromUnitVectors(n, cam);
  const project = (v: Vec3): Vec3 | null => {
    const d = dot(v, cam);
    const p: Vec3 = [v[0] - cam[0] * d, v[1] - cam[1] * d, v[2] - cam[2] * d];
    const l = Math.hypot(p[0], p[1], p[2]);
    return l < 1e-6 ? null : [p[0] / l, p[1] / l, p[2] / l];
  };
  const from = project(applyQuat(q1, norm(faceUp)));
  const to = project(screenUp);
  if (!from || !to) return q1;
  return qmul(quatFromUnitVectors(from, to), q1);
}

/** In-face direction the numeral's top points (toward the face's first vertex). */
export function faceUpAxis(shape: DieShape, faceIndex: number): Vec3 {
  const f = shape.faces[faceIndex];
  const pts = f.map((i) => shape.vertices[i]);
  let area = 0;
  const c: Vec3 = [0, 0, 0];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = cross(sub(pts[i], pts[0]), sub(pts[i + 1], pts[0]));
    const w = Math.hypot(a[0], a[1], a[2]) / 2;
    const tc = centroid([pts[0], pts[i], pts[i + 1]]);
    area += w;
    c[0] += tc[0] * w;
    c[1] += tc[1] * w;
    c[2] += tc[2] * w;
  }
  if (area) (c[0] /= area), (c[1] /= area), (c[2] /= area);
  else {
    const cc = centroid(pts);
    c[0] = cc[0];
    c[1] = cc[1];
    c[2] = cc[2];
  }
  // A square points at the middle of an edge so a d6 sits with a side level. Other faces point at a vertex.
  const target = shape.sides === 6 ? centroid([pts[0], pts[1]]) : pts[0];
  return norm(sub(target, c));
}

/** Turn the die so face `faceIndex` looks straight at the camera, numeral upright. */
export function settleFacing(shape: DieShape, faceIndex: number, toCam: Vec3, screenUp: Vec3): Quat {
  const n = faceNormal(shape.vertices, shape.faces[faceIndex]);
  return faceUprightQuat(n, faceUpAxis(shape, faceIndex), toCam, screenUp);
}

/** Playback length for a simulated tumble: always 0.9–1.4s. */
export function tumbleMs(simulatedMs: number): number {
  return Math.min(1400, Math.max(900, simulatedMs / 1.6));
}

/** d100 is two d10s: tens (00–90) and ones (0–9). A face of 100 is 00 + 0. */
export function expandPercentile<T extends { sides: number; value: number; kept?: boolean }>(
  specs: T[],
): (T & { tens?: boolean; units?: boolean })[] {
  const out: (T & { tens?: boolean; units?: boolean })[] = [];
  for (const s of specs) {
    if (s.sides !== 100) {
      out.push(s);
      continue;
    }
    const v = ((s.value % 100) + 100) % 100;
    out.push({ ...s, sides: 10, value: Math.floor(v / 10), tens: true });
    out.push({ ...s, sides: 10, value: v % 10, units: true });
  }
  return out;
}
