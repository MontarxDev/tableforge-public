import { buildTokenClick } from "../hud/buildPanels";
import { Icon } from "../ui/Icon";
import { weatherBox } from "./weatherBox";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isMapUnrevealedForViewer, MAP_UNREVEALED_MESSAGE } from "./mapEmpty";
import { IntentOverlay } from "../combat/IntentOverlay";
import { AimOverlay, ActionDock, RemoteAims, useActions, useAimBroadcast, type AimState } from "./AimLayer";
import { HotbarIcon } from "../ui/HotbarIcon";
import { isEditableHotkeyTarget, isSpaceHotkey } from "../ui/hotkeys";
import { aimPreview } from "@tableforge/shared";
import { FxLayer } from "../combat/FxLayer";
import type { CombatIntent } from "@tableforge/shared";
import { worldAnimating } from "./world-layer";
import {
  ALERT_LABEL,
  CELL_FT,
  fallDice,
  MAP_BIOMES,
  TEMPLATE_SHAPES,
  TERRAIN_LABEL,
  floodFillCells,
  roomCells,
  findPath,
  footprint,
  hpStatus,
  lightGrid,
  lightHint,
  darknessMask,
  LIGHT_PRESETS,
  LIGHTING_LABEL,
  MAP_LIGHTINGS,
  mapLighting,
  type AreaTemplate,
  type BattleMap,
  type MapBiome,
  type MapPin,
  type MapToken,
  type TemplateShape,
  type TerrainChar,
} from "@tableforge/shared";
import { api, apiUrl, getToken } from "../../api";
import { baseKey, drawScene, renderBase, type Base, type View } from "./render";
import "./battlemap.css";

type Tool = "move" | "ruler" | "template" | "reveal" | "hide" | "paint" | "token" | "room" | "fill" | "pin" | "stamp" | "ping" | "ink" | "door";
type Cell = { x: number; y: number };
export type TemplateDraft = { shape: TemplateShape; sizeFt: number; widthFt?: number; label?: string; spellSlug?: string | null };

const PAINT: TerrainChar[] = [".", "#", "+", "/", ",", "~", "T", "o", "=", "^", " "];
/** Paint pseudo-terrain: a secret door (a door to the DM, wall to players until found). */
const SECRET = "S";
const isRound = (shape: TemplateShape) => shape === "sphere" || shape === "cylinder";
export const templateHint = (shape: TemplateShape) =>
  shape === "emanation" ? "Tap a creature — the area surrounds it and moves with it" : isRound(shape) ? "Tap the centre (grid corner)" : "Press at the origin, drag toward the target";

/** Phones: cell size (CSS px) when following your token, and the floor when framing you with nearby foes (a 1-square token stays a thumb-sized target). */
const PHONE_CELL = 40;
const PHONE_MIN_CELL = 26;

/**
 * Cell size for one frame. The stage (`full`) grows until neither black edge is wider than 24px,
 * cropping the long axis so a wide monitor doesn't letterbox a small grid. Phone and TV keep
 * their caps so a couch or a thumb stays readable.
 */
export function stageCellSize(W: number, H: number, bw: number, bh: number, variant: string): number {
  const cols = Math.max(0.001, bw);
  const rows = Math.max(0.001, bh);
  const contain = Math.min(W / cols, H / rows);
  if (variant === "tv") return Math.max(6, Math.min(64, contain));
  if (variant !== "full") return Math.max(6, Math.min(56, contain));
  const marginX = W - cols * contain;
  const marginY = H - rows * contain;
  if (marginX > 48 || marginY > 48) return Math.max(6, Math.max((W - 48) / cols, (H - 48) / rows));
  return Math.max(6, contain);
}

/**
 * Interactive battle map. Variants: "tv" (display only, auto-centres on the active token),
 * "phone" (pinch-zoom; move your own token on your turn; ruler and templates), "full" (DM tools).
 * All changes go through the host, which validates movement and broadcasts a `battlemap` event.
 */
