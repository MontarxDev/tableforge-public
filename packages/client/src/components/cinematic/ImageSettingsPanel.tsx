import { useEffect, useState } from "react";
import { api } from "../../api";

type ImageSettings = {
  enabled: boolean;
  provider: string;
  model: string;
  requiresKey: boolean;
  keyConfigured: boolean;
  keyHint: string | null;
  ready: boolean;
  monthlyBudget: number;
  monthlyUsed: number;
  sessionGenerated: number;
};

/** DM-only: optional cloud art. Pollinations is free and needs no key; xAI is optional. */
export function ImageSettingsPanel(props: { campaignId: string }) {
  const [st, setSt] = useState<ImageSettings | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = () =>
    api<ImageSettings>(`/api/campaigns/${props.campaignId}/image-settings`)
      .then(setSt)
      .catch(() => setSt(null));

  useEffect(() => {
    void load();
  }, [props.campaignId]);

  async function save(patch: Record<string, unknown>) {
    setBusy(true);
    setMsg("");
    try {
      const out = await api<ImageSettings>(`/api/host/image-settings`, {
        method: "PUT",
        body: JSON.stringify(patch),
      });
      setSt(out);
      setKey("");
      setMsg("Saved");
    } catch (e: any) {
      setMsg(e.message ?? "Failed");
    } finally {
      setBusy(false);
    }
  }

  if (!st) return null;

  const pollinations = st.provider === "pollinations";

  return (
    <div className="tf-card scene-panel img-settings" data-testid="image-settings">
      <h3>Image generation</h3>
      <p className="muted">
        Optional. Portraits and scene art can be uploaded, or generated with a free cloud service
        (Pollinations — no account or API key). If generation fails, uploads and the built-in art
        still work. Chat stays on local Ollama. Tableforge never uses chat/LLM keys for images.
      </p>
      <label className="row">
        <input
          type="checkbox"
          checked={st.enabled}
          disabled={busy}
          data-testid="image-gen-enabled"
          onChange={(e) => void save({ enabled: e.target.checked })}
        />
        Enable optional image generation
      </label>
      <div className="row">
        <label>
          Service{" "}
          <select
            className="tf-select"
            value={st.provider}
            disabled={busy}
            data-testid="image-provider"
            onChange={(e) => void save({ provider: e.target.value })}
          >
            <option value="pollinations">Pollinations (free, no key)</option>
            <option value="xai-grok-imagine">xAI Grok Imagine (API key)</option>
          </select>
        </label>
        <code>{st.model}</code>
      </div>
      {!pollinations && (
        <>
          <div className="row">
            <span>{st.keyConfigured ? `Key ${st.keyHint}` : "No key stored"}</span>
            {st.keyConfigured && (
              <button type="button" className="tf-btn ghost" disabled={busy} onClick={() => void save({ clearKey: true })}>
                Clear key
              </button>
            )}
          </div>
          <div className="row">
            <input
              className="tf-input"
              type="password"
              placeholder="Paste xAI API key"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              autoComplete="off"
              data-testid="image-api-key"
            />
            <button type="button" className="tf-btn" disabled={busy || !key.trim()} onClick={() => void save({ apiKey: key.trim(), enabled: true })}>
              Save key
            </button>
          </div>
        </>
      )}
      <div className="row">
        <label>
          Monthly budget{" "}
          <input
            className="tf-input"
            type="number"
            min={0}
            max={500}
            defaultValue={st.monthlyBudget}
            key={st.monthlyBudget}
            onBlur={(e) => {
              const n = Number(e.target.value);
              if (n !== st.monthlyBudget) void save({ monthlyBudget: n });
            }}
          />
        </label>
        <span className="muted">
          Used {st.monthlyUsed}/{st.monthlyBudget} · session {st.sessionGenerated}
        </span>
      </div>
      {msg && <p className="muted">{msg}</p>}
    </div>
  );
}
