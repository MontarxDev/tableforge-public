import { useMemo } from "react";
import { VOICE_PROFILES } from "@tableforge/shared";
import type { TableAudio } from "../../audio/useTableAudio";
import "./audio.css";

/** DM: narrator voice + per-NPC voice overrides (persisted per campaign). */
export function NpcVoicePanel(props: { ta: TableAudio }) {
  const { ta } = props;
  const npcs = useMemo(() => Object.values(ta.audio.npcVoices).sort((a, b) => a.name.localeCompare(b.name)), [ta.audio.npcVoices]);
  const active = ta.status?.tts.active;
  const avail = (id: string) => {
    const v = ta.status?.tts.voices.find((x) => x.id === id);
    if (!v || active === "browser" || active === "off" || !active) return "";
    return active === "piper" && !v.piper ? " (voice not installed)" : active === "xai" && !v.xai ? " (unavailable)" : "";
  };
  const options = VOICE_PROFILES.map((v) => (
    <option key={v.id} value={v.id}>
      {v.label}
      {avail(v.id)}
    </option>
  ));
  return (
    <section className="panel au-npcs" aria-label="NPC voices">
      <h3>Voices</h3>
      <div className="au-row">
        <span className="au-row-name">Narrator</span>
        <select value={ta.audio.narratorVoice} onChange={(e) => void ta.setNarratorVoice(e.target.value)} aria-label="Narrator voice">
          {options}
        </select>
        <button type="button" className="au-chip" onClick={() => void ta.preview(ta.audio.narratorVoice, "The torchlight trembles across the ancient stones.")}>
          ▶
        </button>
      </div>
      {npcs.length === 0 && <p className="muted au-empty">NPCs get a voice automatically the first time they speak. Override it here.</p>}
      {npcs.map((n) => (
        <div key={n.npcId} className="au-row">
          <span className="au-row-name" title={n.traits ?? ""}>
            {n.name}
            {n.traits ? <small>{n.traits}</small> : null}
          </span>
          <select value={n.voiceId} onChange={(e) => void ta.setNpcVoice(n.npcId, e.target.value, n.name)} aria-label={`Voice for ${n.name}`}>
            {options}
          </select>
          <button type="button" className="au-chip" title="Preview" aria-label={`Preview ${n.name}'s voice`} onClick={() => void ta.preview(n.voiceId)}>
            ▶
          </button>
          {n.source === "dm" ? (
            <button type="button" className="au-link" onClick={() => void ta.setNpcVoice(n.npcId, null, n.name)} title="Back to the automatic voice">
              auto
            </button>
          ) : (
            <span className="au-badge">auto</span>
          )}
        </div>
      ))}
    </section>
  );
}