export function BattleMapView(props: {
  map: BattleMap;
  isDm: boolean;
  meUserId: string | null;
  variant: "tv" | "phone" | "full";
  inCombat?: boolean;
  combat?: any | null;
  catalogId?: string;
  onMap: (m: BattleMap | null) => void;
  /** External template request (from a spell card). */
  templateRequest?: TemplateDraft | null;
  onTemplateConsumed?: () => void;
  height?: string;
  /** DM "Preview as player": render exactly what that viewer gets, with no editing or moving. */
  readOnly?: boolean;
  /** Simultaneous-plan intent lines (glowing paths). */
  intents?: CombatIntent[];
  /** When true, token drag sets a planned intent path instead of moving on the map. */
  planningMode?: boolean;
  combatId?: string | null;
  onPlanPath?: (info: { tokenId: string; combatantId: string | null; name: string; path: { x: number; y: number }[]; targetTokenId?: string | null; targetName?: string | null }) => void;
  /** Friendlier Build-view tools (room, fill, pins) and a place-from-palette preset. */
  buildMode?: boolean;
  buildTool?: Tool;
  buildTerrain?: TerrainChar;
  onBuildTool?: (t: Tool) => void;
  placePreset?: { name: string; kind?: MapToken["kind"]; monsterSlug?: string; artUrl?: string | null; journalEntryId?: string | null; encounterId?: string | null; hidden?: boolean } | null;
  onSelectToken?: (t: MapToken | null) => void;
  onSelectPin?: (p: MapPin | null) => void;
  /** Drop-in room template; a click stamps it at that cell. */
  stampKind?: "tavern" | "crypt" | "camp" | "cave" | "shop" | null;
  /** TV window that may ping, point, and play preset effects. The narration table stays display-only. */
  allowPing?: boolean;
}) {
  const { map: m, isDm, variant } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const baseRef = useRef<Base | null>(null);
  const viewRef = useRef<View>({ s: 32, ox: 0, oy: 0 });
  /** React copy of the canvas view (pan / zoom), for the SVG intent lines and the fx layer. */
  const [vsnap, setVsnap] = useState<View>({ s: 32, ox: 0, oy: 0 });
  const vsnapRef = useRef<View>(vsnap);
  const fitted = useRef<string>("");
  const dirty = useRef(true);
  const anim = useRef<{ from: View; to: View; t0: number; ms: number } | null>(null);
  const [tool, setTool] = useState<Tool>(props.allowPing ? "ping" : "move");
  const cuesRef = useRef<{ kind: string; x?: number; y?: number; name?: string; color?: string; preset?: string; at: number; on?: boolean }[]>([]);
  const [inkKind, setInkKind] = useState<"free" | "line" | "rect" | "circle" | "text">("free");
  const [inkLayer, setInkLayer] = useState<"table" | "dm">("table");
  const [pinAudience, setPinAudience] = useState<"dm" | "table">("dm");
  const [pinRef, setPinRef] = useState<"none" | "journal" | "handout">("none");
  const [fxPreset, setFxPreset] = useState<"" | "fire" | "smoke" | "burst" | "lightning" | "radiant">("");
  useEffect(() => {
    const onCue = (e: Event) => {
      const cue = (e as CustomEvent).detail;
      if (!cue) return;
      if (cue.kind === "focus" && Number.isFinite(cue.x)) {
        const c = canvasRef.current;
        if (c?.clientWidth) {
          const s = Math.max(viewRef.current.s, variant === "tv" ? 48 : 36);
          const to = { s, ox: c.clientWidth / 2 - (cue.x + 0.5) * s, oy: c.clientHeight / 2 - (cue.y + 0.5) * s };
          anim.current = { from: { ...viewRef.current }, to, t0: performance.now(), ms: 650 };
        }
      }
      if (cue.kind === "pointer") {
        cuesRef.current = cuesRef.current.filter((c) => !(c.kind === "pointer" && c.name === cue.name));
        if (cue.on !== false) cuesRef.current.push({ ...cue, at: performance.now() });
      } else if (cue.kind === "ping" || cue.kind === "focus" || cue.kind === "fx") {
        cuesRef.current.push({ ...cue, at: performance.now() });
      }
      const now = performance.now();
      cuesRef.current = cuesRef.current.filter((c) => c.kind === "pointer" || now - c.at < (c.kind === "fx" ? 1700 : 2600));
      dirty.current = true;
    };
    window.addEventListener("tf:cue", onCue);
    return () => window.removeEventListener("tf:cue", onCue);
  }, [variant]);
  const [selected, setSelected] = useState<string | null>(null);
  // Linked highlight with the initiative bar ("tf:hover-combatant" both ways).
  const hotRef = useRef<string | null>(null);
  useEffect(() => {
    const on = (e: any) => {
      hotRef.current = e.detail?.id ?? null;
      dirty.current = true;
    };
    window.addEventListener("tf:hover-combatant", on);
    return () => window.removeEventListener("tf:hover-combatant", on);
  }, []);
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);
  const [tpl, setTpl] = useState<TemplateDraft>({ shape: "sphere", sizeFt: 20 });
  const [terrain, setTerrain] = useState<TerrainChar | typeof SECRET>("#");
  const [monster, setMonster] = useState<{ name: string; slug?: string } | null>(null);
  useEffect(() => {
    if (props.buildTool) setTool(props.buildTool);
  }, [props.buildTool]);
  useEffect(() => {
    if (props.buildTerrain) setTerrain(props.buildTerrain);
  }, [props.buildTerrain]);
  const [assetTick, setAssetTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [aim, setAim] = useState<AimState | null>(null);
  const [aimBusy, setAimBusy] = useState(false);
  const [aimPoke, setAimPoke] = useState(0);
  const overlay = useRef<{
    dragToken: { id: string; x: number; y: number } | null;
    path: { cells: Cell[]; costFt: number; ok: boolean } | null;
    ruler: { a: Cell; b: Cell } | null;
    preview: AreaTemplate | null;
    rect: { x0: number; y0: number; x1: number; y1: number; mode: "reveal" | "hide" | "room" } | null;
    paint: { cells: Cell[]; terrain: string } | null;
  }>({ dragToken: null, path: null, ruler: null, preview: null, rect: null, paint: null });
  const interactive = variant !== "tv";
  const mRef = useRef(m);
  mRef.current = m;

  const onAsset = useCallback(() => setAssetTick((t) => t + 1), []);
  const flash = useCallback((text: string, bad = false) => setToast({ text, bad }), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3800);
    return () => clearTimeout(t);
  }, [toast]);

  // External template requests (spell cards).
  useEffect(() => {
    if (!props.templateRequest) return;
    setTpl(props.templateRequest);
    setTool("template");
    flash(`Place ${props.templateRequest.label ?? "the template"}: ${templateHint(props.templateRequest.shape).toLowerCase()}`);
    props.onTemplateConsumed?.();
  }, [props.templateRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  // Base layer.
  const base = useMemo(() => {
    if (typeof document === "undefined") return null; // server render / tests
    const key = baseKey(m);
    if (baseRef.current && baseRef.current.key === key && baseRef.current.complete) return baseRef.current;
    const b = renderBase(m, onAsset);
    baseRef.current = b;
    return b;
  }, [m, assetTick, onAsset]); // eslint-disable-line react-hooks/exhaustive-deps

  const fit = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const W = c.clientWidth,
      H = c.clientHeight;
    const s = Math.max(6, Math.min(W / m.cols, H / m.rows) * 0.98);
    viewRef.current = { s, ox: (W - m.cols * s) / 2, oy: (H - m.rows * s) / 2 };
    dirty.current = true;
  }, [m.cols, m.rows]);

  /** Frame what matters: tokens plus the revealed area (whole map when there is no fog). */
  const frameBox = useCallback(() => {
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    const add = (x: number, y: number, w = 1, h = 1) => {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + w);
      y1 = Math.max(y1, y + h);
    };
    for (const t of m.tokens) add(t.x, t.y, t.size, t.size);
    // The table screen frames the fight itself during combat (tokens + a margin), not the whole
    // revealed field, so tokens stay readable from the couch.
    if (variant === "tv" && m.activeTokenId && m.tokens.length && Number.isFinite(x0)) {
      const pad = 3.5;
      return { x0: Math.max(0, x0 - pad), y0: Math.max(0, y0 - pad), x1: Math.min(m.cols, x1 + pad), y1: Math.min(m.rows, y1 + pad) };
    }
    if (m.fog.enabled) m.fog.revealed.forEach((row, y) => [...row].forEach((v, x) => v === "1" && m.tiles[y]?.[x] !== " " && add(x, y)));
    else add(0, 0, m.cols, m.rows);
    if (!Number.isFinite(x0)) return { x0: 0, y0: 0, x1: m.cols, y1: m.rows };
    const pad = 1.5;
    return { x0: Math.max(0, x0 - pad), y0: Math.max(0, y0 - pad), x1: Math.min(m.cols, x1 + pad), y1: Math.min(m.rows, y1 + pad) };
  }, [m, variant]);
  const frame = useCallback(
    (animate: boolean) => {
      const c = canvasRef.current;
      if (!c || !c.clientWidth) return;
      const W = c.clientWidth,
        H = c.clientHeight;
      const b = frameBox();
      const s = stageCellSize(W, H, b.x1 - b.x0, b.y1 - b.y0, variant);
      const to = { s, ox: W / 2 - ((b.x0 + b.x1) / 2) * s, oy: H / 2 - ((b.y0 + b.y1) / 2) * s };
      if (animate) anim.current = { from: { ...viewRef.current }, to, t0: performance.now(), ms: 700 };
      else viewRef.current = to;
      dirty.current = true;
    },
    [frameBox, variant],
  );

  const centerOn = useCallback(
    (tok: MapToken, zoom?: number) => {
      const c = canvasRef.current;
      if (!c) return;
      const W = c.clientWidth,
        H = c.clientHeight;
      const from = { ...viewRef.current };
      const s = zoom ?? from.s;
      const to = { s, ox: W / 2 - (tok.x + tok.size / 2) * s, oy: H / 2 - (tok.y + tok.size / 2) * s };
      // Keep the map on screen when it is smaller than the view.
      if (m.cols * s <= W) to.ox = (W - m.cols * s) / 2;
      if (m.rows * s <= H) to.oy = (H - m.rows * s) / 2;
      anim.current = { from, to, t0: performance.now(), ms: 600 };
    },
    [m.cols, m.rows],
  );

  // The action bar's real height (it wraps) is the space the map must leave under itself.
  useEffect(() => {
    const root = document.documentElement;
    const read = () => {
      const dock = wrapRef.current?.querySelector(".bm-dock") as HTMLElement | null;
      if (!dock) return;
      const r = dock.getBoundingClientRect();
      if (r.height < 8) return;
      const bottom = parseFloat(getComputedStyle(dock).bottom) || 0;
      root.style.setProperty("--tf-dock-h", `${Math.ceil(r.height + bottom + 8)}px`);
    };
    read();
    const dock = wrapRef.current?.querySelector(".bm-dock");
    const ro = dock && typeof ResizeObserver !== "undefined" ? new ResizeObserver(read) : null;
    if (dock) ro?.observe(dock);
    return () => {
      ro?.disconnect();
      root.style.removeProperty("--tf-dock-h");
    };
  }, [m.id]);
  // Size + fit on first show / map change.
  useEffect(() => {
    const c = canvasRef.current,
      w = wrapRef.current;
    if (!c || !w) return;
    const ro = new ResizeObserver(() => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const w = c.clientWidth;
      const h = c.clientHeight;
      c.width = Math.max(1, Math.round(w * dpr));
      c.height = Math.max(1, Math.round(h * dpr));
      if (w < 8 || h < 8) {
        dirty.current = true;
        return;
      }
      // Reframe when the stage grows. The first observation is often a tiny box, and locking
      // that scale leaves the map as a small canvas in a black field.
      const parts = fitted.current.split("|");
      const same = parts[0] === m.id && parts[1] === `${m.cols}x${m.rows}`;
      const pw = same ? Number(parts[2]) : 0;
      const ph = same ? Number(parts[3]) : 0;
      if (!same || Math.abs(pw - w) > 8 || Math.abs(ph - h) > 8) {
        fitted.current = `${m.id}|${m.cols}x${m.rows}|${w}|${h}`;
        frameRef.current(false);
        // Phones: start on your own token (and nearby foes) at a readable zoom.
        if (variant === "phone" && centerMineRef.current()) anim.current = anim.current ? { ...anim.current, ms: 1 } : null;
      }
      dirty.current = true;
    });
    ro.observe(w);
    return () => ro.disconnect();
  }, [m.id, m.cols, m.rows]);
  // Phones: your token can arrive after the map (a fight places tokens a moment later): centre on it once.
  const centeredFor = useRef<string | null>(null);
  const myTokId = props.meUserId ? m.tokens.find((t) => t.ownerUserId === props.meUserId && t.kind === "pc")?.id ?? null : null;
  const foesNear = (tok: MapToken) => m.tokens.filter((t) => t.kind === "monster" && Math.max(Math.abs(t.x - tok.x), Math.abs(t.y - tok.y)) <= 10);
  const myTok = myTokId ? m.tokens.find((t) => t.id === myTokId) ?? null : null;
  const centerKey = myTok ? `${m.id}|${myTok.id}|${foesNear(myTok).length > 0}` : null;
  const centerMine = (): boolean => {
    const tok = myTokId ? m.tokens.find((t) => t.id === myTokId) : null;
    const c = canvasRef.current;
    if (!tok || !c) return false;
    const foes = foesNear(tok);
    centeredFor.current = `${m.id}|${tok.id}|${foes.length > 0}`;
    // In a fight, frame your token together with the nearest foes (within ~10 squares).
    if (foes.length) {
      const xs = [tok, ...foes].flatMap((t) => [t.x, t.x + t.size]);
      const ys = [tok, ...foes].flatMap((t) => [t.y, t.y + t.size]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const zoom = Math.max(PHONE_MIN_CELL, Math.min(PHONE_CELL, c.clientWidth / (x1 - x0 + 2), c.clientHeight / (y1 - y0 + 2)));
      centerOn({ ...tok, x: (x0 + x1) / 2 - tok.size / 2, y: (y0 + y1) / 2 - tok.size / 2 }, zoom);
    } else centerOn(tok, Math.max(viewRef.current.s, PHONE_CELL));
    return true;
  };
  const centerMineRef = useRef(centerMine);
  centerMineRef.current = centerMine;
  // Phones: "follow my token" (default on). The view re-centres whenever your token moves, at a
  // readable zoom; dragging or pinching the map hands control back to you until you tap ◉ again.
  const [follow, setFollowState] = useState<boolean>(() => {
    if (variant !== "phone") return false;
    try {
      return localStorage.getItem("tf_map_follow") !== "0";
    } catch {
      return true;
    }
  });
  const followRef = useRef(follow);
  followRef.current = follow;
  const setFollow = useCallback((on: boolean) => {
    if (followRef.current === on) return;
    followRef.current = on;
    setFollowState(on);
    try {
      localStorage.setItem("tf_map_follow", on ? "1" : "0");
    } catch {
      /* private mode */
    }
  }, []);
  const myPosKey = myTok ? `${myTok.x},${myTok.y}` : null;
  useEffect(() => {
    if (variant !== "phone" || !follow || !myPosKey || !fitted.current) return;
    if (drag.current?.kind === "token") return; // you're dragging it yourself
    centerMine();
  }, [myPosKey, follow]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (variant !== "phone" || !centerKey || !fitted.current) return;
    if (centeredFor.current === centerKey) return;
    centerMine();
  }, [centerKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const frameRef = useRef(frame);
  frameRef.current = frame;
  // The table screen keeps the whole fight in frame as tokens move and fog lifts.
  const frameKey = variant === "tv" ? JSON.stringify(frameBox()) : "";
  useEffect(() => {
    if (variant === "tv" && fitted.current) frame(true);
  }, [frameKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Initiative: highlight + auto-centre the active token (TV and phones always; full view too).
  const lastActive = useRef<string | null>(null);
  useEffect(() => {
    const id = m.activeTokenId ?? null;
    if (id && id !== lastActive.current) {
      const tok = m.tokens.find((t) => t.id === id);
      const c = canvasRef.current;
      if (tok && c && lastActive.current !== null) {
        // Pan to the active creature only when it is (partly) off screen.
        const v = viewRef.current;
        const sx = v.ox + tok.x * v.s,
          sy = v.oy + tok.y * v.s,
          sz = tok.size * v.s;
        if (sx < 0 || sy < 0 || sx + sz > c.clientWidth || sy + sz > c.clientHeight) centerOn(tok);
      }
    }
    lastActive.current = id;
  }, [m.activeTokenId, m.tokens, m.cols, m.rows, centerOn, variant]);

  useEffect(() => {
    dirty.current = true;
  }, [m, base, selected, tool]);

  // Render loop: redraw when dirty, animating, or pulsing the active token (throttled).
  useEffect(() => {
    let raf = 0;
    let lastPulse = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const c = canvasRef.current;
      if (!c) return;
      const a = anim.current;
      if (a) {
        // rAF timestamps can predate t0 (frame start, or a paused hidden tab): clamp to [0, 1].
        const k = Math.max(0, Math.min(1, (now - a.t0) / a.ms));
        const e = 1 - Math.pow(1 - k, 3);
        viewRef.current = { s: a.from.s + (a.to.s - a.from.s) * e, ox: a.from.ox + (a.to.ox - a.from.ox) * e, oy: a.from.oy + (a.to.oy - a.from.oy) * e };
        if (k >= 1) anim.current = null;
        dirty.current = true;
      }
      // Pulse the active token; flicker fire / drift smoke / ripple fresh stimuli (~20 fps).
      if (cuesRef.current.length) {
        cuesRef.current = cuesRef.current.filter((c) => c.kind === "pointer" || now - c.at < (c.kind === "fx" ? 1700 : 2600));
        dirty.current = true;
      }
      const pulse = (Boolean(mRef.current.activeTokenId) || worldAnimating(mRef.current)) && now - lastPulse > 50;
      if (!dirty.current && !pulse) return;
      if (pulse) lastPulse = now;
      dirty.current = false;
      const g = c.getContext("2d");
      if (!g) return;
      const dpr = c.width / Math.max(1, c.clientWidth);
      const W = c.clientWidth,
        H = c.clientHeight;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.save();
      g.scale(1, 1);
      const o = overlay.current;
      // drawScene resets the transform; draw at CSS px by pre-scaling the view.
      const v = viewRef.current;
      drawScene(g, W * dpr, H * dpr, mRef.current, baseRef.current, { s: v.s * dpr, ox: v.ox * dpr, oy: v.oy * dpr }, {
        isDm,
        meUserId: props.meUserId,
        selectedId: selected,
        hotCombatantId: hotRef.current,
        dragToken: o.dragToken,
        path: o.path,
        ruler: o.ruler,
        preview: o.preview,
        rect: o.rect,
        paint: o.paint,
        now,
        onAsset,
        cues: cuesRef.current,
      });
      g.restore();
      // Current view transform, for automation / tests (grid → screen px).
      c.dataset.view = `${v.s.toFixed(2)},${v.ox.toFixed(1)},${v.oy.toFixed(1)}`;
      const sn = vsnapRef.current;
      if (Math.abs(sn.s - v.s) > 0.01 || Math.abs(sn.ox - v.ox) > 0.5 || Math.abs(sn.oy - v.oy) > 0.5) {
        vsnapRef.current = { s: v.s, ox: v.ox, oy: v.oy };
        setVsnap(vsnapRef.current);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [isDm, selected, props.meUserId, onAsset]);

  // ───────── helpers ─────────
  const toGrid = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { gx: (e.clientX - r.left - v.ox) / v.s, gy: (e.clientY - r.top - v.oy) / v.s };
  };
  const toCell = (e: { clientX: number; clientY: number }): Cell => {
    const { gx, gy } = toGrid(e);
    return { x: Math.floor(gx), y: Math.floor(gy) };
  };
  const inMap = (c: Cell) => c.x >= 0 && c.y >= 0 && c.x < m.cols && c.y < m.rows;
  const tokenAt = (c: Cell) => [...m.tokens].reverse().find((t) => footprint(t).some((p) => p.x === c.x && p.y === c.y)) ?? null;
  const canMove = (t: MapToken) => !props.readOnly && (isDm || (Boolean(props.meUserId) && t.ownerUserId === props.meUserId));
  const remainingFt = (t: MapToken) => (isDm || !props.inCombat || props.planningMode ? Infinity : Math.max(0, (t.speedFt ?? 30) + (t.dashFt ?? 0) - (t.movedFt ?? 0)));

  async function call<T = any>(path: string, init: RequestInit = {}): Promise<T | null> {
    setBusy(true);
    try {
      const out = await api<T>(path, init);
      if ((out as any)?.map !== undefined) props.onMap((out as any).map);
      return out;
    } catch (e: any) {
      flash(e.message ?? "Failed", true);
      return null;
    } finally {
      setBusy(false);
    }
  }

  /** Where a template starts: sphere/cylinder on a grid corner, emanation on a creature, others on half squares. */
  function templateOrigin(e: { clientX: number; clientY: number }): { ox: number; oy: number; tokenId?: string | null } {
    const { gx, gy } = toGrid(e);
    if (tpl.shape === "emanation") {
      const cell = { x: Math.floor(gx), y: Math.floor(gy) };
      const tok = tokenAt(cell);
      return tok ? { ox: tok.x + tok.size / 2, oy: tok.y + tok.size / 2, tokenId: tok.id } : { ox: cell.x + 0.5, oy: cell.y + 0.5, tokenId: null };
    }
    return isRound(tpl.shape) ? { ox: Math.round(gx), oy: Math.round(gy) } : { ox: Math.round(gx * 2) / 2, oy: Math.round(gy * 2) / 2 };
  }

  // ───────── undo / redo (DM editor: paint, fog brush, token placement / removal) ─────────
  type Cmd = { label: string; undo: () => Promise<unknown>; redo: () => Promise<unknown> };
  const history = useRef<{ done: Cmd[]; undone: Cmd[] }>({ done: [], undone: [] });
  const [, setHistTick] = useState(0);
  useEffect(() => {
    history.current = { done: [], undone: [] };
    setHistTick((t) => t + 1);
  }, [m.id]);
  const record = (c: Cmd) => {
    history.current.done.push(c);
    if (history.current.done.length > 50) history.current.done.shift();
    history.current.undone = [];
    setHistTick((t) => t + 1);
  };
  async function undoRedo(which: "undo" | "redo") {
    const h = history.current;
    const c = which === "undo" ? h.done.pop() : h.undone.pop();
    if (!c) return;
    setHistTick((t) => t + 1);
    try {
      await (which === "undo" ? c.undo() : c.redo());
      (which === "undo" ? h.undone : h.done).push(c);
      flash(`${which === "undo" ? "Undid" : "Redid"}: ${c.label}`);
    } catch {
      flash(`Couldn't ${which} ${c.label}`, true);
    }
    setHistTick((t) => t + 1);
  }
  const canEdit = isDm && variant === "full";
  useEffect(() => {
    if (!canEdit) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        void undoRedo("undo");
      } else if ((k === "z" && e.shiftKey) || k === "y") {
        e.preventDefault();
        void undoRedo("redo");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canEdit]); // eslint-disable-line react-hooks/exhaustive-deps

  /** POST/DELETE that must succeed (throws so undo/redo can report failure). */
  async function must(path: string, init: RequestInit) {
    const out = await call<any>(path, init);
    if (!out) throw new Error("failed");
    return out;
  }
  const paintCmd = (cells: Cell[], terrain: string, before: BattleMap): Cmd => {
    const prev = new Map<string, Cell[]>();
    for (const c of cells) {
      const t = before.tiles[c.y]?.[c.x] ?? " ";
      prev.set(t, [...(prev.get(t) ?? []), c]);
    }
    return {
      label: `paint ${TERRAIN_LABEL[terrain as TerrainChar]?.toLowerCase() ?? "terrain"}`,
      undo: async () => {
        for (const [t, cs] of prev) if (t !== terrain) await must(`/api/battlemaps/${before.id}/paint`, { method: "POST", body: JSON.stringify({ cells: cs, terrain: t }) });
      },
      redo: () => must(`/api/battlemaps/${before.id}/paint`, { method: "POST", body: JSON.stringify({ cells, terrain }) }),
    };
  };
  const fogCmd = (r: { x0: number; y0: number; x1: number; y1: number; mode: "reveal" | "hide" }, before: BattleMap): Cmd => {
    const was: Cell[] = [],
      wasNot: Cell[] = [];
    for (let y = Math.min(r.y0, r.y1); y <= Math.max(r.y0, r.y1); y++)
      for (let x = Math.min(r.x0, r.x1); x <= Math.max(r.x0, r.x1); x++) (before.fog.revealed[y]?.[x] === "1" ? was : wasNot).push({ x, y });
    const fog = (action: string, cells: Cell[]) => (cells.length ? must(`/api/battlemaps/${before.id}/fog`, { method: "POST", body: JSON.stringify({ action, cells }) }) : Promise.resolve());
    return {
      label: r.mode === "reveal" ? "reveal area" : "hide area",
      undo: async () => {
        await fog("reveal", was);
        await fog("hide", wasNot);
      },
      redo: () => must(`/api/battlemaps/${before.id}/fog`, { method: "POST", body: JSON.stringify({ action: r.mode, rect: r }) }),
    };
  };
  /** Place a token; undo removes it, redo puts the same creature back. */
  function tokenAddCmd(body: Record<string, unknown>, firstId: string, label: string): Cmd {
    let id = firstId;
    return {
      label,
      undo: () => must(`/api/battlemaps/${m.id}/tokens/${id}`, { method: "DELETE" }),
      redo: async () => {
        const r = await must(`/api/battlemaps/${m.id}/tokens`, { method: "POST", body: JSON.stringify(body) });
        id = r.token?.id ?? id;
      },
    };
  }
  const recordTokenRemoval = (t: MapToken) => {
    const body = { name: t.name, kind: t.kind, x: t.x, y: t.y, size: t.size, monsterSlug: t.monsterSlug, creatureType: t.creatureType, artUrl: t.artUrl, hp: t.hp, maxHp: t.maxHp, hidden: t.hidden, speedFt: t.speedFt, characterId: t.characterId, ownerUserId: t.ownerUserId };
    let id = t.id;
    record({
      label: `remove ${t.name}`,
      undo: async () => {
        const r = await must(`/api/battlemaps/${m.id}/tokens`, { method: "POST", body: JSON.stringify(body) });
        id = r.token?.id ?? id;
      },
      redo: () => must(`/api/battlemaps/${m.id}/tokens/${id}`, { method: "DELETE" }),
    });
  };

  // ───────── pointer handling ─────────
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<any>(null);

  function onPointerDown(e: React.PointerEvent) {
    const playCell = toCell(e);
    if (tool === "ping" && (interactive || props.allowPing) && inMap(playCell)) {
      (e.target as Element).setPointerCapture?.(e.pointerId);
      drag.current = { kind: "ping", cell: playCell, sx: e.clientX, sy: e.clientY, moved: false };
      return;
    }
    if (!interactive) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    anim.current = null;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      drag.current = { kind: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, v0: { ...viewRef.current } };
      overlay.current.dragToken = null;
      overlay.current.path = null;
      return;
    }
    if (aim && !aim.moving && myToken && pointers.current.size === 1) {
      const g = toGrid(e);
      drag.current = { kind: "aim" };
      setAim({ profile: aim.profile, point: { x: g.gx, y: g.gy } });
      return;
    }
    const cell = toCell(e);
    const pan = { kind: "pan", sx: e.clientX, sy: e.clientY, v0: { ...viewRef.current }, moved: false, cell };
    if (tool === "move") {
      const t = tokenAt(cell);
      if (t && canMove(t)) {
        setSelected(t.id);
        props.onSelectToken?.(t);
        if (t.combatantId) window.dispatchEvent(new CustomEvent("tf:hover-combatant", { detail: { id: t.combatantId } }));
        drag.current = { kind: "token", tok: t, start: cell, cur: cell, off: { x: cell.x - t.x, y: cell.y - t.y }, sx: e.clientX, sy: e.clientY };
        return;
      }
      setSelected(t?.id ?? null);
      props.onSelectToken?.(t ?? null);
      if (!t) props.onSelectPin?.(null);
      window.dispatchEvent(new CustomEvent("tf:hover-combatant", { detail: { id: t?.combatantId ?? null } }));
      drag.current = pan;
      return;
    }
    if (!inMap(cell)) {
      drag.current = pan;
      return;
    }
    if (tool === "ruler") drag.current = { kind: "ruler", a: cell };
    else if (tool === "template") {
      const o = templateOrigin(e);
      drag.current = { kind: "template", origin: { x: o.ox, y: o.oy } };
      overlay.current.preview = { id: "preview", ...tpl, ...o, dir: 0 };
    } else if (tool === "reveal" || tool === "hide" || tool === "room") {
      drag.current = { kind: "rect", a: cell };
      overlay.current.rect = { x0: cell.x, y0: cell.y, x1: cell.x, y1: cell.y, mode: tool };
    } else if (tool === "paint") {
      drag.current = { kind: "paint", cells: new Map([[`${cell.x},${cell.y}`, cell]]) };
      overlay.current.paint = { cells: [cell], terrain };
    } else if (tool === "token") {
      drag.current = null;
      // Build view: clicking a piece that is already there edits it instead of stacking a new one on top.
      const hit = tokenAt(cell);
      if (hit && buildTokenClick(Boolean(props.buildMode), true) === "select") {
        setSelected(hit.id);
        props.onSelectToken?.(hit);
        return;
      }
      const preset = props.placePreset;
      if (preset?.name) {
        const body = {
          name: preset.name,
          kind: preset.kind ?? "npc",
          monsterSlug: preset.monsterSlug,
          artUrl: preset.artUrl,
          journalEntryId: preset.journalEntryId,
          encounterId: preset.encounterId,
          hidden: Boolean(preset.hidden),
          x: cell.x,
          y: cell.y,
        };
        void call<{ token?: MapToken }>(`/api/battlemaps/${m.id}/tokens`, { method: "POST", body: JSON.stringify(body) }).then((r) => {
          if (r?.token) record(tokenAddCmd(body, r.token.id, `place ${preset.name}`));
        });
      } else {
        if (!monster?.name) return flash("Pick a creature first", true);
        const body = { name: monster.name, monsterSlug: monster.slug, x: cell.x, y: cell.y, kind: "monster" };
        void call<{ token?: MapToken }>(`/api/battlemaps/${m.id}/tokens`, { method: "POST", body: JSON.stringify(body) }).then((r) => {
          if (r?.token) record(tokenAddCmd(body, r.token.id, `place ${monster.name}`));
        });
      }
    } else if (tool === "fill") {
      drag.current = null;
      const target = terrain === SECRET ? "." : terrain;
      const cells = floodFillCells(m, cell.x, cell.y);
      if (!cells.length) return;
      const before = m;
      void call(`/api/battlemaps/${m.id}/paint`, { method: "POST", body: JSON.stringify({ cells, terrain: target }) }).then((res) => {
        if (res) record(paintCmd(cells, target, before));
      });
    } else if (tool === "door" && isDm && inMap(cell)) {
      drag.current = null;
      const locked = (m.doorLocks ?? []).some((d) => d.x === cell.x && d.y === cell.y);
      void call(`/api/campaigns/${m.campaignId}/doors`, { method: "POST", body: JSON.stringify({ x: cell.x, y: cell.y, action: e.shiftKey ? (locked ? "unlock" : "lock") : "toggle" }) }).then((r: any) => r?.map && props.onMap(r.map));
      return;
    } else if (tool === "ink" && inMap(cell)) {
      if (!isDm && inkLayer === "dm") return;
      if (inkKind === "text") {
        const text = window.prompt("Label") ?? "";
        if (text.trim()) void call(`/api/campaigns/${m.campaignId}/marks`, { method: "POST", body: JSON.stringify({ kind: "text", layer: isDm ? inkLayer : "table", points: [cell], text: text.trim() }) }).then((r: any) => r?.map && props.onMap(r.map));
        return;
      }
      drag.current = { kind: "ink", points: [cell] };
      return;
    } else if (tool === "pin" && isDm && !props.buildMode) {
      drag.current = null;
      const title = window.prompt("Pin title") ?? "";
      if (!title.trim()) return;
      const refId = pinRef === "none" ? "" : (window.prompt("Id of the " + pinRef) ?? "");
      void call(`/api/campaigns/${m.campaignId}/pins`, { method: "POST", body: JSON.stringify({ x: cell.x, y: cell.y, title: title.trim(), audience: pinAudience, refKind: pinRef === "none" ? null : pinRef, refId: refId.trim() || null }) }).then((r: any) => r?.map && props.onMap(r.map));
      return;
    } else if (tool === "pin") {
      drag.current = null;
      void call<{ pin?: MapPin }>(`/api/battlemaps/${m.id}/pins`, { method: "POST", body: JSON.stringify({ x: cell.x, y: cell.y, title: "Note" }) }).then((r) => {
        if (r?.pin) {
          flash("Pinned a DM note");
          props.onSelectPin?.(r.pin);
        }
      });
    } else if (tool === "stamp") {
      drag.current = null;
      if (!props.stampKind) return flash("Pick a room template first", true);
      void call(`/api/battlemaps/${m.id}/stamps`, { method: "POST", body: JSON.stringify({ template: props.stampKind, x: cell.x, y: cell.y }) }).then((r) => {
        if (r) flash(`Dropped a ${props.stampKind}`);
      });
    }
    dirty.current = true;
  }

  function onPointerMove(e: React.PointerEvent) {
    const d0 = drag.current;
    if (d0?.kind === "ping") {
      if (Math.hypot(e.clientX - d0.sx, e.clientY - d0.sy) > 6) {
        d0.moved = true;
        const cell = toCell(e);
        const now = performance.now();
        if (!d0.at || now - d0.at > 80) {
          d0.at = now;
          void api(`/api/campaigns/${m.campaignId}/pointer`, { method: "POST", body: JSON.stringify({ x: cell.x, y: cell.y, on: true }) }).catch(() => {});
        }
      }
      return;
    }
    if (d0?.kind === "ink" && inkKind === "free") {
      const cell = toCell(e);
      const last = d0.points[d0.points.length - 1];
      if (!last || last.x !== cell.x || last.y !== cell.y) d0.points.push(cell);
      return;
    }
    if (!interactive) return;
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const d = drag.current;
    if (aim && !aim.moving && myToken && (d?.kind === "aim" || (!d && e.pointerType === "mouse"))) {
      const g = toGrid(e);
      setAim({ profile: aim.profile, point: { x: g.gx, y: g.gy } });
      return;
    }
    if (!d) {
      // Template hover preview before pressing.
      if (tool === "template" && e.pointerType === "mouse") {
        overlay.current.preview = { id: "preview", ...tpl, ...templateOrigin(e), dir: overlay.current.preview?.dir ?? 0 };
        dirty.current = true;
      }
      return;
    }
    if (d.kind === "pinch" && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      zoomAt(d.v0, d.mid, mid, dist / d.d0);
      if (Math.abs(dist / d.d0 - 1) > 0.04) setFollow(false);
      return;
    }
    if (d.kind === "pan") {
      const dx = e.clientX - d.sx,
        dy = e.clientY - d.sy;
      if (Math.abs(dx) + Math.abs(dy) > 5) {
        if (!d.moved) setFollow(false);
        d.moved = true;
      }
      viewRef.current = { ...d.v0, ox: d.v0.ox + dx, oy: d.v0.oy + dy };
      dirty.current = true;
      return;
    }
    const cell = toCell(e);
    if (d.kind === "token") {
      const tgt = { x: cell.x - d.off.x, y: cell.y - d.off.y };
      if (tgt.x === d.cur.x && tgt.y === d.cur.y) return;
      d.cur = tgt;
      overlay.current.dragToken = { id: d.tok.id, x: tgt.x, y: tgt.y };
      if (tgt.x === d.tok.x && tgt.y === d.tok.y) overlay.current.path = null;
      else {
        const p = findPath(m, d.tok, tgt.x, tgt.y);
        const rem = remainingFt(d.tok);
        overlay.current.path = p.path.length ? { cells: p.path, costFt: p.costFt, ok: p.ok && p.costFt <= rem } : { cells: [{ x: d.tok.x, y: d.tok.y }, tgt], costFt: 0, ok: isDm };
      }
    } else if (d.kind === "ruler") overlay.current.ruler = { a: d.a, b: cell };
    else if (d.kind === "template") {
      if (tpl.shape === "emanation" || isRound(tpl.shape)) return;
      const { gx, gy } = toGrid(e);
      const dir = Math.round((Math.atan2(gy - d.origin.y, gx - d.origin.x) * 180) / Math.PI / 15) * 15;
      overlay.current.preview = { id: "preview", ...tpl, ox: d.origin.x, oy: d.origin.y, dir };
    } else if (d.kind === "rect") overlay.current.rect = { ...overlay.current.rect!, x1: cell.x, y1: cell.y };
    else if (d.kind === "paint" && inMap(cell)) {
      d.cells.set(`${cell.x},${cell.y}`, cell);
      overlay.current.paint = { cells: [...d.cells.values()], terrain };
    }
    dirty.current = true;
  }

  function onPointerUp(e: React.PointerEvent) {
    const up = drag.current;
    if (up?.kind === "ping") {
      drag.current = null;
      pointers.current.delete(e.pointerId);
      const cell = up.cell;
      if (up.moved) void api(`/api/campaigns/${m.campaignId}/pointer`, { method: "POST", body: JSON.stringify({ x: cell.x, y: cell.y, on: false }) }).catch(() => {});
      else if (fxPreset) void api(`/api/campaigns/${m.campaignId}/fx`, { method: "POST", body: JSON.stringify({ preset: fxPreset, x: cell.x, y: cell.y }) }).catch(() => {});
      else void api(`/api/campaigns/${m.campaignId}/ping`, { method: "POST", body: JSON.stringify({ x: cell.x, y: cell.y, focus: e.shiftKey && isDm }) }).catch(() => {});
      return;
    }
    if (up?.kind === "ink") {
      drag.current = null;
      pointers.current.delete(e.pointerId);
      const end = toCell(e);
      const points = inkKind === "free" ? up.points : [up.points[0], end];
      void call(`/api/campaigns/${m.campaignId}/marks`, { method: "POST", body: JSON.stringify({ kind: inkKind, layer: isDm ? inkLayer : "table", points }) }).then((r: any) => r?.map && props.onMap(r.map));
      return;
    }
    if (!interactive) return;
    pointers.current.delete(e.pointerId);
    const d = drag.current;
    if (d?.kind === "pinch") {
      if (pointers.current.size < 2) drag.current = null;
      return;
    }
    drag.current = null;
    if (!d || d.kind === "aim") return;
    const o = overlay.current;
    if (d.kind === "token") {
      const tgt = d.cur;
      const moved = tgt.x !== d.tok.x || tgt.y !== d.tok.y;
      const plannedPath = o.path?.cells?.length ? o.path.cells : [{ x: d.tok.x, y: d.tok.y }, { x: tgt.x, y: tgt.y }];
      if (props.planningMode && moved && props.onPlanPath) {
        const under = m.tokens.find((t) => t.id !== d.tok.id && footprint(t).some((c) => c.x === tgt.x && c.y === tgt.y));
        props.onPlanPath({
          tokenId: d.tok.id,
          combatantId: d.tok.combatantId ?? null,
          name: d.tok.name,
          path: plannedPath,
          targetTokenId: under?.id ?? null,
          targetName: under?.name ?? null,
        });
        flash(`Planned path for ${d.tok.name}`);
        o.path = null;
        o.dragToken = null;
      } else if (moved) {
        o.path = null;
        void call<{ moved?: { costFt: number } }>(`/api/battlemaps/${m.id}/tokens/${d.tok.id}`, { method: "PATCH", body: JSON.stringify({ x: tgt.x, y: tgt.y, override: isDm }) }).then((r) => {
          if (r?.moved) flash(`${d.tok.name} moved ${r.moved.costFt} ft`);
          o.dragToken = null;
          dirty.current = true;
        });
      } else {
        o.path = null;
        o.dragToken = null;
      }
    } else if (d.kind === "template") {
      const t = o.preview;
      if (t) {
        void call<{ affected: { name: string }[] }>(`/api/battlemaps/${m.id}/templates`, {
          method: "POST",
          body: JSON.stringify({ shape: t.shape, sizeFt: t.sizeFt, widthFt: t.widthFt, ox: t.ox, oy: t.oy, dir: t.dir, label: t.label, spellSlug: t.spellSlug, tokenId: t.tokenId ?? undefined }),
        }).then((r) => {
          if (r) flash(r.affected.length ? `In the area: ${r.affected.map((a) => a.name).join(", ")}` : "No creatures in the area");
        });
      }
      o.preview = null;
      setTool("move");
    } else if (d.kind === "rect") {
      const r = o.rect!;
      o.rect = null;
      const before = m;
      if (r.mode === "room") {
        const { floor, walls } = roomCells(r.x0, r.y0, r.x1, r.y1);
        void (async () => {
          if (walls.length) {
            const res = await call(`/api/battlemaps/${m.id}/paint`, { method: "POST", body: JSON.stringify({ cells: walls, terrain: "#" }) });
            if (res) record(paintCmd(walls, "#", before));
          }
          const afterWalls = mRef.current;
          if (floor.length) {
            const res = await call(`/api/battlemaps/${m.id}/paint`, { method: "POST", body: JSON.stringify({ cells: floor, terrain: "." }) });
            if (res) record(paintCmd(floor, ".", afterWalls));
          }
        })();
      } else {
        void call(`/api/battlemaps/${m.id}/fog`, { method: "POST", body: JSON.stringify({ action: r.mode, rect: { x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 } }) }).then((res) => {
          if (res) record(fogCmd({ ...r, mode: r.mode === "hide" ? "hide" : "reveal" }, before));
        });
      }
    } else if (d.kind === "paint") {
      const cells = [...d.cells.values()];
      const before = m;
      const painted = terrain;
      if (painted === SECRET) {
        void (async () => {
          for (const c of cells.slice(0, 6)) await call(`/api/battlemaps/${m.id}/secrets`, { method: "POST", body: JSON.stringify({ action: "add", x: c.x, y: c.y, dc: 15 }) });
          o.paint = null;
          dirty.current = true;
        })();
        return;
      }
      void call(`/api/battlemaps/${m.id}/paint`, { method: "POST", body: JSON.stringify({ cells, terrain }) }).then((res) => {
        if (res) record(paintCmd(cells, painted, before));
        o.paint = null;
        dirty.current = true;
      });
    }
    dirty.current = true;
  }

  function zoomAt(v0: View, anchor: { x: number; y: number }, now: { x: number; y: number }, factor: number) {
    const r = canvasRef.current!.getBoundingClientRect();
    const s = Math.max(6, Math.min(140, v0.s * factor));
    const gx = (anchor.x - r.left - v0.ox) / v0.s,
      gy = (anchor.y - r.top - v0.oy) / v0.s;
    viewRef.current = { s, ox: now.x - r.left - gx * s, oy: now.y - r.top - gy * s };
    dirty.current = true;
  }

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !interactive) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      anim.current = null;
      setFollow(false);
      const p = { x: e.clientX, y: e.clientY };
      zoomAt({ ...viewRef.current }, p, p, Math.exp(-e.deltaY * 0.0015));
    };
    c.addEventListener("wheel", onWheel, { passive: false });
    return () => c.removeEventListener("wheel", onWheel);
  }, [interactive]);

  const sel = selected ? m.tokens.find((t) => t.id === selected) ?? null : null;
  const myToken = props.meUserId ? m.tokens.find((t) => t.ownerUserId === props.meUserId && t.kind === "pc") : null;
  const unrevealed = !isDm && isMapUnrevealedForViewer(m, props.meUserId);
  const myTurn = Boolean(myToken && m.activeTokenId === myToken.id);
  // ───────── tactical-RPG-style aim + action dock (the engine still rolls and adjudicates) ─────────
  const dockOn = Boolean(!props.readOnly && variant !== "tv" && myToken && props.inCombat);
  const actions = useActions(m.campaignId, dockOn, `${props.combat?.updatedAt ?? ""}|${props.combat?.turnIndex ?? ""}|${props.combat?.round ?? ""}|${m.version}|${aimPoke}`);
  useAimBroadcast(m.campaignId, dockOn ? myToken?.id ?? null : null, aim);
  const endTurn = useCallback(async () => {
    try {
      await api(`/api/campaigns/${m.campaignId}/combat/end-turn`, { method: "POST", body: "{}" });
      flash("Turn ended");
    } catch (e: any) {
      flash(e?.message ?? "Couldn't end the turn", true);
    }
  }, [m.campaignId]);
  useEffect(() => {
    if (!myTurn || variant === "tv") return;
    const onKey = (e: KeyboardEvent) => {
      if (!isSpaceHotkey(e) || isEditableHotkeyTarget(e.target)) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "BUTTON" || tag === "A") return;
      e.preventDefault();
      void endTurn();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [myTurn, variant, endTurn]);
  const aimLeftFt = myToken ? Math.max(0, (myToken.speedFt ?? 30) + (myToken.dashFt ?? 0) - (myToken.movedFt ?? 0)) : 0;
  // Picking an action frames you + its full range above the dock, so a 150-ft Fireball fits on a phone.
  const aimKey = aim ? (aim.moving ? `move${aim.jump ? "-j" : ""}` : aim.profile.label) : "";
  useEffect(() => {
    if (!aim || !myToken) return;
    const c = canvasRef.current;
    if (!c || !c.clientWidth) return;
    const ft = aim.moving ? aimLeftFt : Math.max(aim.profile.longFt ?? 0, aim.profile.rangeFt + (aim.profile.selfOrigin ? 0 : (aim.profile.sizeFt ?? 0)), aim.profile.sizeFt ?? 0, 30);
    const r = ft / 5 + 1;
    const x0 = Math.max(0, myToken.x - r), y0 = Math.max(0, myToken.y - r), x1 = Math.min(m.cols, myToken.x + myToken.size + r), y1 = Math.min(m.rows, myToken.y + myToken.size + r);
    const dockH = (wrapRef.current?.querySelector(".bm-dock") as HTMLElement | null)?.offsetHeight ?? 0;
    const W = c.clientWidth, H = Math.max(120, c.clientHeight - dockH - 12);
    const sc = Math.max(6, Math.min(56, W / (x1 - x0), H / (y1 - y0)));
    anim.current = { from: { ...viewRef.current }, to: { s: sc, ox: W / 2 - ((x0 + x1) / 2) * sc, oy: H / 2 - ((y0 + y1) / 2) * sc }, t0: performance.now(), ms: 450 };
    dirty.current = true;
  }, [aimKey]); // eslint-disable-line react-hooks/exhaustive-deps
  async function confirmAim(extra?: { choice?: "push" | "prone" | "str" | "dex"; targets?: string[]; slotLevel?: number }) {
    if (!aim || aim.moving || !myToken) return;
    const chosen = extra?.targets ?? [];
    if (!aim.point && !chosen.length) return;
    const pv = aim.point ? aimPreview(m, myToken, aim.profile, aim.point) : null;
    if (pv && !pv.ok && !chosen.length) return flash(pv.reason ?? "Can't do that there", true);
    setAimBusy(true);
    try {
      const special = aim.profile.special;
      if (props.planningMode) {
        const cid = props.combatId ?? props.combat?.id;
        const tp = pv?.template;
        const names = chosen.map((id) => m.tokens.find((t) => t.id === id)?.name).filter(Boolean);
        await api(`/api/combat/${cid}/sim/intent`, {
          method: "PUT",
          body: JSON.stringify({
            combatantId: myToken.combatantId ?? actions?.characterId,
            name: myToken.name,
            isPc: true,
            kind: special ?? (aim.profile.slug ? "cast" : "attack"),
            label: names.length ? `${aim.profile.label} → ${names.join(", ")}` : pv?.target ? `${aim.profile.label} → ${pv.target.name}` : aim.profile.label,
            spellSlug: special ? undefined : aim.profile.slug ?? undefined,
            targetId: chosen[0] ? (m.tokens.find((t) => t.id === chosen[0])?.combatantId ?? chosen[0]) : pv?.target?.combatantId ?? pv?.target?.id,
            targetName: names[0] ?? pv?.target?.name,
            aoe: tp && pv ? { shape: tp.shape === "emanation" ? "self" : tp.shape, sizeFt: tp.sizeFt, origin: { x: tp.ox, y: tp.oy }, toward: { x: pv.point.x, y: pv.point.y } } : null,
          }),
        });
        flash(`Planned: ${aim.profile.label} — ${names.join(", ") || pv?.summary || ""}`);
      } else {
        const out: any = await api(`/api/campaigns/${m.campaignId}/combat/aim/confirm`, {
          method: "POST",
          body: JSON.stringify({ kind: special === "feature" ? "feature" : special ?? (aim.profile.slug ? "spell" : "weapon"), slug: aim.profile.slug, weapon: aim.profile.label, point: pv?.point ?? aim.point, characterId: actions?.characterId, choice: extra?.choice, targets: chosen, slotLevel: extra?.slotLevel }),
        });
        flash(out?.text ?? (out?.kind === "attack" ? `Roll to hit ${pv?.target?.name ?? ""} — check your dice card` : `${aim.profile.label}: ${(out?.lines ?? out?.affected ?? []).length ? (out.lines ?? []).slice(0, 2).join("; ") : `${(out?.affected ?? []).length} caught`}`));
      }
      setAim(null);
      setAimPoke((n) => n + 1);
    } catch (e: any) {
      flash(e?.message ?? "Couldn't do that", true);
    } finally {
      setAimBusy(false);
    }
  }
  async function dashNow() {
    setAimBusy(true);
    try {
      const out: any = await api(`/api/campaigns/${m.campaignId}/combat/dash`, { method: "POST", body: JSON.stringify({ characterId: actions?.characterId }) });
      flash(`Dash — ${out?.leftFt ?? "more"} ft of movement left`);
      setAim({ moving: true });
      setAimPoke((n) => n + 1);
    } catch (e: any) {
      flash(e?.message ?? "Couldn't Dash", true);
    } finally {
      setAimBusy(false);
    }
  }
  // Read-only (DM "Preview as player"): no Move tool and no ◉ Me — a "View only" chip and a Ruler
  // toggle instead; dragging still pans and wheel / pinch still zooms.
  const tools: { id: Tool; label: string; title: string }[] = props.readOnly || unrevealed
    ? []
    : [
        { id: "move", label: "✥ Move", title: "Select, drag tokens, pan (drag empty space), pinch / wheel to zoom" },
        { id: "ping", label: "◉ Ping", title: "Tap to ping every screen. Drag for a named pointer. DM: shift-click to make everyone look here." },
        { id: "ruler", label: "Ruler", title: "Measure distance (5 ft squares)" },
        { id: "template", label: "◎ Area", title: "Spell / area template" },
        { id: "ink", label: "✎ Draw", title: "Freehand, line, box, circle, or a text label. Separate from terrain paint." },
        ...(isDm && variant === "full"
          ? ([
              { id: "reveal", label: "☀ Reveal", title: "Drag a rectangle to reveal it to players" },
              { id: "hide", label: "☾ Hide", title: "Drag a rectangle to cover it with fog" },
              { id: "paint", label: "🖌 Paint", title: "Paint walls, floors, doors, difficult terrain" },
              { id: "token", label: "＋ Token", title: "Place a creature token" },
              { id: "pin", label: "📌 Pin", title: "Pin a journal entry or handout. DM-only unless you set it to the table." },
              { id: "door", label: "🚪 Door", title: "Click a door to open or close it. Shift-click locks it. Locked doors are DM-only to open." },
              ...(props.buildMode
                ? ([
                    { id: "room", label: "Room", title: "Drag a rectangle to paint a walled room" },
                    { id: "fill", label: "Fill", title: "Flood-fill a region with the selected terrain" },
                    { id: "pin", label: "Note", title: "Place a DM-only note pin" },
                  ] as { id: Tool; label: string; title: string }[])
                : []),
            ] as { id: Tool; label: string; title: string }[])
          : []),
      ];

  return (
    <div className={`bm bm-${variant}${props.buildMode ? " bm-build" : ""}`} style={props.height ? { height: props.height } : undefined}>
      {(interactive || props.allowPing) && (
        <div className="bm-toolbar" role="toolbar" aria-label="Map tools">
          {!props.buildMode && (props.allowPing && !interactive ? tools.filter((t) => t.id === "ping") : tools).map((t) => (
            <button key={t.id} type="button" className={tool === t.id ? "on" : "secondary"} title={t.title} aria-pressed={tool === t.id} onClick={() => setTool(t.id)}>
              {t.label}
            </button>
          ))}
          {tool === "ping" && (
            <select className="tf-select" aria-label="Effect" value={fxPreset} onChange={(e) => setFxPreset(e.target.value as typeof fxPreset)}>
              <option value="">Ping</option>
              <option value="fire">Fire</option>
              <option value="smoke">Smoke</option>
              <option value="burst">Burst</option>
              <option value="lightning">Lightning</option>
              <option value="radiant">Radiant</option>
            </select>
          )}
          {tool === "ink" && (
            <>
              <select className="tf-select" aria-label="Draw shape" value={inkKind} onChange={(e) => setInkKind(e.target.value as typeof inkKind)}>
                <option value="free">Freehand</option>
                <option value="line">Line</option>
                <option value="rect">Rectangle</option>
                <option value="circle">Circle</option>
                <option value="text">Text</option>
              </select>
              {isDm && (
                <select className="tf-select" aria-label="Draw layer" value={inkLayer} onChange={(e) => setInkLayer(e.target.value as typeof inkLayer)}>
                  <option value="table">Shared layer</option>
                  <option value="dm">DM-only layer</option>
                </select>
              )}
              <button type="button" className="secondary" onClick={() => void call(`/api/campaigns/${m.campaignId}/marks`, { method: "POST", body: JSON.stringify({ clear: true, layer: isDm ? inkLayer : "table" }) }).then((r: any) => r?.map && props.onMap(r.map))}>
                Clear
              </button>
            </>
          )}
          {tool === "pin" && isDm && !props.buildMode && (
            <>
              <select className="tf-select" aria-label="Who sees the pin" value={pinAudience} onChange={(e) => setPinAudience(e.target.value as typeof pinAudience)}>
                <option value="dm">DM only</option>
                <option value="table">Players</option>
              </select>
              <select className="tf-select" aria-label="Pin link" value={pinRef} onChange={(e) => setPinRef(e.target.value as typeof pinRef)}>
                <option value="none">No link</option>
                <option value="journal">Journal</option>
                <option value="handout">Handout</option>
              </select>
            </>
          )}
          {props.readOnly && (
            <>
              <span className="bm-viewonly" title="Preview: exactly what this player receives. Nothing here can be changed.">
                👁 View only
              </span>
              <button type="button" className={tool === "ruler" ? "on" : "secondary"} title="Measure distance (5 ft squares)" aria-pressed={tool === "ruler"} onClick={() => setTool(tool === "ruler" ? "move" : "ruler")}>
                <Icon name="ruler" /> Ruler
              </button>
            </>
          )}
          <button
            type="button"
            className="secondary"
            title="Fit the whole map"
            onClick={() => {
              setFollow(false);
              fit();
            }}
          >
            ⤢
          </button>
          {myToken &&
            !props.readOnly &&
            !props.buildMode &&
            (variant === "phone" ? (
              <button
                type="button"
                className={follow ? "on bm-follow" : "secondary bm-follow"}
                title={follow ? "Following your token — drag or pinch the map to look around" : "Follow my token"}
                aria-pressed={follow}
                onClick={() => {
                  setFollow(true);
                  centerMine();
                }}
              >
                ◉ {follow ? "Following" : "Me"}
              </button>
            ) : (
              <button type="button" className="secondary" title="Centre on my token" onClick={() => centerOn(myToken)}>
                ◉ Me
              </button>
            ))}
          {canEdit && (
            <>
              <button type="button" className="secondary" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!history.current.done.length} onClick={() => void undoRedo("undo")}>
                ↶
              </button>
              <button type="button" className="secondary" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!history.current.undone.length} onClick={() => void undoRedo("redo")}>
                ↷
              </button>
            </>
          )}
          {busy && <span className="bm-busy" aria-live="polite">…</span>}
        </div>
      )}
      {interactive && tool === "template" && (
        <div className="bm-subbar">
          <select value={tpl.shape} onChange={(e) => setTpl({ ...tpl, shape: e.target.value as TemplateShape, spellSlug: null, label: undefined })} aria-label="Template shape">
            {TEMPLATE_SHAPES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <label>
            <input type="number" min={5} max={120} step={5} value={tpl.sizeFt} onChange={(e) => setTpl({ ...tpl, sizeFt: Math.max(5, Number(e.target.value) || 5), spellSlug: null })} aria-label="Size in feet" /> ft
          </label>
          {tpl.label && <span className="bm-tag">{tpl.label}</span>}
          <span className="muted">{templateHint(tpl.shape)}</span>
          {m.templates.length > 0 && (
            <button type="button" className="secondary" onClick={() => void call(isDm ? `/api/battlemaps/${m.id}/templates` : `/api/battlemaps/${m.id}/templates/${m.templates[m.templates.length - 1].id}`, { method: "DELETE" })}>
              {isDm ? "Clear areas" : "Remove last"}
            </button>
          )}
        </div>
      )}
      {interactive && tool === "paint" && (
        <div className="bm-subbar" role="radiogroup" aria-label="Terrain">
          {PAINT.map((t) => (
            <button key={t} type="button" role="radio" aria-checked={terrain === t} className={terrain === t ? "on" : "secondary"} onClick={() => setTerrain(t)}>
              {TERRAIN_LABEL[t]}
            </button>
          ))}
          <button type="button" role="radio" aria-checked={terrain === SECRET} className={terrain === SECRET ? "on" : "secondary"} title="Secret door (DC 15): a wall to players until a search finds it" onClick={() => setTerrain(SECRET)}>
            Secret door
          </button>
        </div>
      )}
      {interactive && tool === "token" && <TokenPicker catalogId={props.catalogId} value={monster} onChange={setMonster} />}
      <div className="bm-stage" ref={wrapRef} data-weather={props.map.weather || "clear"}>
        {unrevealed && (
          <div className="bm-empty" role="status" data-testid="map-unrevealed">
            <p>{MAP_UNREVEALED_MESSAGE}</p>
          </div>
        )}
        <canvas
          ref={canvasRef}
          className="bm-canvas"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={(e) => {
            if (!drag.current && overlay.current.preview && e.pointerType === "mouse") {
              overlay.current.preview = null;
              dirty.current = true;
            }
          }}
          aria-label={`Battle map: ${m.name}. ${m.tokens.length} tokens.`}
          role="img"
        />
                {isDm && (m.pins ?? []).map((pin) => (
          <button
            key={pin.id}
            type="button"
            className="bm-pin"
            data-testid="bm-pin"
            title={pin.text || pin.title}
            style={{ left: vsnap.ox + (pin.x + 0.5) * vsnap.s, top: vsnap.oy + (pin.y + 0.5) * vsnap.s }}
            onClick={(ev) => {
              ev.stopPropagation();
              props.onSelectPin?.(pin);
            }}
          >
            <span className="bm-pin-dot" />
            <span className="bm-pin-label">{pin.title}</span>
          </button>
        ))}
        {props.intents && props.intents.length > 0 && props.inCombat !== false && (
          <IntentOverlay intents={props.intents} cellSize={vsnap.s} originX={vsnap.ox} originY={vsnap.oy} tokens={m.tokens as any} />
        )}
        {props.map.weather && props.map.weather !== "clear" && (
          <div className="bm-weather" data-testid="bm-weather" data-weather={props.map.weather} aria-hidden="true" style={weatherBox(vsnap, m.cols, m.rows)} />
        )}
        <FxLayer tokens={m.tokens as any} view={vsnap} variant={variant} />
        <RemoteAims map={m} view={vsnap} skipTokenId={dockOn ? myToken?.id ?? null : null} />
        {dockOn && aim && myToken && <AimOverlay map={m} actor={myToken} aim={aim} view={vsnap} leftFt={aimLeftFt} jumpFt={(myToken.movedFt ?? 0) >= (actions?.resources?.jump?.runUpFt ?? 10) ? actions?.resources?.jump?.runLongFt : actions?.resources?.jump?.standLongFt} />}
        {dockOn && myToken && (myTurn || props.planningMode || isDm) && (
          <ActionDock map={m} token={myToken} actions={actions} aim={aim} setAim={setAim} planning={Boolean(props.planningMode)} onConfirm={(extra) => void confirmAim(extra)} onDash={() => void dashNow()} busy={aimBusy} compact={variant === "phone"} />
        )}

        {variant !== "tv" && (!isDm || variant === "phone") && myToken && props.inCombat && (
          <div className={`bm-turn${myTurn ? " mine" : ""}${dockOn && (myTurn || props.planningMode) ? " with-dock" : ""}`}>
            {myTurn ? `Your turn — ${Math.max(0, (myToken.speedFt ?? 30) + (myToken.dashFt ?? 0) - (myToken.movedFt ?? 0))} ft of movement left` : "Waiting for your turn"}
            {myTurn && (
              <button type="button" className="bm-endturn" data-coach="end-turn" data-testid="end-turn" title="End turn (Space)" onClick={() => void endTurn()}>
                <HotbarIcon id="end-turn" label="End turn" />
                <span>End turn</span>
                <kbd className="tf-hotbar-key">Space</kbd>
              </button>
            )}
          </div>
        )}
        {toast && (
          <div className={`bm-toast${toast.bad ? " bad" : ""}`} role="status" onClick={() => setToast(null)}>
            {toast.text}
          </div>
        )}
        {sel && interactive && <TokenCard tok={sel} map={m} isDm={isDm} mine={Boolean(props.meUserId && sel.ownerUserId === props.meUserId)} ac={sel.id === myToken?.id ? actions?.resources?.ac ?? null : (sel as any).ac ?? null} combat={props.combat} mapId={m.id} call={call} onClose={() => setSelected(null)} onRemoved={canEdit ? recordTokenRemoval : undefined} />}
      </div>
    </div>
  );
}

