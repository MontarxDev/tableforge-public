import { useEffect, useState } from "react";
import { resolvePortraitUrl, type TutorialState } from "@tableforge/shared";
import { useRuleHelp } from "../rules/RuleHelp";
import { CoachMark } from "./CoachMark";
import type { TutorialView } from "./useTutorial";
import { markHeroMade } from "../../hasHero";
import "./tutorial.css";

type Tut = { view: TutorialView | null; signal: (what: string, extra?: Record<string, unknown>) => Promise<void>; pick: (id: string) => Promise<any> };

/** Which element the coach mark points at right now (the fight changes as the turn goes on). */
const COACH_TIPS: Record<string, string> = {
  pick: "Tap a hero to sit down.",
  sheet: "Open Sheet to see your abilities and HP.",
  check: "Tap Athletics and beat a 10.",
  talk: "Type to Hesk in the box below.",
  spell: "Open Spells and cast Light, or tap Continue.",
  rest: "Open Sheet → Rest to spend a Hit Die.",
  loot: "Claim something from the loot pile.",
  handout: "The note is in Journal → Handouts.",
};

export function coachFor(view: TutorialView, opts: { caster: boolean }): { id: string; anchors: string[]; text: string } | null {
  const s: TutorialState = view.state;
  const info = view.steps.find((x) => x.id === s.step);
  if (!info || s.step === "done") return null;
  if (s.step === "fight") {
    const f = s.fight;
    if (f?.awaiting === "damage") return { id: "fight:damage", anchors: ["attacks", "nav-sheet"], text: "A hit! Now tap Damage next to the same weapon." };
    if (f && f.attacks > 0) return { id: "fight:end", anchors: ["end-turn", "nav-map"], text: "That's your action. Press End turn on the map." };
    // Casters hit far harder with a cantrip or Magic Missile than with a dagger; say so, or a wizard's fight drags on.
    if (opts.caster) return { id: "fight:attack", anchors: ["attacks", "nav-sheet"], text: "Your turn: tap Attack beside your weapon, or open Spells and cast Fire Bolt or Magic Missile for more damage." };
    return { id: "fight:attack", anchors: ["attacks", "nav-sheet"], text: "Your turn: tap Attack beside your weapon." };
  }
  if (s.step === "spell" && !opts.caster) return { id: "spell:none", anchors: ["tutorial-continue"], text: "No spells? Tap Continue." };
  return { id: s.step, anchors: info.coach, text: COACH_TIPS[s.step] ?? info.goal };
}

