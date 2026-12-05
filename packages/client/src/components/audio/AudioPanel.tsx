import { useState } from "react";
import { AMBIENCE_LOOPS, MOOD_TRACKS, SCENE_MOODS, SFX_LABELS, SFX_PALETTE, type AmbienceLoopId, type SceneMood, type SfxId } from "@tableforge/shared";
import type { TableAudio } from "../../audio/useTableAudio";
import type { Mix } from "../../audio/engine";
import { ttsStatusLine } from "./status";
import { quickSoundModel } from "./quickSound";
import "./audio.css";

const SLIDERS: Array<[keyof Mix, string]> = [
  ["master", "Master"],
  ["ambience", "Ambience"],
  ["music", "Music"],
  ["voice", "Voices"],
  ["sfx", "Effects"],
];

export function MoodChips(props: { ta: TableAudio; disabled?: boolean }) {
  const { ta } = props;
  const cur = ta.audio.mood;
  return (
    <div className="au-moods" role="radiogroup" aria-label="Scene mood">
      {[...SCENE_MOODS, null].map((m) => (
        <button
          key={m ?? "silence"}
          type="button"
          role="radio"
          aria-checked={cur === m}
          className={`au-mood${cur === m ? " on" : ""}`}
          disabled={props.disabled || !ta.isDm}
          onClick={() => {
            void ta.unlock();
            void ta.setMood(m as SceneMood | null);
          }}
        >
          {m ? MOOD_TRACKS[m].label : "Silence"}
        </button>
      ))}
    </div>
  );
}

/** "Enable sound" — browsers block audio until someone taps the page. */
/** Header control. The label is the saved on/off state. The first tap unlocks the browser; a later tap mutes. */
export function PlayerSoundButton(props: { ta: TableAudio }) {
  const { ta } = props;
  const on = ta.device.ambience && ta.device.sfx;
  return (
    <button
      type="button"
      className={`ps-menu-btn secondary ${on ? "ps-sound-on" : "ps-sound-off"}`}
      data-testid="player-sound"
      data-sound={on ? "on" : "off"}
      aria-pressed={on}
      aria-label={on ? "Sound on" : "Sound off"}
      title={on ? "Sound is on" : "Sound is off"}
      onClick={() => {
        if (!on) {
          ta.setDevice({ narration: true, ambience: true, sfx: true });
          void ta.unlock();
          return;
        }
        if (!ta.unlocked) {
          void ta.unlock();
          return;
        }
        ta.setDevice({ narration: false, ambience: false, sfx: false });
      }}
    >
      {on ? "Sound on" : "Sound off"}
    </button>
  );
}

export function SoundGate(props: { ta: TableAudio; label?: string }) {
  const { ta } = props;
  if (!ta.wantsSound || ta.unlocked) return null;
  if (!ta.supported) return <p className="au-note warn">This browser can't play table audio.</p>;
  return (
    <button type="button" className="au-gate" onClick={() => void ta.unlock()}>
      🔊 {props.label ?? "Enable sound on this screen"}
    </button>
  );
}

export function AudioPanel(props: { ta: TableAudio; variant?: "tv" | "full" | "phone"; onClose?: () => void }) {
  const { ta } = props;
  const v = props.variant ?? "full";
  const line = ttsStatusLine(ta.status, ta);
  const moodLabel = ta.audio.mood ? MOOD_TRACKS[ta.audio.mood].label : "Silence";
  return (
    <section className={`au-panel au-${v}`} aria-label="Sound">
      <div className="au-head">
        <h3>Sound</h3>
        <span className="au-now" aria-live="polite">
          Scene: <b>{moodLabel}</b>
          {ta.audio.moodBy ? <small> · set by {ta.audio.moodBy === "ai" ? "AI DM" : "DM"}</small> : null}
        </span>
        <button type="button" className={`au-mute${ta.mix.muted ? " on" : ""}`} aria-pressed={ta.mix.muted} onClick={() => ta.setMix({ muted: !ta.mix.muted })}>
          {ta.mix.muted ? "🔇 Muted" : "🔊 Mute"}
        </button>
        {props.onClose && (
          <button type="button" className="au-x" aria-label="Close sound panel" onClick={props.onClose}>
            ×
          </button>
        )}
      </div>
      <SoundGate ta={ta} />
      {ta.narrator.speaking && ta.narrator.current && (
        <p className="au-speaking" aria-live="polite">
          <span className="au-wave" aria-hidden /> {ta.narrator.current.name} speaking
          <button type="button" className="au-link" onClick={ta.stopSpeaking}>
            Stop
          </button>
        </p>
      )}
      {ta.isDm ? <MoodChips ta={ta} /> : null}
      <details className="au-credits">
        <summary>Music credits</summary>
        <p>
          Scene music and ambience are CC0: tavern by yd, dungeon ambience by JaggedStone and yd, exploration by TinyWorlds, combat by MintoDog, boss by skrjablin, campfire by PagDev, rain by Ylmir. Effects by Kenney (CC0) and this project. Full list in ASSETS-LICENSES.md.
        </p>
      </details>
      <div className="au-sliders">
        {SLIDERS.map(([k, label]) => (
          <label key={k} className="au-slider">
            <span>{label}</span>
            <input type="range" min={0} max={1} step={0.05} value={ta.mix[k] as number} onChange={(e) => ta.setMix({ [k]: Number(e.target.value) } as Partial<Mix>)} aria-label={`${label} volume`} />
          </label>
        ))}
      </div>
      <fieldset className="au-device">
        <legend>On this device</legend>
        <label className="check-row" data-testid="dm-voice-toggle">
          <input type="checkbox" checked={ta.device.narration} onChange={(e) => ta.setDevice({ narration: e.target.checked })} />
          <span>Read the DM &amp; NPCs aloud (local, offline)</span>
        </label>
        <label className="check-row">
          <input type="checkbox" checked={ta.device.ambience} onChange={(e) => ta.setDevice({ ambience: e.target.checked })} />
          <span>Ambience &amp; music</span>
        </label>
        <label className="check-row">
          <input type="checkbox" checked={ta.device.sfx} onChange={(e) => ta.setDevice({ sfx: e.target.checked })} />
          <span>Dice, spells, hits and other effects</span>
        </label>
      </fieldset>
      {ta.isDm && v !== "phone" && (
        <>
          <div className="au-sfx" aria-label="Ambience loops">
            {(Object.keys(AMBIENCE_LOOPS) as AmbienceLoopId[]).map((id) => (
              <button
                key={id}
                type="button"
                className={`au-chip${ta.audio.overlay === id ? " on" : ""}`}
                onClick={() => void ta.setOverlay(ta.audio.overlay === id ? null : id)}
              >
                {AMBIENCE_LOOPS[id].label}
              </button>
            ))}
          </div>
          <div className="au-sfx" aria-label="Play a sound effect on the table">
            {SFX_PALETTE.map((s) => (
              <button key={s} type="button" className="au-chip" onClick={() => void ta.triggerSfx(s)}>
                {SFX_LABELS[s]}
              </button>
            ))}
          </div>
        </>
      )}
      {v !== "phone" && (
        <p className="au-note">
          Add your own sounds by dropping <code>.ogg</code> files into <code>~/.local/share/tableforge/audio/custom/sfx/</code> (or <code>ambience/</code>, <code>music/</code>) named like <code>trap.ogg</code>. They stay on this computer and play instead of the built-in ones.
        </p>
      )}
      <p className={`au-note ${line.tone}`}>{line.text}</p>
      {ta.narrator.error && <p className="au-note warn">{ta.narrator.error}</p>}
      {ta.engineError && <p className="au-note warn">{ta.engineError}</p>}
    </section>
  );
}

