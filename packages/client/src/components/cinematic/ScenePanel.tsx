import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { SceneBackdrop, type SceneView } from "./SceneBackdrop";

const MOODS = ["", "cozy", "calm", "tense", "eerie", "dark", "epic", "sacred", "whimsical", "grim"];

type SceneState = {
  current: any | null;
  settings: { autoGenerate: boolean; maxImagesPerSession: number };
  imageGen: boolean;
  model: string | null;
  budget: { used: number; max: number };
  generating: boolean;
  presets: { slug: string; label: string }[];
};

/**
 * DM scene controls: set a scene (AI paints it in the cloud, or a curated backdrop offline),
 * regenerate, upload custom art (always wins), pick a backdrop, and the per-session image budget.
 */
export function ScenePanel(props: { campaignId: string; sessionId: string | null; scene: SceneView; pending: boolean; version: number }) {
  const [st, setSt] = useState<SceneState | null>(null);
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [mood, setMood] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () =>
    api<SceneState>(`/api/campaigns/${props.campaignId}/scene${props.sessionId ? `?sessionId=${props.sessionId}` : ""}`)
      .then(setSt)
      .catch(() => {});
  useEffect(() => {
    void load();
  }, [props.campaignId, props.sessionId, props.version]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(fn: () => Promise<any>, ok?: (r: any) => string) {
    setBusy(true);
    setMsg("");
    try {
      const r = await fn();
      if (ok) setMsg(ok(r));
      await load();
    } catch (e: any) {
      setMsg(e.message ?? "Failed");
    } finally {
      setBusy(false);
    }
  }

  const setScene = () =>
    run(
      () => api(`/api/campaigns/${props.campaignId}/scene`, { method: "POST", body: JSON.stringify({ title, description: desc, mood: mood || undefined, sessionId: props.sessionId }) }),
      (r) => (r.pending ? "Painting a new illustration…" : r.reused ? "Returning — reused this place's art." : r.reason === "budget" ? "Budget reached — using a curated backdrop." : r.reason === "offline" ? "Offline — curated backdrop chosen." : "Scene set."),
    );

  return (
    <details className="panel scene-panel" open>
      <summary>
        <h3>Scene art</h3>
        <span className={`scene-mode ${st?.imageGen ? "cloud" : "offline"}`}>{st ? (st.imageGen ? "AI painted" : "Offline backdrops") : "…"}</span>
      </summary>
      <SceneBackdrop scene={props.scene} pending={props.pending} variant="thumb" />
      {props.scene && (
        <p className="muted scene-src">
          {props.scene.source === "upload" ? "Custom art" : props.scene.source === "generated" ? "Painted for this place" : "Curated backdrop"}
          {props.pending ? " · painting a new one…" : ""}
        </p>
      )}
      <label>
        Place
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="The Rusty Flagon" maxLength={80} />
      </label>
      <label>
        What it looks like
        <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={2} placeholder="Smoky taproom, roaring hearth, rain on the windows" maxLength={400} />
      </label>
      <div className="row scene-row">
        <label style={{ flex: 1 }}>
          Mood
          <select className="tf-select" value={mood} onChange={(e) => setMood(e.target.value)}>
            {MOODS.map((m) => (
              <option key={m} value={m}>
                {m ? m.charAt(0).toUpperCase() + m.slice(1) : "—"}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={setScene} disabled={busy || (!title.trim() && !desc.trim())}>
          Set scene
        </button>
      </div>
      <div className="row scene-row">
        <button
          type="button"
          className="secondary"
          disabled={busy || !props.scene || !st?.imageGen}
          title={st?.imageGen ? "Paint a fresh illustration for this place" : "No image API configured (offline)"}
          onClick={() => run(() => api(`/api/campaigns/${props.campaignId}/scene/regenerate`, { method: "POST", body: JSON.stringify({ sessionId: props.sessionId }) }), () => "Painting a new version…")}
        >
          Regenerate
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>
          Upload art
        </button>
        <select
          className="tf-select"
          aria-label="Use a curated backdrop"
          value=""
          disabled={busy}
          onChange={(e) => {
            const slug = e.target.value;
            if (slug) void run(() => api(`/api/campaigns/${props.campaignId}/scene`, { method: "POST", body: JSON.stringify({ presetSlug: slug, title: title || undefined, sessionId: props.sessionId }) }));
          }}
        >
          <option value="">Backdrop…</option>
          {st?.presets.map((p) => (
            <option key={p.slug} value={p.slug}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      <input
        ref={fileRef}
        type="file"
        hidden
        accept="image/jpeg,image/png,image/webp,image/gif"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const fd = new FormData();
          fd.append("file", f);
          if (title) fd.append("title", title);
          if (props.sessionId) fd.append("sessionId", props.sessionId);
          void run(() => api(`/api/campaigns/${props.campaignId}/scene/upload`, { method: "POST", body: fd }), () => "Custom scene art set.").finally(() => {
            if (fileRef.current) fileRef.current.value = "";
          });
        }}
      />
      {st && (
        <div className="row scene-row scene-settings">
          <label className="row" style={{ gap: 6, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={st.settings.autoGenerate}
              disabled={!st.imageGen}
              onChange={(e) => run(() => api(`/api/campaigns/${props.campaignId}/scene/settings`, { method: "PUT", body: JSON.stringify({ autoGenerate: e.target.checked }) }))}
            />
            Auto-paint new places
          </label>
          <label className="row" style={{ gap: 6, alignItems: "center" }}>
            Max / session
            <input
              type="number"
              min={0}
              max={50}
              style={{ width: 64 }}
              defaultValue={st.settings.maxImagesPerSession}
              key={st.settings.maxImagesPerSession}
              onBlur={(e) => {
                const n = Number(e.target.value);
                if (n !== st.settings.maxImagesPerSession) void run(() => api(`/api/campaigns/${props.campaignId}/scene/settings`, { method: "PUT", body: JSON.stringify({ maxImagesPerSession: n }) }));
              }}
            />
          </label>
          <span className="muted">
            {st.imageGen ? `${st.budget.used}/${st.budget.max} painted this session` : "Add an xAI key for painted scenes"}
          </span>
        </div>
      )}
      {msg && <p className="muted scene-msg">{msg}</p>}
    </details>
  );
}