/** Progress card for the guided first session (phone Story/Sheet tabs and the desktop view). */
export function TutorialCard(props: { tut: Tut; variant: "phone" | "full"; caster: boolean; userId: string | null; onNav?: (tab: string) => void }) {
  const v = props.tut.view;
  const help = useRuleHelp();
  const [busy, setBusy] = useState(false);
  // Start expanded so the current step's goal and CTA are visible; re-open when the step changes.
  const [phoneOpen, setPhoneOpen] = useState(true);
  const step = v?.state.step;
  useEffect(() => {
    if (step && step !== "pick") setPhoneOpen(true);
  }, [step]);
  if (!v || v.state.step === "pick") return null;
  const s = v.state;
  const idx = Math.max(0, v.steps.findIndex((x) => x.id === s.step));
  const info = v.steps[idx];
  const total = v.steps.length - 1;
  const coach = coachFor(v, { caster: props.caster });
  const act = async (what: string, extra?: Record<string, unknown>) => {
    setBusy(true);
    try {
      await props.tut.signal(what, extra);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
    <section className={`tut-card ${props.variant}${s.step === "done" ? " done" : ""}${props.variant === "phone" && !phoneOpen ? " compact" : ""}`} aria-label="Tutorial" data-coach="tutorial-card">
      {props.variant === "phone" && (
        <button type="button" className="tut-compact-line" data-testid="tut-compact" onClick={() => setPhoneOpen((o) => !o)} aria-expanded={phoneOpen}>
          Step {idx}/{total} · {info.title} {phoneOpen ? "▾" : "▸"}
        </button>
      )}
      <header>
        <span className="tut-lantern" aria-hidden>
          <svg viewBox="0 0 24 24" width="22" height="22">
            <path d="M9 3h6M12 3v2M7.5 8h9l-1 10h-7z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
            <path d="M12 10.5c1.4 1.5 1.6 2.7.9 3.8-.5.8-1.6.8-2 0-.5-1 .1-2.4 1.1-3.8z" fill="currentColor" />
            <path d="M8 21h8" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </span>
        <div className="tut-head">
          <small>Tutorial · {s.step === "done" ? "complete" : `step ${idx} of ${total}`}</small>
          <b>{info.title}</b>
        </div>
        <ol className="tut-dots" aria-label="Progress">
          {v.steps.slice(1).map((x, i) => (
            <li key={x.id} className={i + 1 < idx || s.step === "done" ? "on" : i + 1 === idx ? "cur" : ""} title={x.title} />
          ))}
        </ol>
      </header>
      <p className="tut-goal">{info.goal}</p>
      <div className="tut-actions">
        {s.step === "sheet" && props.onNav && (
          <button type="button" data-coach="tutorial-sheet" onClick={() => (props.onNav!("sheet"), void act("sheet_opened"))} disabled={busy}>
            Open my Sheet
          </button>
        )}
        {s.step === "sheet" && !props.onNav && (
          <button type="button" data-coach="tutorial-sheet" onClick={() => void act("sheet_opened")} disabled={busy}>
            I've looked at my sheet
          </button>
        )}
        {s.step === "spell" && props.caster && props.onNav && (
          <button type="button" data-coach="tutorial-spells" onClick={() => props.onNav!("spells")}>
            Open Spells
          </button>
        )}
        {s.step === "spell" && !props.caster && (
          <button type="button" data-coach="tutorial-continue" onClick={() => void act("spellbook_opened", { caster: false })} disabled={busy}>
            Continue
          </button>
        )}
        {s.step === "talk" && props.onNav && (
          <button type="button" className="secondary" onClick={() => props.onNav!("story")}>
            Go to Story
          </button>
        )}
        {s.step === "fight" && props.onNav && (
          <button type="button" className="secondary" onClick={() => props.onNav!("map")}>
            Show the map
          </button>
        )}
        {s.step === "done" ? (
          <button type="button" onClick={() => (window.location.href = "/")}>
            Start your own campaign
          </button>
        ) : (
          <button type="button" className="tut-skip secondary" onClick={() => void act("skip")} disabled={busy}>
            Skip step
          </button>
        )}
        {info.help && help && (
          <button type="button" className="tut-help secondary" onClick={() => help.open({ kind: "rule", key: info.help!, label: info.help! })}>
            Rules help: {info.help}
          </button>
        )}
      </div>
    </section>
    {coach && <CoachMark key={coach.id} tipId={`tut:${coach.id}`} anchors={coach.anchors} text={coach.text} title={info.title} userId={props.userId} />}
    </>
  );
}

/** "Pick a hero": the four ready-made SRD characters (existing portrait art). */
export function PregenPicker(props: { tut: Tut; onPicked: (ch: any) => void }) {
  const v = props.tut.view;
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  if (!v) return null;
  return (
    <section className="tut-pick" aria-label="Pick a hero" data-coach="pregens">
      <h2>{v.title}</h2>
      <p className="tut-lede">A 15-minute first adventure. Pick a ready-made hero; the game teaches you as you go. No rules homework.</p>
      <div className="tut-pregens">
        {v.pregens.map((p) => (
          <button
            key={p.id}
            type="button"
            className="tut-pregen"
            disabled={Boolean(p.takenBy) || busy !== null}
            onClick={async () => {
              setBusy(p.id);
              setErr("");
              try {
                const ch = await props.tut.pick(p.id);
                markHeroMade();
                props.onPicked(ch);
              } catch (e: any) {
                setErr(e.message);
              } finally {
                setBusy(null);
              }
            }}
          >
            <img src={resolvePortraitUrl({ speciesSlug: p.speciesSlug, classSlug: p.classSlug })} alt="" loading="lazy" />
            <span className="tut-pg-main">
              <b>{p.name}</b>
              <small>{p.role}</small>
              <span>{p.blurb}</span>
            </span>
            <em>{p.takenBy ? "Taken" : busy === p.id ? "Getting ready…" : p.caster ? "Casts spells" : "Steel & wits"}</em>
          </button>
        ))}
      </div>
      {err && <p className="error">{err}</p>}
    </section>
  );
}

/** Table screen (TV): what the table is learning right now, plus a dismissable tip. */
export function TutorialTv(props: { tut: Tut; userId: string | null }) {
  const v = props.tut.view;
  if (!v) return null;
  const s = v.state;
  const idx = Math.max(0, v.steps.findIndex((x) => x.id === s.step));
  const info = v.steps[idx];
  return (
    <aside className="tut-tv" aria-label="Tutorial" data-coach="tv-tutorial">
      <small>Tutorial · {s.step === "done" ? "complete" : s.step === "pick" ? "pick your heroes" : `step ${idx} of ${v.steps.length - 1}`}</small>
      <b>{info.title}</b>
      <p>{info.goal}</p>
      <ol className="tut-dots" aria-hidden>
        {v.steps.slice(1).map((x, i) => (
          <li key={x.id} className={i + 1 < idx || s.step === "done" ? "on" : i + 1 === idx ? "cur" : ""} />
        ))}
      </ol>
    </aside>
  );
}