const SENSE_LABEL: Record<string, string> = { darkvision: "Darkvision", blindsight: "Blindsight", truesight: "Truesight", tremorsense: "Tremorsense" };

function TokenCard(props: { tok: MapToken; map: BattleMap; isDm: boolean; mine: boolean; ac?: number | null; combat?: any | null; mapId: string; call: (p: string, i?: RequestInit) => Promise<any>; onClose: () => void; onRemoved?: (t: MapToken) => void }) {
  const t = props.tok;
  const level = useMemo(() => {
    try {
      return lightGrid(props.map)[t.y * props.map.cols + t.x] as 0 | 1 | 2;
    } catch {
      return 2 as const;
    }
  }, [props.map, t.x, t.y]);
  const inDark = useMemo(() => {
    try {
      return Boolean(darknessMask(props.map)?.[t.y * props.map.cols + t.x]);
    } catch {
      return false;
    }
  }, [props.map, t.x, t.y]);
  const hint = lightHint(level, inDark);
  const senses = Object.entries(t.senses ?? {}).filter(([, v]) => (v as number) > 0);
  const canLight = props.isDm || props.mine;
  const [amt, setAmt] = useState("");
  const status = t.status ?? hpStatus(t.hp, t.maxHp);
  const combatant = props.combat && props.combat.status === "active" && t.combatantId ? props.combat.combatants?.find((c: any) => c.id === t.combatantId) : null;
  async function hp(sign: 1 | -1) {
    const n = Math.abs(parseInt(amt, 10));
    if (!n) return;
    const cur = combatant?.hp ?? t.hp ?? 0;
    const max = combatant?.maxHp ?? t.maxHp ?? cur;
    const next = Math.max(0, Math.min(max || 9999, cur + sign * n));
    setAmt("");
    // Through the combat tracker when the token is in the fight: that's what fires the killing-blow card.
    if (combatant) await props.call(`/api/combat/${props.combat.id}/hp`, { method: "POST", body: JSON.stringify({ combatantId: combatant.id, hp: next }) });
    else await props.call(`/api/battlemaps/${props.mapId}/tokens/${t.id}`, { method: "PATCH", body: JSON.stringify({ hp: next }) });
  }
  return (
    <div className="bm-card" role="dialog" aria-label={t.name}>
      <button type="button" className="bm-card-x" aria-label="Close" onClick={props.onClose}>
        ×
      </button>
      <div className="bm-card-head">
        {t.artUrl ? <img src={t.artUrl} alt="" /> : <span className="bm-card-init">{t.name.charAt(0)}</span>}
        <div>
          <b>{t.name}</b>
          <div className={`bm-status ${status}`}>
            {status === "down" ? (t.kind === "pc" ? "Down" : "Defeated") : status === "bloodied" ? "Bloodied" : "Healthy"}
            {(props.isDm || t.kind === "pc") && t.hp != null && t.maxHp ? ` · ${t.hp}/${t.maxHp} HP` : ""}
          </div>
          <div className="muted bm-card-sub">
            {props.ac != null && <b className="bm-card-ac" data-testid="token-ac">AC {props.ac} · </b>}
            {t.speedFt ?? 30} ft speed{t.movedFt ? ` · ${t.movedFt} ft used this turn` : ""}{t.size > 1 ? ` · ${t.size}×${t.size} squares` : ""}
            {(t.conditions ?? []).length ? ` · ${t.conditions!.join(", ")}` : ""}
          </div>
          {senses.length > 0 && <div className="muted bm-card-sub">{senses.map(([k, v]) => `${SENSE_LABEL[k] ?? k} ${v} ft`).join(" · ")}</div>}
          {hint && <div className="bm-card-light">{hint}</div>}
          {Boolean(t.elevationFt) && (
            <div className="bm-card-sub bm-card-elev">
              ▲ {t.elevationFt} ft up{t.surface ? ` · on the ${t.surface}` : ""} — a fall deals {fallDice(t.elevationFt ?? 0) ?? "no damage"}
            </div>
          )}
          {props.isDm && <MindLine map={props.map} tokenId={t.id} />}
        </div>
      </div>
      {canLight && t.kind !== "object" && (
        <div className="bm-card-actions">
          <label className="muted">
            Light{" "}
            <select
              value={t.light?.key ?? (t.light ? "custom" : "none")}
              onChange={(e) => void props.call(`/api/battlemaps/${props.mapId}/tokens/${t.id}`, { method: "PATCH", body: JSON.stringify({ light: e.target.value === "none" ? null : e.target.value }) })}
              aria-label="Light source"
            >
              <option value="none">None</option>
              {Object.values(LIGHT_PRESETS).map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label} ({p.bright}/{p.dim} ft)
                </option>
              ))}
              {t.light && !t.light.key && <option value="custom">{t.light.label ?? "Custom"}</option>}
            </select>
          </label>
        </div>
      )}
      {props.isDm && (
        <div className="bm-card-actions">
          <input type="number" min={1} inputMode="numeric" placeholder="HP" value={amt} onChange={(e) => setAmt(e.target.value)} aria-label="Amount" />
          <button type="button" onClick={() => void hp(-1)}>
            Damage
          </button>
          <button type="button" className="secondary" onClick={() => void hp(1)}>
            Heal
          </button>
          <button type="button" className="secondary" onClick={() => void props.call(`/api/battlemaps/${props.mapId}/tokens/${t.id}`, { method: "PATCH", body: JSON.stringify({ hidden: !t.hidden }) })}>
            {t.hidden ? "Reveal" : "Hide"}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              props.onClose();
              void props.call(`/api/battlemaps/${props.mapId}/tokens/${t.id}`, { method: "DELETE" }).then((r) => r && props.onRemoved?.(t));
            }}
          >
            Remove
          </button>
        </div>
      )}
    </div>
  );
}

