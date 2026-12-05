import * as THREE from "three";
import * as CANNON from "cannon-es";
import { dieShape, expandPercentile, faceNormal, geom, settleFacing, tumbleMs, type DieShape, type Vec3 } from "./geometry";

/**
 * Physical 3D dice that land on a result decided by the server.
 *
 * How: each throw is simulated off-screen first (cannon-es, fixed 60 Hz steps) and recorded. We
 * prefer a tumble that lands with the server's value already on top; if none does, that face's
 * label is swapped with the value. Playback is 0.9–1.4s, then the landed face turns square to
 * the camera with the numeral upright. d100 is two d10s. prefers-reduced-motion skips the tumble.
 */
export type DiePalette = { body: string; body2: string; ink: string; edge: string; metal: number; rough: number; glow?: string };
export type ThrowDie = { sides: number; value: number; kept?: boolean };
export type ThrowResult = { durationMs: number; landed: Promise<void> };

const STEP = 1 / 60;
const MAX_STEPS = 60 * 6;

export const PALETTES: Record<string, DiePalette> = {
  // Parchment & candles: ivory dice with bronze numerals.
  "parchment-candles": { body: "#f6edd9", body2: "#e0cfaa", ink: "#1a1008", edge: "#3a2614", metal: 0.08, rough: 0.36 },
  "futuristic-space": { body: "#1b2733", body2: "#0e161f", ink: "#62f2ff", edge: "#1e9fb3", metal: 0.55, rough: 0.3, glow: "#62f2ff" },
  "cosmic-horror": { body: "#2b1a35", body2: "#140b1b", ink: "#a6ff7c", edge: "#4c7a2e", metal: 0.2, rough: 0.5, glow: "#a6ff7c" },
};

export function paletteFor(themeId: string | undefined): DiePalette {
  if (themeId && PALETTES[themeId]) return PALETTES[themeId];
  const css = getComputedStyle(document.documentElement);
  const accent = css.getPropertyValue("--tf-accent").trim() || "#c08a3e";
  return { body: "#f6edd9", body2: "#e0cfaa", ink: "#1a1008", edge: accent || "#3a2614", metal: 0.08, rough: 0.36 };
}

