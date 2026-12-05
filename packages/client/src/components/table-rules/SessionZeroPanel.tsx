import { useEffect, useState } from "react";
import { CONTENT_CATEGORIES, limitLabel } from "@tableforge/shared";
import { audioEngine, type Mix } from "../../audio/engine";
import { applyTextSize, readTextSize, TEXT_SIZES, type TextSize } from "../../textSize";
import { useSessionZero, type RuleOfCool, type Tone } from "./useTableRules";
import "./table-rules.css";

const TONES: { id: Tone; label: string; hint: string }[] = [
  { id: "silly", label: "Silly", hint: "slapstick, cartoon peril" },
  { id: "heroic", label: "Heroic", hint: "classic adventure" },
  { id: "gritty", label: "Gritty", hint: "wounds hurt, little is free" },
  { id: "grim", label: "Grim", hint: "dark, costly victories" },
];
const COOL: { id: RuleOfCool; label: string; hint: string }[] = [
  { id: "strict", label: "Strict RAW", hint: "only what the text says" },
  { id: "balanced", label: "Balanced", hint: "small edge effects, DC 15+" },
  { id: "generous", label: "Generous", hint: "bold ideas, DC 10+" },
];

/**
 * Session zero: the table's tone, Rule of cool, humour, AI speed, and content limits (lines & veils).
 * Everyone sees it; anyone can add a limit (anonymously); only the DM changes the dials or removes a limit.
 */
export function SessionZeroPanel(props: { campaignId: string; variant?: "panel" | "phone" }) {
  const z = useSessionZero(props.campaignId);
  const [list, setList] = useState<"lines" | "veils">("lines");
  const [custom, setCustom] = useState("");
  const s = z.settings;
  if (!s) return <section className={`panel tr-panel ${props.variant ?? "panel"}`}><h3>Session zero</h3><p className="muted">{z.err || "Loading…"}</p></section>;
  const has = (id: string) => s.lines.includes(id) || s.veils.includes(id);
  const seg = <T extends string>(opts: { id: T; label: string; hint: string }[], cur: T, onPick: (v: T) => void, label: string) => (
    <div className="tr-seg" role="radiogroup" aria-label={label}>
      {opts.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={cur === o.id} className={`tr-seg-btn${cur === o.id ? " on" : ""}`} disabled={!z.isDm} onClick={() => onPick(o.id)} title={o.hint}>
          <b>{o.label}</b>
          <small>{o.hint}</small>
        </button>
      ))}
    </div>
  );
  return (
    <section className={`panel tr-panel ${props.variant ?? "panel"}`} aria-label="Session zero">
      <header className="tr-head">
        <h3>Session zero</h3>
        {z.xcard && <span className="tr-xcard-live" title="Someone tapped the X card — the AI is steering away">✕ X card active</span>}
      </header>
      <p className="muted tr-lede">How this table plays. The AI DM and the referee follow these settings every turn.{z.isDm ? "" : " Only the DM changes the dials."}</p>

      <div className="tr-field">
        <span className="tr-label">Tone</span>
        {seg(TONES, s.tone, (tone) => z.save({ tone }), "Tone")}
      </div>
      <div className="tr-field">
        <span className="tr-label">Rule of cool</span>
        {seg(COOL, s.ruleOfCool, (ruleOfCool) => z.save({ ruleOfCool }), "Rule of cool")}
        <p className="tr-help">Creative spell uses always stay inside the spell's SRD text — never damage from a harmless spell.</p>
        <label className="tr-toggle" style={{ marginTop: 8 }}>
          <input type="checkbox" data-testid="cool-action" checked={s.coolAction !== false} disabled={!z.isDm} onChange={(e) => z.save({ coolAction: e.target.checked })} />
          <span>
            <b>Logged Rule of cool</b>
            <small>The DM may grant advantage on one roll, award Inspiration, or call a stunt check (DC 10, 15, or 20). It is written in the log and never changes hit points or spell slots.</small>
          </span>
        </label>
      </div>
      <TextSizeField />
      <SoundMixField />
      <div className="tr-row">
        <label className="tr-toggle">
          <input type="checkbox" checked={s.matureHumor} disabled={!z.isDm} onChange={(e) => z.save({ matureHumor: e.target.checked })} />
          <span>
            <b>Mature humour</b>
            <small>{s.matureHumor ? "Crude stunts can be played for bawdy laughs" : "Crude stunts work, narrated tastefully"}</small>
          </span>
        </label>
        <div className="tr-field tr-ai">
          <span className="tr-label">AI DM</span>
          <div className="tr-seg small" role="radiogroup" aria-label="AI DM">
            <button type="button" role="radio" aria-checked={true} className="tr-seg-btn on" disabled title="Tableforge uses the Smart local DM only">
              <b>Smart</b>
              <small>{z.presets?.smart ?? "local gemma — rich rulings"}</small>
            </button>
          </div>
          <p className="tr-help">Smart local DM only. Fast is no longer a table DM preset (it may still power quick NPC lines under the hood).</p>
        </div>
      </div>

      <div className="tr-field">
        <span className="tr-label">Lines &amp; veils</span>
        <p className="tr-help">
          <b>Lines</b> never appear in the story. <b>Veils</b> happen off-screen only. Anyone can add one — anonymously, no discussion needed.{z.isDm ? " Tap × to remove." : " Only the DM can remove one."}
        </p>
        <div className="tr-limits">
          {s.lines.map((v) => (
            <span key={`l${v}`} className="tr-chip line">
              <i>Line</i> {limitLabel(v)}
              {z.isDm && <button type="button" aria-label={`Remove line ${limitLabel(v)}`} onClick={() => z.removeLimit("lines", v)}>×</button>}
            </span>
          ))}
          {s.veils.map((v) => (
            <span key={`v${v}`} className="tr-chip veil">
              <i>Veil</i> {limitLabel(v)}
              {z.isDm && <button type="button" aria-label={`Remove veil ${limitLabel(v)}`} onClick={() => z.removeLimit("veils", v)}>×</button>}
            </span>
          ))}
          {!s.lines.length && !s.veils.length && <span className="muted">No limits yet.</span>}
        </div>
        <div className="tr-addas" role="radiogroup" aria-label="Add as">
          <span className="muted">Add as</span>
          {(["lines", "veils"] as const).map((l) => (
            <button key={l} type="button" role="radio" aria-checked={list === l} className={`tr-mini${list === l ? " on" : ""} ${l}`} onClick={() => setList(l)}>
              {l === "lines" ? "Line" : "Veil"}
            </button>
          ))}
        </div>
        <div className="tr-cats">
          {CONTENT_CATEGORIES.filter((c) => !has(c.id)).map((c) => (
            <button key={c.id} type="button" className="tr-cat" title={c.hint} onClick={() => z.addLimit(list, c.id)}>
              + {c.label}
            </button>
          ))}
        </div>
        <form
          className="tr-custom"
          onSubmit={(e) => {
            e.preventDefault();
            if (custom.trim()) void z.addLimit(list, custom).then(() => setCustom(""));
          }}
        >
          <input value={custom} maxLength={60} onChange={(e) => setCustom(e.target.value)} placeholder={`Something else (as a ${list === "lines" ? "line" : "veil"})`} aria-label="Custom limit" />
          <button type="submit" className="secondary" disabled={!custom.trim()}>
            Add
          </button>
        </form>
      </div>
      <p className="tr-help tr-xhelp">✕ <b>X card:</b> tap the ✕ at the top of your phone any time. The AI quietly moves the scene on — nobody asks who or why.</p>
      {z.err && <p className="error">{z.err}</p>}
    </section>
  );
}