const monsterCache = new Map<string, { name: string; slug: string; cr?: string }[]>();
function TokenPicker(props: { catalogId?: string; value: { name: string; slug?: string } | null; onChange: (v: { name: string; slug?: string } | null) => void }) {
  const [list, setList] = useState<{ name: string; slug: string; cr?: string }[]>(() => monsterCache.get(props.catalogId ?? "") ?? []);
  const [q, setQ] = useState(props.value?.name ?? "");
  useEffect(() => {
    if (!props.catalogId || monsterCache.has(props.catalogId)) return;
    api<{ entities: any[] }>(`/api/catalogs/${props.catalogId}/entities?entityType=monster`)
      .then((r) => {
        const l = (r.entities ?? []).map((e) => ({ name: e.name, slug: e.slug, cr: e.data?.challengeRating ?? e.data?.cr })).sort((a, b) => a.name.localeCompare(b.name));
        monsterCache.set(props.catalogId!, l);
        setList(l);
      })
      .catch(() => {});
  }, [props.catalogId]);
  return (
    <div className="bm-subbar">
      <input
        list="bm-monsters"
        placeholder="Creature (SRD monster or any name)"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          const hit = list.find((x) => x.name.toLowerCase() === e.target.value.toLowerCase());
          props.onChange(e.target.value ? { name: hit?.name ?? e.target.value, slug: hit?.slug } : null);
        }}
        aria-label="Creature"
      />
      <datalist id="bm-monsters">
        {list.slice(0, 400).map((x) => (
          <option key={x.slug} value={x.name}>
            {x.cr != null ? `CR ${x.cr}` : ""}
          </option>
        ))}
      </datalist>
      <span className="muted">then tap a square</span>
    </div>
  );
}

