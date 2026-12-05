import { useEffect, useState, type ReactNode } from "react";
import type { BattleMap } from "@tableforge/shared";
import { api } from "../../api";
import { BattleMapView, MapEditor, type TemplateDraft } from "./BattleMap";

/** Full-view panel: the live battle map with DM tools, expandable to a full-screen view. */
export function BattleMapPanel(props: {
  campaignId: string;
  catalogId: string;
  map: BattleMap | null;
  isDm: boolean;
  meUserId: string | null;
  inCombat: boolean;
  combat: any | null;
  sceneUrl?: string | null;
  onMap: (m: BattleMap | null) => void;
  templateRequest?: TemplateDraft | null;
  onTemplateConsumed?: () => void;
  /** Shown when there is no map and the viewer is not the DM. */
  fallback?: ReactNode;
  intents?: import("@tableforge/shared").CombatIntent[];
  planningMode?: boolean;
  combatId?: string | null;
  onPlanPath?: (info: any) => void;
  /** When set, the parent owns "Preview as player" (used by the DM Preview view). */
  forcedPreview?: string;
  onForcedPreview?: (v: string) => void;
  hideHead?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  // Phase 4.2: tools start tucked when a map is up (the map is the DM's primary surface).
  const [editor, setEditor] = useState(!props.map);
  // DM "Preview as player": "" = the DM's own view, "table" = the shared table screen, else a userId.
  const [previewState, setPreviewState] = useState("");
  const preview = props.forcedPreview !== undefined ? props.forcedPreview : previewState;
  const setPreview = props.onForcedPreview ?? setPreviewState;
  const [previewMap, setPreviewMap] = useState<BattleMap | null>(null);
  const [previewErr, setPreviewErr] = useState("");
  const version = props.map ? `${props.map.id}:${props.map.version}` : "";
  useEffect(() => {
    if (!preview || !props.isDm) {
      setPreviewMap(null);
      return;
    }
    let live = true;
    const q = preview === "table" ? "public=1" : `as=${encodeURIComponent(preview)}`;
    api<{ map: BattleMap | null }>(`/api/campaigns/${props.campaignId}/battlemap?${q}`)
      .then((r) => live && (setPreviewMap(r.map), setPreviewErr("")))
      .catch((e) => live && setPreviewErr(e.message ?? "Preview failed"));
    return () => {
      live = false;
    };
  }, [preview, version, props.campaignId, props.isDm]);
  if (!props.map && !props.isDm) return <>{props.fallback ?? null}</>;
  // Players on the map (one entry per player, named after their characters).
  const players = new Map<string, string[]>();
  for (const t of props.map?.tokens ?? []) if (t.kind === "pc" && t.ownerUserId) players.set(t.ownerUserId, [...(players.get(t.ownerUserId) ?? []), t.name]);
  const previewing = Boolean(preview && previewMap);
  const view = previewing ? (
    <div className="bm-preview">
      <div className="bm-preview-banner" role="status">
        Previewing {preview === "table" ? "the table screen" : `${players.get(preview)?.join(" & ") ?? "player"}'s view`} — exactly what they receive. Read-only.
        <button type="button" className="secondary" onClick={() => setPreview("")}>
          Back to DM view
        </button>
      </div>
      <BattleMapView key={`preview-${preview}`} map={previewMap!} isDm={false} meUserId={preview === "table" ? null : preview} variant="full" readOnly catalogId={props.catalogId} onMap={() => {}} />
    </div>
  ) : props.map ? (
    <BattleMapView
      intents={props.intents}
      planningMode={props.planningMode}
      combatId={props.combatId}
      onPlanPath={props.onPlanPath}
      map={props.map}
      isDm={props.isDm}
      meUserId={props.meUserId}
      variant="full"
      inCombat={props.inCombat}
      combat={props.combat}
      catalogId={props.catalogId}
      onMap={props.onMap}
      templateRequest={props.templateRequest}
      onTemplateConsumed={props.onTemplateConsumed}
    />
  ) : null;
  const head = (
    <div className="bm-panel-head">
      <h2>Battle map{props.map ? ` · ${props.map.name}` : ""}</h2>
      <div className="bm-row">
        {props.isDm && props.map && (
          <select className="tf-select bm-preview-pick" value={preview} onChange={(e) => setPreview(e.target.value)} aria-label="Preview as player" title="See exactly what a player (or the table screen) sees">
            <option value="">DM view</option>
            <option value="table">Preview: table screen</option>
            {[...players].map(([uid, names]) => (
              <option key={uid} value={uid}>
                Preview as {names.join(" & ")}
              </option>
            ))}
          </select>
        )}
        {props.isDm && props.map && (
          <button type="button" className="secondary" onClick={() => setEditor((e) => !e)} aria-expanded={editor}>
            {editor ? "Hide map tools" : "Map tools"}
          </button>
        )}
        {props.map && (
          <button type="button" className="secondary" onClick={() => setExpanded((x) => !x)}>
            {expanded ? "Close full view" : "Full view ⤢"}
          </button>
        )}
      </div>
    </div>
  );
  const editorEl = props.isDm && !previewing && (editor || !props.map) ? <MapEditor campaignId={props.campaignId} map={props.map} sceneUrl={props.sceneUrl} onMap={props.onMap} /> : null;
  if (expanded && props.map)
    return (
      <div className="bm-expanded" role="dialog" aria-label="Battle map full view">
        {head}
        {view}
        {editorEl}
      </div>
    );
  return (
    <section className="panel bm-panel" aria-label="Battle map">
      {!props.hideHead && head}
      {props.map && <p className="bm-tucked">Map tucked away while the ruling waits; it comes back after the roll. Full view opens it now.</p>}
      {!props.map && <p className="muted bm-hint">No battle map yet. Generate one (dungeon, cave, forest, tavern, road, city, plain), draw your own, upload a battlemap image, or ask the AI DM to set one up for the encounter.</p>}
      {previewErr && <p className="error">{previewErr}</p>}
      {view}
      {editorEl}
    </section>
  );
}