/** Table screen: a small sound button bottom-left that opens the full panel. */
export function AudioDock(props: { ta: TableAudio }) {
  const { ta } = props;
  const [open, setOpen] = useState(false);
  const mood = ta.audio.mood ? MOOD_TRACKS[ta.audio.mood].label : "Silence";
  return (
    <div className="au-dock">
      {open && <AudioPanel ta={ta} variant="tv" onClose={() => setOpen(false)} />}
      <div className="au-dock-bar">
        <SoundGate ta={ta} label="Enable table sound" />
        <button type="button" className="au-dock-btn" aria-expanded={open} aria-label="Sound settings" onClick={() => setOpen((o) => !o)}>
          {ta.mix.muted ? "🔇" : "🔊"} {mood}
          {ta.narrator.speaking && ta.narrator.current ? ` · ${ta.narrator.current.name} speaking` : ""}
        </button>
      </div>
    </div>
  );
}

/** DM Battle view: change the mood, fire a sound effect, or toggle an ambience loop without opening Tools. One compact row. */
export function DmQuickSound(props: { ta: TableAudio }) {
  const { ta } = props;
  const m = quickSoundModel({ mood: ta.audio.mood, overlay: ta.audio.overlay as AmbienceLoopId | null });
  const loop = m.loops.find((l) => l.on)?.id ?? "";
  return (
    <div className="dm-quick-sound" data-testid="dm-quick-sound" role="toolbar" aria-label="Quick sound">
      <SoundGate ta={ta} label="Enable sound" />
      <select aria-label="Mood music" title="Mood music" className="dm-quick-sel" data-testid="dm-quick-mood" value={ta.audio.mood ?? ""} onChange={(e) => void ta.setMood((e.target.value || null) as SceneMood | null)}>
        {m.moods.map((x) => (
          <option key={x.id ?? "silence"} value={x.id ?? ""}>
            ♪ {x.label}
          </option>
        ))}
      </select>
      <select
        aria-label="Play a sound effect"
        title="Play a sound effect on the table"
        className="dm-quick-sel"
        data-testid="dm-quick-sfx"
        value=""
        onChange={(e) => {
          const id = e.target.value as SfxId;
          if (id) void ta.triggerSfx(id);
        }}
      >
        <option value="">🔊 Sound…</option>
        {SFX_PALETTE.map((id) => (
          <option key={id} value={id}>
            {SFX_LABELS[id]}
          </option>
        ))}
      </select>
      {m.sfx.slice(0, 2).map((s) => (
        <button key={s.id} type="button" className="au-chip" data-testid={`dm-quick-sfx-${s.id}`} onClick={() => void ta.triggerSfx(s.id)}>
          {s.label}
        </button>
      ))}
      <select aria-label="Ambience loop" title="Ambience loop" className="dm-quick-sel" data-testid="dm-quick-loop" value={loop} onChange={(e) => void ta.setOverlay((e.target.value || null) as AmbienceLoopId | null)}>
        <option value="">≈ No loop</option>
        {m.loops.map((l) => (
          <option key={l.id} value={l.id}>
            ≈ {l.label}
          </option>
        ))}
      </select>
    </div>
  );
}
