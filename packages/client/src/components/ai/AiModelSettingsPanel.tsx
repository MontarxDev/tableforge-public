import { useEffect, useState } from "react";
import { api } from "../../api";
import { FLASH_LABELS, FLASH_TOOLTIP, runningLabel, statusLine, type FlashMode, type OllamaSettingsView } from "./ollamaSettingsCopy";

/** DM-only: local AI (Ollama) runtime settings. Flash attention restarts the Ollama Tableforge started. */
export function AiModelSettingsPanel() {
  const [st, setSt] = useState<OllamaSettingsView | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    api<OllamaSettingsView>("/api/host/ollama-settings")
      .then((v) => (setSt(v), setMsg(statusLine(v))))
      .catch(() => setSt(null));
  }, []);

  async function choose(mode: FlashMode) {
    setBusy(true);
    setMsg(st?.managed ? "Restarting Ollama and reloading the DM model…" : "Saving…");
    try {
      const out = await api<OllamaSettingsView>("/api/host/ollama-settings", { method: "PUT", body: JSON.stringify({ flashAttention: mode }) });
      setSt(out);
      setMsg(statusLine(out));
    } catch (e: any) {
      setMsg(e.message ?? "Failed");
    } finally {
      setBusy(false);
    }
  }

  if (!st) return null;
  return (
    <div className="tf-card ai-model-settings" data-testid="ai-model-settings">
      <h3>AI model</h3>
      <label className="row" title={FLASH_TOOLTIP}>
        Flash attention{" "}
        <span className="muted" aria-label={FLASH_TOOLTIP} title={FLASH_TOOLTIP} style={{ cursor: "help" }}>
          ⓘ
        </span>{" "}
        <select className="tf-select" value={st.flashAttention} disabled={busy} data-testid="flash-attention" title={FLASH_TOOLTIP} onChange={(e) => void choose(e.target.value as FlashMode)}>
          {(Object.keys(FLASH_LABELS) as FlashMode[]).map((m) => (
            <option key={m} value={m}>
              {FLASH_LABELS[m]}
            </option>
          ))}
        </select>
      </label>
      {st.managed && <p className="muted">Running now: {runningLabel(st.running)}</p>}
      {msg && (
        <p className={st.managed && !st.error ? "muted" : "warn"} role="status" data-testid="flash-attention-status">
          {msg}
        </p>
      )}
    </div>
  );
}
