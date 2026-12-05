import type { TableAudio } from "../audio/useTableAudio";
import { sttStatusLine, ttsStatusLine } from "./audio/status";

export type VoiceUiPrefs = {
  reducedMotion: boolean;
};

/**
 * Honest voice status: which TTS / STT actually works on this host (verified by the server —
 * Piper must synthesise a test phrase, xAI must answer with the configured key), plus this
 * device's read-aloud toggle. Never shows a voice as ready when it isn't.
 */
export function VoiceControls(props: { ta: TableAudio; prefs: VoiceUiPrefs; onChange: (p: VoiceUiPrefs) => void }) {
  const { ta } = props;
  const s = ta.status;
  const tts = ttsStatusLine(s, ta);
  const stt = sttStatusLine(s);
  return (
    <div className="panel voice-panel" aria-label="Voice controls">
      <h3>Voice &amp; speech</h3>
      <p className={`voice-status ${tts.tone}`}>{tts.text}</p>
      <p className={`voice-status ${stt.tone}`}>{stt.text}</p>
      {ta.statusError && <p className="voice-status warn">Couldn't check voice status: {ta.statusError}</p>}
      {s && (
        <details className="voice-engines">
          <summary className="muted">Engine details</summary>
          <ul className="voice-detail">
            <li>
              <b>Piper (local):</b> {s.tts.piper.ready ? "ready" : "not available"}{detailOf(s.tts.piper.detail)}
            </li>
            <li>
              <b>xAI (cloud):</b> {s.tts.xai.ready ? "ready" : s.tts.xai.configured ? "not working" : "not configured"}{detailOf(s.tts.xai.detail)}
            </li>
            {s.tts.active === "browser" && <li><b>Browser speech:</b> used as a labeled fallback; quality and voices depend on this device.</li>}
            {!s.tts.ffmpeg && (s.tts.active === "piper" || s.tts.active === "xai") && <li>ffmpeg not found: creature/fey voice effects are skipped.</li>}
          </ul>
          <button type="button" className="secondary voice-recheck" onClick={() => void ta.refreshStatus(true)}>
            Re-check voices
          </button>
        </details>
      )}
      {/* Read-aloud lives in the Sound panel ("Read the DM & NPCs aloud"); only motion here. */}
      <label className="check-row">
        <input type="checkbox" checked={props.prefs.reducedMotion} onChange={(e) => props.onChange({ ...props.prefs, reducedMotion: e.target.checked })} />
        <span>Reduced motion</span>
      </label>
    </div>
  );
}

/** Server detail text, minus a leading "Ready —" that would just repeat the state word. */
function detailOf(detail?: string): string {
  const d = (detail ?? "").replace(/^ready\s*[—-]?\s*/i, "").trim();
  return d ? ` — ${d}` : "";
}