function SoundMixField() {
  const [mix, setMix] = useState<Mix>(() => audioEngine().mix);
  useEffect(() => audioEngine().subscribe(() => setMix({ ...audioEngine().mix })), []);
  const set = (patch: Partial<Mix>) => audioEngine().setMix(patch);
  return (
    <div className="tr-field" data-testid="sound-mix">
      <span className="tr-label">Sound</span>
      {(["master", "music", "sfx"] as const).map((k) => (
        <label key={k} className="tr-toggle">
          <span>{k === "sfx" ? "Effects" : k === "music" ? "Music" : "Master"}</span>
          <input type="range" min={0} max={1} step={0.05} value={mix[k]} aria-label={`${k} volume`} onChange={(e) => set({ [k]: Number(e.target.value) })} />
        </label>
      ))}
      <label className="tr-toggle">
        <input type="checkbox" checked={mix.muted} onChange={(e) => set({ muted: e.target.checked })} />
        <span>Mute</span>
      </label>
    </div>
  );
}

function TextSizeField() {
  const [pct, setPct] = useState<TextSize>(readTextSize);
  return (
    <div className="tr-field" data-testid="text-size">
      <span className="tr-label">Text size</span>
      <div className="tr-seg" role="radiogroup" aria-label="Text size">
        {TEXT_SIZES.map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={pct === n}
            className={`tr-seg-btn${pct === n ? " on" : ""}`}
            onClick={() => {
              applyTextSize(n);
              setPct(n);
            }}
          >
            <b>{n}%</b>
          </button>
        ))}
      </div>
      <p className="tr-help">This screen only. 100, 115, or 130 percent.</p>
    </div>
  );
}