/** DM map controls: new map (generate / blank / image), fog, calibration, visibility. */
export function MapEditor(props: { campaignId: string; map: BattleMap | null; sceneUrl?: string | null; onMap: (m: BattleMap | null) => void }) {
  const m = props.map;
  const [biome, setBiome] = useState<MapBiome>(m?.biome ?? "dungeon");
  const [scene, setScene] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const cal = useRef<number | null>(null);

  async function run<T>(fn: () => Promise<T>) {
    setBusy(true);
    setErr("");
    try {
      return await fn();
    } catch (e: any) {
      setErr(e.message ?? "Failed");
      return null;
    } finally {
      setBusy(false);
    }
  }
  const create = (body: any) => run(async () => props.onMap((await api<{ map: BattleMap }>(`/api/campaigns/${props.campaignId}/battlemaps`, { method: "POST", body: JSON.stringify(body) })).map));
  const patch = (body: any) => m && run(async () => props.onMap((await api<{ map: BattleMap }>(`/api/battlemaps/${m.id}`, { method: "PATCH", body: JSON.stringify(body) })).map));
  const fog = (action: string) => m && run(async () => props.onMap((await api<{ map: BattleMap }>(`/api/battlemaps/${m.id}/fog`, { method: "POST", body: JSON.stringify({ action }) })).map));

  async function imageSize(url: string): Promise<{ w: number; h: number }> {
    return new Promise((res) => {
      const im = new Image();
      im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight });
      im.onerror = () => res({ w: 1600, h: 1000 });
      im.src = url;
    });
  }
  async function useImage(url: string, name: string, previewUrl?: string) {
    // Uploaded battlemaps are private; measure through the DM's signed preview URL.
    const { w, h } = await imageSize(previewUrl ?? url);
    // Default calibration: ~24 squares across; fine-tune with the sliders.
    const cellPx = Math.max(16, Math.round(w / 24));
    await create({ mode: "image", url, name, cellPx, offsetX: 0, offsetY: 0, imageWidth: w, imageHeight: h });
  }
  async function onFile(f: File | undefined) {
    if (!f) return;
    await run(async () => {
      const res = await fetch(apiUrl(`/api/campaigns/${props.campaignId}/battlemaps/upload`), { method: "POST", headers: { "content-type": f.type, authorization: `Bearer ${getToken() ?? ""}` }, body: f });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Upload failed");
      await useImage(j.url, f.name.replace(/\.[a-z0-9]+$/i, ""), j.previewUrl);
    });
  }
  const calibrate = (k: "cellPx" | "offsetX" | "offsetY" | "opacity", v: number) => {
    if (!m?.image) return;
    props.onMap({ ...m, image: { ...m.image, [k]: v } });
    if (cal.current) clearTimeout(cal.current);
    cal.current = window.setTimeout(() => void patch({ image: { [k]: v } }), 250);
  };

  return (
    <div className="bm-editor">
      <div className="bm-row">
        <select value={biome} onChange={(e) => setBiome(e.target.value as MapBiome)} aria-label="Map type">
          {MAP_BIOMES.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
        <input
          className="bm-scene"
          value={scene}
          onChange={(e) => setScene(e.target.value)}
          placeholder="Describe it (optional): candle-lit crypt, bones…"
          aria-label="Scene description"
          maxLength={300}
        />
        <button type="button" disabled={busy} onClick={() => void create({ mode: "generate", biome, ...(scene.trim() ? { scene: scene.trim() } : {}) })}>
          Generate map
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => void create({ mode: "blank", biome, cols: 24, rows: 16 })}>
          Blank (draw)
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>
          Upload battlemap…
        </button>
        {props.sceneUrl && (
          <button type="button" className="secondary" disabled={busy} onClick={() => void useImage(props.sceneUrl!, "Scene")}>
            Use scene art
          </button>
        )}
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
      </div>
      {m && (
        <>
          <div className="bm-row">
            <label>
              <input type="checkbox" checked={m.fog.enabled} onChange={(e) => void patch({ fog: { enabled: e.target.checked } })} /> Fog of war
            </label>
            <select value={m.fog.mode} onChange={(e) => void patch({ fog: { mode: e.target.value } })} aria-label="Fog mode" disabled={!m.fog.enabled}>
              <option value="dm">DM reveals</option>
              <option value="los">Line of sight + light</option>
            </select>
            {m.fog.mode === "los" && (
              <label title="Each player sees what any party member sees (off: only through their own character's eyes)">
                <input type="checkbox" checked={Boolean(m.fog.shared)} onChange={(e) => void patch({ fog: { shared: e.target.checked } })} /> Shared party vision
              </label>
            )}
            <label title="Ambient light: decides what characters without darkvision or a light source can see">
              Light{" "}
              <select value={m.lighting ?? ""} onChange={(e) => void patch({ lighting: e.target.value || null })} aria-label="Ambient light">
                <option value="">Scene default ({LIGHTING_LABEL[mapLighting({ ...m, lighting: null })]})</option>
                {MAP_LIGHTINGS.map((l) => (
                  <option key={l} value={l}>
                    {LIGHTING_LABEL[l]}
                  </option>
                ))}
              </select>
            </label>
            {m.lightFt > 0 && (
              <label title="Older maps: light every PC carries when they have none of their own">
                Party light <input type="number" min={0} max={120} step={5} value={m.lightFt} onChange={(e) => void patch({ lightFt: Number(e.target.value) })} style={{ width: "4.5em" }} /> ft
              </label>
            )}
            <button type="button" className="secondary" onClick={() => void fog("reveal-all")}>
              Reveal all
            </button>
            <button type="button" className="secondary" onClick={() => void fog("hide-all")}>
              Hide all
            </button>
            <button type="button" className="secondary" onClick={() => void run(async () => (await api(`/api/battlemaps/${m.id}/deactivate`, { method: "POST" }), props.onMap(null)))}>
              Put map away
            </button>
          </div>
          {m.image && (
            <div className="bm-row bm-cal">
              <span className="muted">Grid calibration</span>
              <label>
                Square <input type="range" min={16} max={300} value={m.image.cellPx} onChange={(e) => calibrate("cellPx", Number(e.target.value))} /> {m.image.cellPx}px
              </label>
              <label>
                X <input type="range" min={-300} max={300} value={m.image.offsetX} onChange={(e) => calibrate("offsetX", Number(e.target.value))} />
              </label>
              <label>
                Y <input type="range" min={-300} max={300} value={m.image.offsetY} onChange={(e) => calibrate("offsetY", Number(e.target.value))} />
              </label>
              <label>
                <input type="checkbox" checked={Boolean(m.showTerrain)} onChange={(e) => void patch({ showTerrain: e.target.checked })} /> Show painted walls
              </label>
              <label>
                Size <input type="number" min={4} max={120} value={m.cols} onChange={(e) => void patch({ cols: Number(e.target.value) })} style={{ width: "4em" }} />×
                <input type="number" min={4} max={120} value={m.rows} onChange={(e) => void patch({ rows: Number(e.target.value) })} style={{ width: "4em" }} />
              </label>
            </div>
          )}
          <p className="muted bm-hint">
            {m.name} · {m.cols}×{m.rows} squares ({m.cols * CELL_FT}×{m.rows * CELL_FT} ft). Drag tokens to move (DM moves ignore speed). Paint walls / doors /
            difficult terrain with 🖌. Players see only revealed areas; monster HP shows as healthy / bloodied / defeated.
          </p>
        </>
      )}
      {err && <p className="error">{err}</p>}
    </div>
  );
}

const ALERT_TEXT: Record<string, string> = ALERT_LABEL;
/** DM only: the enemy's goal, alertness, morale and the tricks it has seen through. */
function MindLine(props: { map: BattleMap; tokenId: string }) {
  const mind = (props.map as any).world?.minds?.[props.tokenId];
  if (!mind) return null;
  const seen = (mind.memory ?? []).filter((x: any) => x.seenThrough).length;
  return (
    <div className="bm-card-sub bm-card-mind" title="Only you see this">
      <b>{ALERT_TEXT[mind.alert] ?? mind.alert}</b> · goal: {String(mind.goal).replace("_", " ")} · morale {mind.fearless ? "fearless" : `${Math.round(mind.morale)}${mind.broken ? " (broken)" : ""}`}
      {seen ? ` · wise to ${seen} trick${seen === 1 ? "" : "s"}` : ""}
    </div>
  );
}
