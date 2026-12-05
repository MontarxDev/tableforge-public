import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BUILD_LIGHTING,
  BUILD_THEMES,
  MAP_WEATHER,
  WEATHER_LABEL,
  MAP_TEXTURES,
  ROOM_TEMPLATE_INFO,
  formatCp,
  SCENE_MOODS,
  thumbColors,
  type BattleMap,
  type MapBackground,
  type MapBiome,
  type MapLighting,
  type MapPin,
  type MapRoomTemplate,
  type MapToken,
  type TerrainChar,
} from "@tableforge/shared";
import { api, apiUrl, getToken } from "../../api";
import { useJournalLoader } from "../journal/useJournal";
import { useEconomy } from "../economy/useEconomy";
import { BattleMapView } from "../battlemap/BattleMap";
import { DmTriggerEditor } from "./DmTriggerEditor";
import { DmBuildHandouts } from "./DmBuildHandouts";
import { DmEncounterTables } from "./DmEncounterTables";
import { DmBuildTimers } from "./DmBuildTimers";
import { BUILD_PANELS, panelCount, paletteNpcs, panelsFor, placeStartTool, resolvePanel, type BuildPanel } from "./buildPanels";

export type BuildMode = "map" | "place" | "library";
export type BuildTool = "room" | "paint" | "fill" | "pin" | "token" | "move" | "stamp";

const BUILD_MODE_KEY = "tf-dm-build-mode";

function readMode(): BuildMode {
  try {
    const v = sessionStorage.getItem(BUILD_MODE_KEY);
    if (v === "map" || v === "place" || v === "library") return v;
  } catch {
    /* ignore */
  }
  return "map";
}

type MapSummary = {
  id: string;
  name: string;
  biome: string;
  cols: number;
  rows: number;
  image: boolean;
  active: boolean;
  updatedAt?: string;
  tokens: number;
  tiles?: string[];
  lighting?: MapLighting | null;
  background?: MapBackground | null;
};

function MapThumb(props: { map: Pick<MapSummary, "tiles" | "cols" | "rows" | "biome" | "background"> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { tiles, cols, rows, biome, background } = props.map;
  useEffect(() => {
    const c = ref.current;
    if (!c || !tiles?.length || !cols || !rows) return;
    c.width = cols;
    c.height = rows;
    const g = c.getContext("2d");
    if (!g) return;
    const colors = thumbColors({ tiles, cols, rows, biome: biome as MapBiome, background });
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        g.fillStyle = colors[y]?.[x] ?? "#100c09";
        g.fillRect(x, y, 1, 1);
      }
    }
  }, [tiles, cols, rows, biome, background]);
  if (!tiles?.length) return <span className="dm-build-thumb dm-build-thumb-empty" aria-hidden />;
  return <canvas ref={ref} className="dm-build-thumb" width={cols} height={rows} aria-hidden />;
}

type PlacePreset = { name: string; kind?: MapToken["kind"]; monsterSlug?: string; artUrl?: string | null; journalEntryId?: string | null; encounterId?: string | null; hidden?: boolean; role?: string };

const PAINT_TOOLS: { id: BuildTool; terrain?: TerrainChar; label: string; hint: string }[] = [
  { id: "room", label: "Room", hint: "Drag a rectangle to paint a walled room" },
  { id: "paint", terrain: ".", label: "Floor", hint: "Paint floor" },
  { id: "paint", terrain: "#", label: "Wall", hint: "Paint walls" },
  { id: "paint", terrain: "+", label: "Door", hint: "Paint a door" },
  { id: "paint", terrain: "^", label: "Stairs", hint: "Paint stairs" },
  { id: "paint", terrain: "~", label: "Water / Pit", hint: "Paint water or a pit" },
  { id: "paint", terrain: " ", label: "Erase", hint: "Erase to empty space" },
  { id: "fill", terrain: ".", label: "Fill", hint: "Fill a region with floor" },
];

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter((w) => /^[A-Za-z]/.test(w))
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  );
}