function seeded(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ───────────────────────────── face textures ─────────────────────────────

const texCache = new Map<string, THREE.CanvasTexture>();

function faceTexture(pal: DiePalette, text: string | string[], key: string, corners?: [number, number][], scale = 1) {
  const k = `${key}|${pal.body}|${pal.ink}|${Array.isArray(text) ? text.join(",") : text}`;
  const hit = texCache.get(k);
  if (hit) return hit;
  const S = 1024;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(S * 0.42, S * 0.38, S * 0.04, S / 2, S / 2, S * 0.72);
  grad.addColorStop(0, pal.body);
  grad.addColorStop(1, pal.body2);
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 500; i++) {
    g.fillStyle = `rgba(40,24,8,${Math.random() * 0.025})`;
    g.fillRect(Math.random() * S, Math.random() * S, 2, 2);
  }
  const draw = (t: string, x: number, y: number, size: number, rot = 0) => {
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    g.font = `700 ${size}px "Cinzel", "Liberation Serif", "Noto Serif", Georgia, serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    if (pal.glow) {
      g.shadowColor = pal.glow;
      g.shadowBlur = 22;
    }
    g.lineWidth = Math.max(3, size / 16);
    g.strokeStyle = pal.body;
    g.strokeText(t, 0, 0);
    g.fillStyle = pal.ink;
    g.fillText(t, 0, 0);
    if (/[69]/.test(t)) g.fillRect(-size * 0.32, size * 0.4, size * 0.64, Math.max(4, size * 0.07));
    g.restore();
  };
  if (Array.isArray(text) && corners) {
    text.forEach((t, i) => {
      const [u, v] = corners[i];
      const x = S / 2 + (u * S - S / 2) * 0.58,
        y = S / 2 + (v * S - S / 2) * 0.58;
      draw(t, x, y, S * 0.24, Math.atan2(y - S / 2, x - S / 2) + Math.PI / 2);
    });
  } else {
    const t = String(text);
    // ~45% of the face. Triangles pass a slightly smaller scale so the glyph stays inside the corners.
    // One digit fills about 45% of the face; two digits a little less so they stay inside the corners.
    draw(t, S / 2, S / 2, (t.length > 1 ? S * 0.46 : S * 0.56) * scale);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  texCache.set(k, tex);
  return tex;
}

// ───────────────────────────── die model ─────────────────────────────

type Built = {
  shape: DieShape;
  geometry: THREE.BufferGeometry;
  /** Per face: UVs of its vertices (for d4 corner labels). */
  faceUv: [number, number][][];
  normals: Vec3[];
};
const builtCache = new Map<string, Built>();
const variantOf = (spec: { tens?: boolean; units?: boolean }): "" | "t" | "u" => (spec.tens ? "t" : spec.units ? "u" : "");

const BEVEL = 0.12;
const LIFT = 0.035;

function areaCentroid(pts: Vec3[]): Vec3 {
  let area = 0;
  const c: Vec3 = [0, 0, 0];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = geom.cross(geom.sub(pts[i], pts[0]), geom.sub(pts[i + 1], pts[0]));
    const w = Math.hypot(a[0], a[1], a[2]) / 2;
    const tc = geom.centroid([pts[0], pts[i], pts[i + 1]]);
    area += w;
    c[0] += tc[0] * w;
    c[1] += tc[1] * w;
    c[2] += tc[2] * w;
  }
  if (!area) return geom.centroid(pts);
  return [c[0] / area, c[1] / area, c[2] / area];
}

/** Pull each corner toward the face centre and lift it so a bevel can sit between faces. */
function insetFace(pts: Vec3[], n: Vec3): Vec3[] {
  const c = areaCentroid(pts);
  return pts.map((p) => [
    c[0] + (p[0] - c[0]) * (1 - BEVEL) + n[0] * LIFT,
    c[1] + (p[1] - c[1]) * (1 - BEVEL) + n[1] * LIFT,
    c[2] + (p[2] - c[2]) * (1 - BEVEL) + n[2] * LIFT,
  ]);
}

/** variant: "t" = d100 tens die, "u" = d100 units die (0–9), "" = normal. */
function build(sides: number, variant: "" | "t" | "u" = ""): Built {
  const key = `${sides}${variant}`;
  const hit = builtCache.get(key);
  if (hit) return hit;
  const shape = dieShape(sides, { tens: variant === "t", units: variant === "u" });
  const pos: number[] = [];
  const uv: number[] = [];
  const geo = new THREE.BufferGeometry();
  const faceUv: [number, number][][] = [];
  const insets: Vec3[][] = [];
  let start = 0;
  shape.faces.forEach((f, fi) => {
    const pts = f.map((i) => shape.vertices[i]);
    const n = faceNormal(shape.vertices, f);
    const inset = insetFace(pts, n);
    insets.push(inset);
    const c = areaCentroid(inset);
    // d6: the glyph's up is an edge midpoint, so the square sits with a side level.
    const upRef = sides === 6 ? geom.centroid([inset[0], inset[1]]) : inset[0];
    const u = geom.norm(geom.sub(upRef, c));
    const w = geom.cross(u, n);
    const local = inset.map((p) => {
      const d = geom.sub(p, c);
      return [geom.dot(d, w), geom.dot(d, u)] as [number, number];
    });
    const r = Math.max(...local.map(([x, y]) => Math.hypot(x, y)), 1e-4) * (sides === 10 ? 1.2 : 1.02);
    const uvs = local.map(([x, y]) => [0.5 + x / (2 * r), 0.5 - y / (2 * r)] as [number, number]);
    faceUv.push(uvs);
    let count = 0;
    for (let i = 1; i < inset.length - 1; i++) {
      for (const k of [0, i, i + 1]) {
        pos.push(...inset[k]);
        uv.push(uvs[k][0], 1 - uvs[k][1]);
        count++;
      }
    }
    geo.addGroup(start, count, fi);
    start += count;
  });
  // One quad per edge, between the two inset faces, so each numbered plane reads separately.
  const edges = new Map<string, { a: Vec3; b: Vec3 }[]>();
  shape.faces.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) {
      const va = f[i];
      const vb = f[(i + 1) % f.length];
      const keyE = va < vb ? `${va}|${vb}` : `${vb}|${va}`;
      const list = edges.get(keyE) ?? [];
      list.push({ a: insets[fi][i], b: insets[fi][(i + 1) % f.length] });
      edges.set(keyE, list);
    }
  });
  const bevelIndex = shape.faces.length;
  let bevelCount = 0;
  const pushTri = (a: Vec3, b: Vec3, c: Vec3) => {
    pos.push(...a, ...b, ...c);
    uv.push(0, 0, 1, 0, 1, 1);
    bevelCount += 3;
  };
  for (const list of edges.values()) {
    if (list.length < 2) continue;
    const r0 = list[0];
    const r1 = list[1];
    const nearA = geom.sub(r0.a, r1.a);
    const nearB = geom.sub(r0.a, r1.b);
    const da = nearA[0] ** 2 + nearA[1] ** 2 + nearA[2] ** 2;
    const db = nearB[0] ** 2 + nearB[1] ** 2 + nearB[2] ** 2;
    const pB = da < db ? r1.b : r1.a;
    const pA = da < db ? r1.a : r1.b;
    const mid = geom.centroid([r0.a, r0.b, pB, pA]);
    const nrm = geom.cross(geom.sub(r0.b, r0.a), geom.sub(pB, r0.a));
    const outward = geom.dot(nrm, mid) >= 0;
    if (outward) {
      pushTri(r0.a, r0.b, pB);
      pushTri(r0.a, pB, pA);
    } else {
      pushTri(r0.a, pB, r0.b);
      pushTri(r0.a, pA, pB);
    }
  }
  if (bevelCount) geo.addGroup(start, bevelCount, bevelIndex);
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  const b: Built = { shape, geometry: geo, faceUv, normals: shape.faces.map((f) => faceNormal(shape.vertices, f)) };
  builtCache.set(key, b);
  return b;
}

type LiveDie = {
  spec: ThrowDie & { tens?: boolean; units?: boolean };
  built: Built;
  mesh: THREE.Mesh;
  labels: string[];
  frames: Float32Array; // x y z qx qy qz qw per frame
};

// ───────────────────────────── engine ─────────────────────────────

export class DiceEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private dice: LiveDie[] = [];
  private raf = 0;
  /** Floor area under the dice tray (minus a margin), walled in so dice never roam over the UI. */
  private bounds = { x0: -8, x1: 8, z0: -6, z1: 6 };
  /** The tray, as fractions of the canvas (0,0 = top-left). */
  private tray = { x0: 0, y0: 0, x1: 1, y1: 1 };
  private flash: THREE.Mesh | null = null;
  private diceCount = 1;
  private maxR = 1.2;
  /** World-space box the settled dice occupy. The camera is fitted to this. */
  private framed = { center: new THREE.Vector3(0, 1.1, 0), spanX: 2.6, spanY: 2.6, fill: 0.73 };
  private slots: THREE.Vector3[] = [];
  private blobs: THREE.Mesh[] = [];
  disposed = false;

  constructor(
    private canvas: HTMLCanvasElement,
    private palette: DiePalette,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.camera = new THREE.PerspectiveCamera(32, 1, 1, 200);
    this.scene.add(new THREE.HemisphereLight(0xfff8ee, 0x1a0e08, 0.72));
    const key = new THREE.DirectionalLight(0xfff3dc, 4.2);
    key.position.set(-9, 14, 7);
    key.castShadow = true;
    key.shadow.bias = -0.0008;
    key.shadow.normalBias = 0.04;
    key.shadow.mapSize.set(512, 512);
    const sc = key.shadow.camera as THREE.OrthographicCamera;
    sc.left = sc.bottom = -16;
    sc.right = sc.top = 16;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xffe2b8, 2.1);
    rim.position.set(8, 5, -11);
    this.scene.add(rim);
    const fill = new THREE.DirectionalLight(0xd9c7a4, 0.55);
    fill.position.set(2, 3, 12);
    this.scene.add(fill);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShadowMaterial({ opacity: 0.38 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.resize();
  }

  setPalette(p: DiePalette) {
    this.palette = p;
  }

  /** Cap the framebuffer. A 3440×1440 canvas at device DPR is what made rolls drop frames. */
  private pixelRatio() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    const w = this.canvas.clientWidth || 600;
    const h = this.canvas.clientHeight || 360;
    const budget = 800 * 480;
    if (w * h * dpr * dpr <= budget) return dpr;
    return Math.max(1, Math.sqrt(budget / (w * h)));
  }

  /** Fit the settled dice in the tray. One die fills ~73% of the height; several share it with a margin. */
  private applyFrame() {
    const { center, spanX, spanY, fill } = this.framed;
    const fovDeg = 28;
    const fov = (fovDeg * Math.PI) / 180;
    const aspect = Math.max(0.5, this.camera.aspect || 1.7);
    const distV = spanY / (2 * Math.tan(fov / 2) * fill);
    const hFov = 2 * Math.atan(Math.tan(fov / 2) * aspect);
    const distH = spanX / (2 * Math.tan(hFov / 2) * fill);
    const dist = Math.max(distV, distH, 3.2);
    this.camera.fov = fovDeg;
    this.camera.position.set(center.x, center.y + dist * 0.58, center.z + dist * 0.82);
    this.camera.lookAt(center);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  /** Where each die sits once settled. Two rows once there are more than three, so 8d6 still fits. */
  private arrangement(): THREE.Vector3[] {
    const radii = this.dice.map((d) => this.radiusOf(d));
    this.maxR = Math.max(1, ...radii);
    const n = this.dice.length;
    const cols = n <= 3 ? n : Math.ceil(n / 2);
    const rows = Math.ceil(n / cols);
    const gap = this.maxR * 2.7;
    const positions = this.dice.map((d, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = (col - (cols - 1) / 2) * gap;
      const z = (row - (rows - 1) / 2) * gap;
      return new THREE.Vector3(x, radii[i] * 1.02, z);
    });
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    positions.forEach((p, i) => {
      const r = radii[i];
      minX = Math.min(minX, p.x - r); maxX = Math.max(maxX, p.x + r);
      minY = Math.min(minY, p.y - r); maxY = Math.max(maxY, p.y + r);
      minZ = Math.min(minZ, p.z - r); maxZ = Math.max(maxZ, p.z + r);
    });
    const spanZ = Math.max(0, maxZ - minZ);
    const center = new THREE.Vector3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    // A single die is fitted to its own height. A group is padded for the near row, which perspective enlarges.
    const depthPad = n === 1 ? 0 : spanZ * 0.5;
    this.framed = {
      center,
      spanX: maxX - minX + depthPad,
      spanY: maxY - minY + depthPad * 0.25,
      fill: n === 1 ? 0.76 : 0.82,
    };
    return positions;
  }

  resize() {
    const w = this.canvas.clientWidth || 600;
    const h = this.canvas.clientHeight || 360;
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.applyFrame();
    // Intersect the frustum edges with the plane the dice centres move in (y ≈ 1).
    const hit = (nx: number, ny: number) => {
      const v = new THREE.Vector3(nx, ny, 0.5).unproject(this.camera);
      const dir = v.sub(this.camera.position).normalize();
      const planeY = this.framed.center.y;
      const t = (planeY - this.camera.position.y) / dir.y;
      return this.camera.position.clone().add(dir.multiplyScalar(t));
    };
    const T = this.tray;
    const nx = (f: number) => f * 2 - 1,
      ny = (f: number) => 1 - f * 2;
    const tl = hit(nx(T.x0), ny(T.y0)),
      tr = hit(nx(T.x1), ny(T.y0)),
      bl = hit(nx(T.x0), ny(T.y1)),
      br = hit(nx(T.x1), ny(T.y1));
    // Perspective makes the tray a trapezoid on the floor; use the rectangle inside it.
    // Inset by the die radius so a tumbling die's silhouette stays inside the tray.
    const m = this.maxR * 1.05;
    const b = { x0: Math.max(tl.x, bl.x) + m, x1: Math.min(tr.x, br.x) - m, z0: Math.max(tl.z, tr.z) + m, z1: Math.min(bl.z, br.z) - m };
    this.bounds = b;
  }

  /** Confine the dice to this part of the screen (fractions of the canvas). */
  setTray(r: { x0: number; y0: number; x1: number; y1: number }) {
    this.tray = r;
    this.resize();
  }

  private material(pal: DiePalette, tex: THREE.Texture) {
    return new THREE.MeshStandardMaterial({
      map: tex,
      metalness: pal.metal,
      roughness: pal.rough,
      flatShading: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
  }

  private bevelMaterial(pal: DiePalette) {
    // Dark enough that a lit edge stays a dark resin bevel, not a pale stripe across the face.
    const color = new THREE.Color(pal.edge).lerp(new THREE.Color("#0a0603"), 0.78);
    return new THREE.MeshStandardMaterial({
      color,
      metalness: 0.05,
      roughness: 0.78,
      flatShading: true,
    });
  }

  private applyLabels(d: LiveDie) {
    const pal = this.palette;
    const key = `d${d.spec.sides}${variantOf(d.spec)}`;
    const mats: THREE.Material[] = d.built.shape.faces.map((_, fi) => {
      const tri = d.spec.sides === 4 || d.spec.sides === 8 || d.spec.sides === 20;
      const sc = tri ? 0.96 : 1.05;
      return this.material(pal, faceTexture(pal, d.labels[fi], `${key}s${sc}`, undefined, sc));
    });
    mats.push(this.bevelMaterial(pal));
    if (d.spec.kept === false) {
      for (const m of mats) {
        const mat = m as THREE.MeshStandardMaterial;
        mat.transparent = true;
        mat.opacity = 0.34;
        mat.depthWrite = false;
      }
    }
    const old = d.mesh.material as THREE.Material[] | THREE.Material;
    d.mesh.material = mats;
    if (Array.isArray(old)) old.forEach((m) => m.dispose());
    else old?.dispose?.();
  }

  private clear() {
    for (const d of this.dice) {
      this.scene.remove(d.mesh);
      (d.mesh.material as THREE.Material[]).forEach((m) => m.dispose());
    }
    this.dice = [];
    for (const b of this.blobs) {
      this.scene.remove(b);
      b.geometry.dispose();
      (b.material as THREE.Material).dispose();
    }
    this.blobs = [];
    if (this.flash) {
      this.scene.remove(this.flash);
      this.flash = null;
    }
  }

  private makeDie(spec: ThrowDie & { tens?: boolean; units?: boolean }): LiveDie {
    const built = build(spec.sides, variantOf(spec));
    const mesh = new THREE.Mesh(built.geometry, []);
    mesh.scale.setScalar(built.shape.scale);
    mesh.castShadow = false;
    this.scene.add(mesh);
    return { spec, built, mesh, labels: [...built.shape.labels], frames: new Float32Array(0) };
  }

  private radiusOf(d: LiveDie) {
    const s = d.mesh.scale.x;
    let m = 0;
    for (const v of d.built.shape.vertices) m = Math.max(m, Math.hypot(v[0], v[1], v[2]) * s);
    return m || 1;
  }

  private wanted(spec: { value: number; tens?: boolean }): string {
    if (spec.tens) return spec.value === 0 ? "00" : `${spec.value}0`;
    return String(spec.value);
  }

  private facePointing(d: LiveDie, q: THREE.Quaternion, dir: THREE.Vector3): number {
    let best = 0;
    let bestD = -Infinity;
    d.built.normals.forEach((n, fi) => {
      const dd = new THREE.Vector3(...n).applyQuaternion(q).dot(dir);
      if (dd > bestD) (bestD = dd), (best = fi);
    });
    return best;
  }

  /** Quaternion that turns face `fi` squarely toward the camera, numeral upright. */
  private quatForFace(d: LiveDie, fi: number, at: THREE.Vector3): THREE.Quaternion {
    const toCam = this.camera.position.clone().sub(at);
    const screenUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const target = settleFacing(d.built.shape, fi, [toCam.x, toCam.y, toCam.z], [screenUp.x, screenUp.y, screenUp.z]);
    return new THREE.Quaternion(target[0], target[1], target[2], target[3]);
  }

  /** One die, walled into the tray. Returns the recorded tumble. */
  private simulateOne(d: LiveDie, rnd: () => number): { frames: Float32Array; steps: number } {
    const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -50, 0) });
    world.allowSleep = true;
    const diceMat = new CANNON.Material("dice");
    const floorMat = new CANNON.Material("floor");
    world.addContactMaterial(new CANNON.ContactMaterial(diceMat, floorMat, { friction: 0.32, restitution: 0.36 }));
    const floor = new CANNON.Body({ mass: 0, material: floorMat, shape: new CANNON.Plane() });
    floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    world.addBody(floor);
    const wall = (x: number, z: number, ry: number) => {
      const b = new CANNON.Body({ mass: 0, material: floorMat, shape: new CANNON.Plane() });
      b.quaternion.setFromEuler(0, ry, 0);
      b.position.set(x, 0, z);
      world.addBody(b);
    };
    // Spin in place. A settled die fills most of the tray, so a long travel would clip.
    const radius = this.radiusOf(d);
    const travel = radius * (this.diceCount === 1 ? 0.28 : 0.16);
    const half = radius + travel;
    wall(-half, 0, Math.PI / 2);
    wall(half, 0, -Math.PI / 2);
    wall(0, -half, 0);
    wall(0, half, Math.PI);
    const sh = d.built.shape;
    const verts = sh.vertices.map((v) => new CANNON.Vec3(v[0] * sh.scale, v[1] * sh.scale, v[2] * sh.scale));
    const shape = new CANNON.ConvexPolyhedron({ vertices: verts, faces: sh.faces });
    const body = new CANNON.Body({ mass: 1, material: diceMat, shape, linearDamping: 0.16, angularDamping: 0.14, sleepSpeedLimit: 0.4, sleepTimeLimit: 0.2 });
    body.position.set((rnd() - 0.5) * travel, radius + travel, (rnd() - 0.5) * travel);
    body.velocity.set((rnd() - 0.5) * 3.5, 1.4 + rnd(), (rnd() - 0.5) * 2.5);
    body.angularVelocity.set((rnd() - 0.5) * 26, (rnd() - 0.5) * 26, (rnd() - 0.5) * 26);
    body.quaternion.setFromEuler(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28);
    world.addBody(body);
    const rec: number[] = [];
    let steps = 0;
    for (; steps < MAX_STEPS; steps++) {
      world.step(STEP);
      const p = body.position;
      const q = body.quaternion;
      rec.push(p.x, p.y, p.z, q.x, q.y, q.z, q.w);
      if (steps > 28 && body.sleepState === CANNON.Body.SLEEPING) {
        steps += 1;
        break;
      }
    }
    return { frames: Float32Array.from(rec), steps: rec.length / 7 };
  }

  /** Prefers-reduced-motion: no tumble, the rolled face already square to the camera. */
  private presentStill(slots: THREE.Vector3[]) {
    this.dice.forEach((d, i) => {
      const at = slots[i];
      d.mesh.position.copy(at);
      const want = this.wanted(d.spec);
      const fi = Math.max(0, d.labels.indexOf(want));
      d.mesh.quaternion.copy(this.quatForFace(d, fi, at));
      this.applyLabels(d);
      this.addBlob(at.x, at.z, this.radiusOf(d));
    });
  }

  private addBlob(x: number, z: number, radius: number) {
    const blob = new THREE.Mesh(
      new THREE.CircleGeometry(radius * 0.72, 24),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }),
    );
    blob.rotation.x = -Math.PI / 2;
    blob.position.set(x, 0.02, z);
    this.scene.add(blob);
    this.blobs.push(blob);
  }

  /**
   * Simulate, keep the server's value on the face that lands upward, then animate.
   * `skipTumble` shows that face immediately (prefers-reduced-motion).
   */
  throw(specs: ThrowDie[], opts: { seed?: number; flourish?: "crit" | "fumble" | null; skipTumble?: boolean } = {}): ThrowResult {
    this.clear();
    const expanded = expandPercentile(specs);
    this.diceCount = Math.max(1, expanded.length);
    const rnd = seeded(opts.seed ?? Math.floor(Math.random() * 1e9));
    this.dice = expanded.map((spec) => this.makeDie(spec));
    const slots = (this.slots = this.arrangement());
    this.resize();
    const flourish = opts.flourish ?? null;
    if (opts.skipTumble) {
      this.presentStill(slots);
      if (flourish) this.onLand(flourish);
      this.renderer.render(this.scene, this.camera);
      return { durationMs: 0, landed: Promise.resolve() };
    }

    const up = new THREE.Vector3(0, 1, 0);
    let steps = 1;
    for (const d of this.dice) {
      const want = this.wanted(d.spec);
      let chosen = this.simulateOne(d, rnd);
      const endQuat = (frames: Float32Array) => new THREE.Quaternion(frames[frames.length - 4], frames[frames.length - 3], frames[frames.length - 2], frames[frames.length - 1]);
      let q = endQuat(chosen.frames);
      let face = this.facePointing(d, q, up);
      for (let attempt = 0; attempt < 28 && d.labels[face] !== want; attempt++) {
        const sim = this.simulateOne(d, rnd);
        const qq = endQuat(sim.frames);
        const ff = this.facePointing(d, qq, up);
        chosen = sim;
        q = qq;
        face = ff;
        if (d.labels[ff] === want) break;
      }
      if (d.labels[face] !== want) {
        const j = d.labels.indexOf(want);
        if (j >= 0) [d.labels[face], d.labels[j]] = [d.labels[j], d.labels[face]];
      }
      d.frames = chosen.frames;
      steps = Math.max(steps, chosen.steps);
    }
    for (const d of this.dice) {
      const have = d.frames.length / 7;
      if (have >= steps) continue;
      const last = d.frames.slice((have - 1) * 7, have * 7);
      const extra = new Float32Array(steps * 7);
      extra.set(d.frames);
      for (let i = have; i < steps; i++) extra.set(last, i * 7);
      d.frames = extra;
    }
    this.dice.forEach((d, i) => {
      const slot = slots[i];
      for (let f = 0; f < steps; f++) {
        d.frames[f * 7] += slot.x;
        d.frames[f * 7 + 2] += slot.z;
      }
      this.applyLabels(d);
    });

    const durationMs = tumbleMs(steps * STEP * 1000);
    const landed = new Promise<void>((resolve) => this.play(steps, durationMs, flourish, resolve));
    return { durationMs, landed };
  }

  /** Rotation that turns the landed (upward) face squarely toward the camera. */
  private settleQuat(d: LiveDie): THREE.Quaternion {
    const q = d.mesh.quaternion;
    const face = this.facePointing(d, q, new THREE.Vector3(0, 1, 0));
    const at = d.mesh.position.clone();
    at.y = this.radiusOf(d) * 1.05;
    return this.quatForFace(d, face, at);
  }

  private play(steps: number, durationMs: number, flourish: "crit" | "fumble" | null, done: () => void) {
    cancelAnimationFrame(this.raf);
    const t0 = performance.now();
    const settleMs = 420;
    let resolved = false;
    let landedQ: THREE.Quaternion[] | null = null;
    let settleTo: THREE.Quaternion[] | null = null;
    let landedPos: THREE.Vector3[] | null = null;
    let presentPos: THREE.Vector3[] | null = null;
    const tick = () => {
      if (this.disposed) return;
      const t = performance.now() - t0;
      if (t < durationMs) {
        const u = Math.min(1, t / Math.max(durationMs, 1));
        const eased = 1 - (1 - u) ** 3;
        const f = Math.min(steps - 1, Math.floor(eased * (steps - 1)));
        for (const d of this.dice) {
          const o = f * 7;
          d.mesh.position.set(d.frames[o], d.frames[o + 1], d.frames[o + 2]);
          d.mesh.quaternion.set(d.frames[o + 3], d.frames[o + 4], d.frames[o + 5], d.frames[o + 6]);
        }
      } else {
        if (!landedQ) {
          for (const d of this.dice) {
            const o = (steps - 1) * 7;
            d.mesh.position.set(d.frames[o], d.frames[o + 1], d.frames[o + 2]);
            d.mesh.quaternion.set(d.frames[o + 3], d.frames[o + 4], d.frames[o + 5], d.frames[o + 6]);
          }
          landedQ = this.dice.map((d) => d.mesh.quaternion.clone());
          landedPos = this.dice.map((d) => d.mesh.position.clone());
          settleTo = this.dice.map((d) => this.settleQuat(d));
          presentPos = this.dice.map((d, i) => this.slots[i]?.clone() ?? new THREE.Vector3(landedPos![i].x, this.radiusOf(d) * 1.02, landedPos![i].z));
        }
        const k = Math.min(1, (t - durationMs) / settleMs);
        const e = k * k * (3 - 2 * k);
        this.dice.forEach((d, i) => {
          d.mesh.quaternion.copy(landedQ![i]).slerp(settleTo![i], e);
          d.mesh.position.lerpVectors(landedPos![i], presentPos![i], e);
        });
      }
      if (t >= durationMs + settleMs && !resolved) {
        resolved = true;
        this.dice.forEach((d, i) => this.addBlob(presentPos![i].x, presentPos![i].z, this.radiusOf(d)));
        this.onLand(flourish);
        done();
      }
      if (this.flash) {
        const k = Math.min(1, (t - durationMs) / 900);
        this.flash.scale.setScalar(1 + k * 4);
        (this.flash.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - k);
      }
      this.renderer.render(this.scene, this.camera);
      if (t < durationMs + settleMs + 1200) this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private onLand(flourish: "crit" | "fumble" | null) {
    // Discarded advantage / disadvantage die fades back.
    for (const d of this.dice) {
      if (d.spec.kept === false) for (const m of d.mesh.material as THREE.MeshStandardMaterial[]) (m.transparent = true), (m.opacity = 0.34);
    }
    if (!flourish) return;
    const main = this.dice.find((d) => d.spec.kept !== false) ?? this.dice[0];
    if (!main) return;
    const color = flourish === "crit" ? (this.palette.glow ?? "#ffd36b") : "#d2392b";
    const r = this.radiusOf(main);
    const ring = new THREE.Mesh(new THREE.RingGeometry(r * 0.82, r * 1.12, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(main.mesh.position.x, 0.05, main.mesh.position.z);
    this.scene.add(ring);
    this.flash = ring;
    for (const m of main.mesh.material as THREE.MeshStandardMaterial[]) {
      m.emissive = new THREE.Color(color);
      m.emissiveIntensity = flourish === "crit" ? 0.35 : 0.25;
    }
  }

  /** The number on the face pointing at the camera (for tests / accessibility). */
  topLabels(): string[] {
    return this.dice.map((d) => {
      const toCam = this.camera.position.clone().sub(d.mesh.position).normalize();
      return d.labels[this.facePointing(d, d.mesh.quaternion, toCam)];
    });
  }

  /** Where each die came to rest, in CSS pixels (for result labels). */
  screenPositions(): { x: number; y: number }[] {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    return this.dice.map((d) => {
      const v = d.mesh.position.clone().project(this.camera);
      return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
    });
  }

  fadeOut() {
    cancelAnimationFrame(this.raf);
    this.clear();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.clear();
    this.renderer.dispose();
  }
}

/** Is WebGL available at all? */
export function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}