export function DmBuildView(props: {
  campaignId: string;
  activeMap: BattleMap | null;
  onActiveMap: (m: BattleMap | null) => void;
  sceneUrl?: string | null;
  meUserId: string | null;
}) {
  const [mode, setModeState] = useState<BuildMode>(readMode);
  const setMode = (m: BuildMode) => {
    setModeState(m);
    // Place starts on "select": clicking a piece edits it; picking a palette piece switches to placing.
    if (m === "place") setTool((t) => placeStartTool(t));
    try {
      sessionStorage.setItem(BUILD_MODE_KEY, m);
    } catch {
      /* ignore */
    }
  };
  const [maps, setMaps] = useState<MapSummary[]>([]);
  const [editing, setEditing] = useState<BattleMap | null>(props.activeMap);
  const [panelWant, setPanelWant] = useState<BuildPanel | null>("look");
  const [tool, setTool] = useState<BuildTool>(() => (readMode() === "place" ? "move" : "room"));
  const [stampKind, setStampKind] = useState<MapRoomTemplate | null>(null);
  const [terrain, setTerrain] = useState<TerrainChar>(".");
  const [preset, setPreset] = useState<PlacePreset | null>(null);
  const [selected, setSelected] = useState<MapToken | null>(null);
  const [selectedPin, setSelectedPin] = useState<MapPin | null>(null);
  const [name, setName] = useState(props.activeMap?.name ?? "");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [theme, setTheme] = useState<(typeof BUILD_THEMES)[number]["id"]>("dungeon");
  const [stageName, setStageName] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadMode = useRef<"create" | "background">("create");
  const journal = useJournalLoader(props.campaignId);
  const { loot } = useEconomy(props.campaignId, null, { all: true });

  // Hidden journal NPCs are placeable too (flagged, and placed hidden from players).
  const people = useMemo(() => paletteNpcs(journal.entries), [journal.entries]);
  const items = useMemo(() => journal.entries.filter((e) => e.kind === "item" && !e.hidden), [journal.entries]);
  const creatures = useMemo(() => journal.entries.filter((e) => e.kind === "creature" && !e.hidden), [journal.entries]);

  const apply = (m: BattleMap | null) => {
    setEditing(m);
    if (m) setName(m.name);
    if (m && props.activeMap?.id === m.id) props.onActiveMap(m);
    if (!m && props.activeMap) {
      /* editing a copy or after put-away of a non-active map */
    }
  };

  const refreshList = useCallback(async () => {
    try {
      const r = await api<{ maps: MapSummary[] }>(`/api/campaigns/${props.campaignId}/battlemaps`);
      setMaps(r.maps ?? []);
    } catch {
      /* ignore */
    }
  }, [props.campaignId]);

  useEffect(() => {
    void refreshList();
  }, [refreshList, editing?.id, editing?.version]);

  useEffect(() => {
    if (props.activeMap && !editing) {
      setEditing(props.activeMap);
      setName(props.activeMap.name);
    }
  }, [props.activeMap, editing]);

  // The table map changed elsewhere (a rule fired in Battle, a player moved): show the newer copy here too.
  useEffect(() => {
    const a = props.activeMap;
    if (a && editing && a.id === editing.id && (a.version ?? 0) > (editing.version ?? 0)) setEditing(a);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.activeMap?.id, props.activeMap?.version]);

  async function run<T>(fn: () => Promise<T>): Promise<T | null> {
    setBusy(true);
    setErr("");
    try {
      return await fn();
    } catch (e: any) {
      setErr(e?.message ?? "Failed");
      return null;
    } finally {
      setBusy(false);
    }
  }

  // Building a new map is prep: it only goes straight onto the table when nothing is there yet.
  // Otherwise the DM puts it in play with Library → Send to table.
  const create = (body: any) =>
    run(async () => {
      const activate = !props.activeMap;
      const r = await api<{ map: BattleMap }>(`/api/campaigns/${props.campaignId}/battlemaps`, { method: "POST", body: JSON.stringify({ ...body, activate }) });
      apply(r.map);
      if (activate) props.onActiveMap(r.map);
      return r.map;
    });

  const patch = (body: any) =>
    editing &&
    run(async () => {
      const r = await api<{ map: BattleMap }>(`/api/battlemaps/${editing.id}`, { method: "PATCH", body: JSON.stringify(body) });
      apply(r.map);
      return r.map;
    });

  const openMap = (id: string) =>
    run(async () => {
      const r = await api<{ map: BattleMap }>(`/api/battlemaps/${id}`);
      apply(r.map);
      return r.map;
    });

  const biomeFor = (id: (typeof BUILD_THEMES)[number]["id"]) => BUILD_THEMES.find((t) => t.id === id)!.biome as MapBiome;

  const q = search.trim().toLowerCase();
  const match = (s: string) => !q || s.toLowerCase().includes(q);
  const mapsShown = maps.filter((m) => match(m.name) || match(m.biome));
  const peopleShown = people.filter((p) => match(p.title) || match(p.summary ?? "") || match(p.npc?.role ?? ""));
  const itemsShown = items.filter((it) => match(it.title) || match(it.summary ?? ""));
  const creaturesShown = creatures.filter((c) => match(c.title));
  const piles = (loot ?? []).filter((p) => match(p.source || "Cache"));

  const pickTool = (id: BuildTool, ter?: TerrainChar) => {
    setTool(id);
    if (ter) setTerrain(ter);
    if (id !== "token") setPreset(null);
    if (id !== "stamp") setStampKind(null);
  };

  async function onFile(f: File | undefined) {
    if (!f) return;
    await run(async () => {
      const res = await fetch(apiUrl(`/api/campaigns/${props.campaignId}/battlemaps/upload`), {
        method: "POST",
        headers: { "content-type": f.type, authorization: `Bearer ${getToken() ?? ""}` },
        body: f,
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Upload failed");
      const im = await new Promise<{ w: number; h: number }>((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => resolve({ w: 1600, h: 1000 });
        img.src = j.previewUrl ?? j.url;
      });
      const cellPx = Math.max(16, Math.round(im.w / 24));
      const asBg = uploadMode.current === "background" && editing;
      uploadMode.current = "create";
      if (asBg) {
        const r = await api<{ map: BattleMap }>(`/api/battlemaps/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify({ image: { url: j.url, cellPx, offsetX: 0, offsetY: 0 }, showTerrain: true }),
        });
        apply(r.map);
        return r.map;
      }
      await create({ mode: "image", url: j.url, name: f.name.replace(/\.[a-z0-9]+$/i, ""), cellPx, offsetX: 0, offsetY: 0, imageWidth: im.w, imageHeight: im.h });
    });
  }

  const panel = resolvePanel(panelWant, mode, Boolean(editing));
  const bgKind = editing?.background?.kind ?? (editing?.image ? "image" : "biome");
  const lightingId = (editing?.lighting ?? null) as MapLighting | null;

  return (
    <div className="dm-view-page dm-build" data-testid="dm-build-view">
      <div className="dm-build-subbar">
        <div className="dm-build-modes" role="tablist" aria-label="Build modes">
          {(["map", "place", "library"] as const).map((id) => (
            <button key={id} type="button" role="tab" className={`dm-build-mode${mode === id ? " on" : ""}`} aria-selected={mode === id} data-testid={`dm-build-mode-${id}`} onClick={() => setMode(id)}>
              {id === "map" ? "Map" : id === "place" ? "Place" : "Library"}
            </button>
          ))}
        </div>
        <div className="dm-build-sub-right">
          {editing && mode !== "library" && (
            <>
              <span className="dm-build-meta">
                <b>
                  {editing.cols}×{editing.rows}
                </b>{" "}
                · {editing.biome}
                {editing.pins?.length ? ` · ${editing.pins.length} notes` : ""}
              </span>
              <label className="dm-build-name">
                <span>Name</span>
                <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-label="Map name" />
              </label>
              <button type="button" className="dm-build-save" disabled={busy || !name.trim()} onClick={() => void patch({ name: name.trim() })}>
                Save
              </button>
            </>
          )}
          {mode === "library" && <span className="dm-build-meta">{maps.length} maps · {people.length} people · {creatures.length} encounters · {items.length} loot</span>}
        </div>
      </div>

      {mode !== "library" && panelsFor(mode, Boolean(editing)).length > 0 && (
        <div className="dm-build-panels" role="tablist" aria-label="Build setup" data-testid="dm-build-panels">
          {panelsFor(mode, Boolean(editing)).map((id) => {
            const count = panelCount(id, editing);
            const label = BUILD_PANELS.find((p) => p.id === id)!.label;
            return (
              <button key={id} type="button" role="tab" aria-selected={panel === id} className={`dm-build-panel-tab${panel === id ? " on" : ""}`} data-testid={`dm-build-panel-${id}`} onClick={() => setPanelWant(panel === id ? null : id)}>
                {label}
                {count ? <span className="dm-build-panel-count">{count}</span> : null}
              </button>
            );
          })}
          <span className="dm-build-panel-hint">{panel ? "Click the open tab again to hide it." : "Pick a tab to set up the map."}</span>
        </div>
      )}

      {mode === "map" && panel === "look" && (
        <div className="dm-build-strip">
          <span className="dm-build-lbl">Start from</span>
          <button type="button" disabled={busy} onClick={() => void create({ mode: "blank", biome: biomeFor(theme), cols: 32, rows: 22, name: name.trim() || "Blank map" })}>
            Blank
          </button>
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}>
            Upload image
          </button>
          <button type="button" className="on" disabled={busy} onClick={() => void create({ mode: "generate", biome: biomeFor(theme), name: name.trim() || undefined })}>
            Generate
          </button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
          <i className="dm-build-rule" />
          <span className="dm-build-lbl">Theme</span>
          {BUILD_THEMES.map((th) => (
            <button
              key={th.id}
              type="button"
              className={`dm-build-theme${theme === th.id ? " on" : ""}`}
              onClick={() => {
                setTheme(th.id);
                if (editing) void patch({ biome: th.biome });
              }}
            >
              {th.label}
            </button>
          ))}
          <i className="dm-build-rule" />
          <span className="dm-build-lbl">Lighting</span>
          {BUILD_LIGHTING.map((lt) => (
            <button
              key={lt.id}
              type="button"
              className={`dm-build-theme${lightingId === lt.id ? " on" : ""}`}
              title={lt.hint}
              disabled={busy || !editing}
              onClick={() => void patch({ lighting: lightingId === lt.id ? null : lt.id })}
            >
              {lt.label}
            </button>
          ))}
          <i className="dm-build-rule" />
          <span className="dm-build-lbl">Weather</span>
          {MAP_WEATHER.map((w) => (
            <button
              key={w}
              type="button"
              className={`dm-build-theme${(editing?.weather ?? "clear") === w ? " on" : ""}`}
              disabled={busy || !editing}
              onClick={() => void patch({ weather: w })}
            >
              {WEATHER_LABEL[w]}
            </button>
          ))}
          <i className="dm-build-rule" />
          <span className="dm-build-lbl">Background</span>
          <button type="button" className={`dm-build-theme${bgKind === "biome" ? " on" : ""}`} disabled={busy || !editing} onClick={() => void patch({ background: { kind: "biome" } })}>
            Theme
          </button>
          <button
            type="button"
            className={`dm-build-theme${bgKind === "image" ? " on" : ""}`}
            disabled={busy || !editing}
            onClick={() => {
              uploadMode.current = "background";
              fileRef.current?.click();
            }}
          >
            Image
          </button>
          <button type="button" className={`dm-build-theme${bgKind === "solid" ? " on" : ""}`} disabled={busy || !editing} onClick={() => void patch({ background: { kind: "solid", color: editing?.background?.color ?? "#1a140e" } })}>
            Solid
          </button>
          {bgKind === "solid" && editing && (
            <input
              type="color"
              aria-label="Background colour"
              className="dm-build-color"
              value={editing.background?.color ?? "#1a140e"}
              onChange={(e) => void patch({ background: { kind: "solid", color: e.target.value } })}
            />
          )}
          <button type="button" className={`dm-build-theme${bgKind === "texture" ? " on" : ""}`} disabled={busy || !editing} onClick={() => void patch({ background: { kind: "texture", texture: "flagstone" } })}>
            Texture
          </button>
          {bgKind === "texture" &&
            MAP_TEXTURES.map((tx) => (
              <button
                key={tx}
                type="button"
                className={`dm-build-theme${editing?.background?.texture === tx ? " on" : ""}`}
                disabled={busy}
                onClick={() => void patch({ background: { kind: "texture", texture: tx } })}
              >
                {tx}
              </button>
            ))}
        </div>
      )}

      {mode === "map" && editing && panel === "rooms" && (
        <div className="dm-build-strip dm-build-rooms" data-testid="dm-build-rooms">
          <span className="dm-build-lbl">Rooms</span>
          {ROOM_TEMPLATE_INFO.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              className={`dm-build-theme${stampKind === tpl.id ? " on" : ""}`}
              title={tpl.hint}
              disabled={busy}
              onClick={() => {
                setStampKind(tpl.id);
                setTool("stamp");
                setPreset(null);
              }}
            >
              {tpl.label}
            </button>
          ))}
          {stampKind && <span className="dm-build-hint">Click the map to drop a {stampKind}.</span>}
        </div>
      )}

      {mode !== "library" && editing && panel === "stages" && (
        <div className="dm-build-strip dm-build-stages" data-testid="dm-build-stages">
          <span className="dm-build-lbl">Stages</span>
          {(editing.stages ?? []).map((s) => (
            <button
              key={s.id}
              type="button"
              className={`dm-build-theme${editing.activeStageId === s.id ? " on" : ""}`}
              disabled={busy}
              onClick={() => void run(async () => {
                const r = await api<{ map: BattleMap }>(`/api/battlemaps/${editing.id}/stages/${s.id}/activate`, { method: "POST" });
                apply(r.map);
                return r.map;
              })}
            >
              {s.name}
            </button>
          ))}
          <input className="dm-build-stage-name" value={stageName} maxLength={80} placeholder="New stage name" aria-label="New stage name" onChange={(e) => setStageName(e.target.value)} />
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const r = await api<{ map: BattleMap }>(`/api/battlemaps/${editing.id}/stages`, { method: "POST", body: JSON.stringify({ name: stageName.trim() || undefined }) });
                apply(r.map);
                setStageName("");
                return r.map;
              })
            }
          >
            Capture stage
          </button>
          {editing.activeStageId && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const r = await api<{ map: BattleMap }>(`/api/battlemaps/${editing.id}/stages/${editing.activeStageId}`, { method: "PATCH", body: JSON.stringify({ capture: true }) });
                    apply(r.map);
                    return r.map;
                  })
                }
              >
                Update stage
              </button>
              <label className="dm-build-lbl" htmlFor="dm-stage-music">
                Music
              </label>
              <select
                id="dm-stage-music"
                className="dm-build-stage-name"
                value={editing.stages?.find((s) => s.id === editing.activeStageId)?.snapshot.music ?? ""}
                disabled={busy}
                onChange={(e) => {
                  const music = e.target.value || null;
                  void run(async () => {
                    const r = await api<{ map: BattleMap }>(`/api/battlemaps/${editing.id}/stages/${editing.activeStageId}`, { method: "PATCH", body: JSON.stringify({ name: editing.stages?.find((s) => s.id === editing.activeStageId)?.name, capture: false, music }) });
                    apply(r.map);
                    return r.map;
                  });
                }}
              >
                <option value="">— none —</option>
                {SCENE_MOODS.map((mood) => (
                  <option key={mood} value={mood}>
                    {mood}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const r = await api<{ map: BattleMap }>(`/api/battlemaps/${editing.id}/stages/${editing.activeStageId}`, { method: "DELETE" });
                    apply(r.map);
                    return r.map;
                  })
                }
              >
                Remove
              </button>
            </>
          )}
        </div>
      )}

      {mode !== "library" && editing && panel === "rules" && (
        <DmTriggerEditor map={editing} busy={busy} apply={apply} run={run} campaignId={props.campaignId} />
      )}

      {mode !== "library" && editing && panel === "encounters" && (
        <DmEncounterTables map={editing} busy={busy} apply={apply} run={run} />
      )}

      {mode !== "library" && editing && panel === "timers" && (
        <DmBuildTimers map={editing} busy={busy} apply={apply} run={run} />
      )}

      {mode !== "library" && panel === "handouts" && (
        <DmBuildHandouts campaignId={props.campaignId} />
      )}

      {mode !== "library" && (
        <div className={`dm-build-stage${mode === "place" ? " with-palette" : ""}`}>
          {mode === "map" && (
            <aside className="dm-build-rail" aria-label="Map tools">
              <h5>Tools</h5>
              {PAINT_TOOLS.map((t) => {
                const on = tool === t.id && (t.terrain === undefined || terrain === t.terrain);
                return (
                  <button key={t.label} type="button" className={`dm-build-tool${on ? " on" : ""}`} title={t.hint} aria-pressed={on} onClick={() => pickTool(t.id, t.terrain)}>
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </aside>
          )}
          <div className="dm-build-canvas">
            {editing ? (
              <BattleMapView
                map={editing}
                isDm
                meUserId={props.meUserId}
                variant="full"
                buildMode
                buildTool={tool}
                buildTerrain={terrain}
                stampKind={stampKind}
                placePreset={mode === "place" ? preset : null}
                onSelectToken={(tok) => {
                  setSelected(tok);
                  if (tok) setSelectedPin(null);
                }}
                onSelectPin={(pin) => {
                  setSelectedPin(pin);
                  if (pin) setSelected(null);
                }}
                onMap={(m) => apply(m)}
                height="100%"
              />
            ) : (
              <p className="dm-empty" data-testid="dm-build-empty">
                Start from a blank grid, an uploaded image, or a generated map.
              </p>
            )}
          </div>
          {mode === "place" && (
            <aside className="dm-build-palette" data-testid="dm-build-palette">
              <p className="dm-build-hint">Drag is a click: pick a piece, then click the map. Click a placed piece to edit it.</p>
              <div className="sec">People</div>
              {people.length === 0 && <p className="dm-empty">No journal NPCs yet.</p>}
              <div className="dm-build-pal-grid">
                {people.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className={`dm-build-pal${preset?.journalEntryId === n.id ? " on" : ""}`}
                    onClick={() => {
                      setPreset({ name: n.title, kind: "npc", artUrl: n.artUrl, journalEntryId: n.id, role: n.npc?.role ?? undefined, ...(n.hiddenNpc ? { hidden: true } : {}) });
                      setTool("token");
                    }}
                  >
                    <span className="dm-build-pal-art">{n.artUrl ? <img src={n.artUrl} alt="" /> : initials(n.title)}</span>
                    <span>
                      <span className="dm-build-pal-copy">
                        <span className="n">{n.title}</span>
                        {n.npc?.role ? <span className="r">{n.npc.role}</span> : null}
                        {n.hiddenNpc ? <span className="r dm-build-hidden-tag" data-testid="dm-build-hidden-npc">Hidden in journal · placed hidden</span> : null}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
              <div className="sec">Monsters</div>
              <div className="dm-build-pal-grid">
                {["goblin", "goblin-boss", "hobgoblin", "ogre"].map((slug) => (
                  <button
                    key={slug}
                    type="button"
                    className={`dm-build-pal${preset?.monsterSlug === slug ? " on" : ""}`}
                    onClick={() => {
                      setPreset({ name: slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()), kind: "monster", monsterSlug: slug });
                      setTool("token");
                    }}
                  >
                    <span className="dm-build-pal-art">{slug.slice(0, 1).toUpperCase()}</span>
                    <span>
                      <span className="dm-build-pal-copy">
                        <span className="n">{slug.replace(/-/g, " ")}</span>
                        <span className="r">SRD</span>
                      </span>
                    </span>
                  </button>
                ))}
              </div>
              <div className="sec">Traps, loot &amp; doors</div>
              <div className="dm-build-pal-grid">
                <button type="button" className={`dm-build-pal${preset?.name === "Chest" ? " on" : ""}`} onClick={() => { setPreset({ name: "Chest", kind: "object" }); setTool("token"); }}>
                  <span className="n">Chest</span>
                  <span className="r">Loot or story</span>
                </button>
                <button type="button" className={`dm-build-pal${preset?.name === "Pit trap" ? " on" : ""}`} onClick={() => { setPreset({ name: "Pit trap", kind: "object", hidden: true }); setTool("token"); }}>
                  <span className="n">Pit trap</span>
                  <span className="r">Hidden from players</span>
                </button>
                <button
                  type="button"
                  className={`dm-build-pal${tool === "pin" ? " on" : ""}`}
                  onClick={() => {
                    setPreset(null);
                    setTool("pin");
                  }}
                >
                  <span className="n">DM note</span>
                  <span className="r">Players never see</span>
                </button>
                {items.slice(0, 4).map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    className={`dm-build-pal${preset?.journalEntryId === it.id ? " on" : ""}`}
                    onClick={() => {
                      setPreset({ name: it.title, kind: "object", journalEntryId: it.id });
                      setTool("token");
                    }}
                  >
                    <span className="n">{it.title}</span>
                    <span className="r">Journal loot</span>
                  </button>
                ))}
              </div>
              {(selected || selectedPin) && (
                <div className="dm-build-editor" data-testid="dm-build-editor">
                  {selected ? (
                    <>
                      <h3>{selected.name}</h3>
                      {(selected.maxHp != null || selected.ac != null || selected.attacks?.length) && (
                        <p className="dm-build-stats" data-testid="dm-build-token-stats">
                          {selected.maxHp != null ? <span>HP {selected.hp ?? selected.maxHp}/{selected.maxHp}</span> : null}
                          {selected.ac != null ? <span>AC {selected.ac}</span> : null}
                          {(selected.attacks ?? []).map((a) => (
                            <span key={a.name}>
                              {a.name}
                              {a.toHit != null ? ` ${a.toHit >= 0 ? "+" : ""}${a.toHit}` : ""}
                              {a.damage ? ` · ${a.damage}` : ""}
                            </span>
                          ))}
                        </p>
                      )}
                      <label>
                        Name
                        <input
                          value={selected.name}
                          onChange={(e) => setSelected({ ...selected, name: e.target.value })}
                          onBlur={() => void api(`/api/battlemaps/${editing!.id}/tokens/${selected.id}`, { method: "PATCH", body: JSON.stringify({ name: selected.name }) }).then((r: any) => r?.map && apply(r.map))}
                        />
                      </label>
                      <label className="dm-build-toggle">
                        Hidden from players
                        <input
                          type="checkbox"
                          checked={Boolean(selected.hidden)}
                          onChange={(e) => {
                            const hidden = e.target.checked;
                            setSelected({ ...selected, hidden });
                            void api(`/api/battlemaps/${editing!.id}/tokens/${selected.id}`, { method: "PATCH", body: JSON.stringify({ hidden }) }).then((r: any) => r?.map && apply(r.map));
                          }}
                        />
                      </label>
                      <label>
                        Journal entry
                        <select
                          value={selected.journalEntryId ?? ""}
                          onChange={(e) => {
                            const journalEntryId = e.target.value || null;
                            setSelected({ ...selected, journalEntryId });
                            void api(`/api/battlemaps/${editing!.id}/tokens/${selected.id}`, { method: "PATCH", body: JSON.stringify({ journalEntryId }) }).then((r: any) => r?.map && apply(r.map));
                          }}
                        >
                          <option value="">— none —</option>
                          {people.map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.title}
                            </option>
                          ))}
                          {items.map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.title} (loot)
                            </option>
                          ))}
                        </select>
                      </label>
                      <button type="button" onClick={() => void api(`/api/battlemaps/${editing!.id}/tokens/${selected.id}`, { method: "DELETE" }).then((r: any) => { apply(r.map); setSelected(null); })}>
                        Remove
                      </button>
                    </>
                  ) : selectedPin ? (
                    <>
                      <h3>DM note</h3>
                      <label>
                        Title
                        <input
                          value={selectedPin.title}
                          onChange={(e) => setSelectedPin({ ...selectedPin, title: e.target.value })}
                          onBlur={() => void api(`/api/battlemaps/${editing!.id}/pins/${selectedPin.id}`, { method: "PATCH", body: JSON.stringify({ title: selectedPin.title }) }).then((r: any) => r?.map && apply(r.map))}
                        />
                      </label>
                      <label>
                        Text
                        <textarea
                          rows={3}
                          value={selectedPin.text ?? ""}
                          onChange={(e) => setSelectedPin({ ...selectedPin, text: e.target.value })}
                          onBlur={() => void api(`/api/battlemaps/${editing!.id}/pins/${selectedPin.id}`, { method: "PATCH", body: JSON.stringify({ text: selectedPin.text ?? "" }) }).then((r: any) => r?.map && apply(r.map))}
                        />
                      </label>
                      <button type="button" onClick={() => void api(`/api/battlemaps/${editing!.id}/pins/${selectedPin.id}`, { method: "DELETE" }).then((r: any) => { apply(r.map); setSelectedPin(null); })}>
                        Remove
                      </button>
                    </>
                  ) : null}
                </div>
              )}
            </aside>
          )}
        </div>
      )}

      {mode === "library" && (
        <div className="dm-build-library" data-testid="dm-build-library">
          <div className="dm-build-lib-main">
            <label className="dm-build-search">
              <span className="sr-only">Search the campaign</span>
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the campaign…" data-testid="dm-build-search" />
            </label>
            <div className="dm-build-lib-grid">
              <section>
                <div className="sec">Maps &amp; places</div>
                {mapsShown.length === 0 && <p className="dm-empty">No maps yet. Paint one in the Map tab.</p>}
                <div className="dm-build-maps">
                  {mapsShown.map((m) => (
                    <button key={m.id} type="button" className={`dm-build-mapc${editing?.id === m.id ? " on" : ""}`} onClick={() => void openMap(m.id)}>
                      <MapThumb map={m} />
                      {m.active && <span className="live">On the table</span>}
                      <span className="cap">
                        {m.name}
                        <small>
                          {m.cols}×{m.rows} · {m.biome}
                        </small>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
              <section>
                <div className="sec">People</div>
                {peopleShown.length === 0 && <p className="dm-empty">No people in the journal yet.</p>}
                {peopleShown.map((n) => (
                  <div key={n.id} className="dm-build-row">
                    <span className="mono">{n.artUrl ? <img src={n.artUrl} alt="" /> : initials(n.title)}</span>
                    <div>
                      <div className="n">{n.title}</div>
                      <div className="r">{n.npc?.role ?? "Journal"}</div>
                    </div>
                  </div>
                ))}
              </section>
              <section>
                <div className="sec">Encounters</div>
                {creaturesShown.length === 0 && <p className="dm-empty">No recorded encounters yet.</p>}
                {creaturesShown.map((c) => (
                  <div key={c.id} className="dm-build-row">
                    <div>
                      <div className="n">{c.title}</div>
                      <div className="r">{c.summary ?? "Creature"}</div>
                    </div>
                  </div>
                ))}
              </section>
              <section>
                <div className="sec">Loot</div>
                {itemsShown.length === 0 && piles.length === 0 && <p className="dm-empty">No loot recorded yet.</p>}
                {itemsShown.map((it) => (
                  <div key={it.id} className="dm-build-row">
                    <div>
                      <div className="n">{it.title}</div>
                      <div className="r">{it.item?.rarity ?? "Journal"}</div>
                    </div>
                  </div>
                ))}
                {piles.map((p) => (
                  <div key={p.id} className="dm-build-row">
                    <div>
                      <div className="n">{p.source || "Cache"}</div>
                      <div className="r">{p.valueCp ? formatCp(p.valueCp) : "Pile"}</div>
                    </div>
                  </div>
                ))}
              </section>
            </div>
          </div>
          <aside className="dm-build-lib-side">
            {editing ? (
              <>
                <h2>{editing.name}</h2>
                <p className="sub">
                  {editing.biome} · {editing.cols}×{editing.rows} squares
                </p>
                <dl className="facts">
                  <div>
                    <dt>Placed</dt>
                    <dd>
                      {editing.tokens.length} tokens{editing.pins?.length ? `, ${editing.pins.length} pins` : ""}
                    </dd>
                  </div>
                  <div>
                    <dt>Status</dt>
                    <dd>{maps.find((m) => m.id === editing.id)?.active ? "On the table" : "In the library"}</dd>
                  </div>
                </dl>
                <div className="side-actions">
                  {maps.find((m) => m.id === editing.id)?.active ? (
                    <button type="button" className="dm-build-save" disabled>
                      On the table
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="dm-build-save"
                      data-testid="dm-build-send"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const r = await api<{ map: BattleMap }>(`/api/battlemaps/${editing.id}/activate`, { method: "POST" });
                          props.onActiveMap(r.map ?? editing);
                          await refreshList();
                          return r.map;
                        })
                      }
                    >
                      Send to table
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const r = await api<{ map: BattleMap }>(`/api/battlemaps/${editing.id}/duplicate`, { method: "POST" });
                        await refreshList();
                        apply(r.map);
                        return r.map;
                      })
                    }
                  >
                    Duplicate
                  </button>
                  <button type="button" onClick={() => setMode("map")}>
                    Open in Map
                  </button>
                </div>
              </>
            ) : (
              <p className="dm-empty">Select a map to send it to the table, duplicate it, or open it in Map.</p>
            )}
          </aside>
        </div>
      )}
      {err && <p className="error dm-build-err">{err}</p>}
    </div>
  );
}
