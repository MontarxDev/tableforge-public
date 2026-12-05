import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ABILITIES, ALL_SKILLS, MAGIC_INITIATE_ABILITIES, MAGIC_INITIATE_LIST_OPTIONS, abilityMod, featSubSpec, normalizeSpellbook, type Ability, type FeatSubChoice, type SpellbookState } from "@tableforge/shared";
import { api } from "../../api";
import { RichText } from "../rules/RuleHelp";
import { diceBus, throwFromRoll } from "../../dice3d/bus";
import { SpellPicker } from "../spellbook/SpellPicker";
import { useSpells } from "../spellbook/spellData";
import "../spellbook/spellbook.css";
import "./growth.css";

const AB_NAME: Record<string, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
const fmt = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type View = any;
type Step = "class" | "hp" | "features" | "subclass" | "asi" | "style" | "expertise" | "skill" | "spells" | "review";
const STEP_LABEL: Record<Step, string> = { class: "Class", hp: "Hit Points", features: "Features", subclass: "Subclass", asi: "Improvement", style: "Fighting Style", expertise: "Expertise", skill: "Skill", spells: "Spells", review: "Confirm" };
const STEP_BLURB: Record<Step, string> = {
  class: "Choose which class gains this level",
  hp: "Hit points for this level",
  features: "What this level grants",
  subclass: "Pick your path",
  asi: "Raise two scores, or take a feat",
  style: "Choose a fighting style",
  expertise: "Double your proficiency",
  skill: "Learn a new skill",
  spells: "Add or prepare spells",
  review: "Confirm and rise",
};

/** Guided level-up (SRD 5.2.1 / 5.1): class (multiclass), HP roll or average, features, subclass, ASI/feat, spells. */
export function LevelUpWizard(props: { open: boolean; onClose: () => void; characterId: string; catalogId: string; sessionId?: string | null; onDone?: (out: { sheet: any; gain: number; line: string }) => void; initialView?: View }) {
  const [classSlug, setClassSlug] = useState<string>(props.initialView?.plan.classSlug ?? "");
  const [view, setView] = useState<View | null>(props.initialView ?? null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Step>("hp");
  // Start on the fixed average so Next is never a dead end; rolling stays one tap away (or is forced by an earlier roll).
  const [hpMethod, setHpMethod] = useState<"average" | "roll" | null>("average");
  const [rolling, setRolling] = useState(false);
  const [subclass, setSubclass] = useState<string | null>(null);
  const [asiMode, setAsiMode] = useState<"asi" | "feat">("asi");
  const [plus, setPlus] = useState<Partial<Record<Ability, number>>>({});
  const [feat, setFeat] = useState<string>("");
  const [featAbility, setFeatAbility] = useState<Ability | null>(null);
  const [featSub, setFeatSub] = useState<FeatSubChoice>({});
  const [featQ, setFeatQ] = useState("");
  const [style, setStyle] = useState<string | null>(null);
  const [expertise, setExpertise] = useState<string[]>([]);
  const [skill, setSkill] = useState<string | null>(null);
  const [book, setBook] = useState<SpellbookState | null>(props.initialView?.spells ? normalizeSpellbook(props.initialView.spells.state) : null);
  const { spells } = useSpells(props.catalogId);

  const load = useCallback(
    async (cls?: string) => {
      setErr("");
      try {
        const v = await api<View>(`/api/characters/${props.characterId}/level-up${cls ? `?class=${encodeURIComponent(cls)}` : ""}`);
        setView(v);
        setClassSlug(v.plan.classSlug);
        setBook(v.spells ? normalizeSpellbook(v.spells.state) : null);
        if (v.pendingRoll) setHpMethod("roll");
      } catch (e: any) {
        setErr(e.message);
      }
    },
    [props.characterId],
  );
  useEffect(() => {
    if (!props.open) return;
    setStep("class");
    setHpMethod("average");
    setSubclass(null);
    setPlus({});
    setFeat("");
    setFeatAbility(null);
    setFeatSub({});
    setStyle(null);
    setExpertise([]);
    setSkill(null);
    if (props.initialView) {
      setView(props.initialView);
      setClassSlug(props.initialView.plan.classSlug);
      setBook(props.initialView.spells ? normalizeSpellbook(props.initialView.spells.state) : null);
      if (props.initialView.pendingRoll) setHpMethod("roll");
      return;
    }
    void load();
  }, [props.open, load, props.initialView]);
  useEffect(() => {
    if (!props.open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [props.open, props.onClose]);

  const plan = view?.plan;
  const multiclassable = (view?.classOptions ?? []).length > 1;
  const steps: Step[] = useMemo(() => {
    if (!plan) return [];
    const s: Step[] = [];
    if (multiclassable) s.push("class");
    s.push("hp", "features");
    if (plan.subclass.required) s.push("subclass");
    if (plan.asi) s.push("asi");
    if (plan.fightingStyle) s.push("style");
    if (plan.expertise) s.push("expertise");
    if (plan.multiclassSkill) s.push("skill");
    if (view?.spells?.changed && view.spells.after?.hasSpells) s.push("spells");
    s.push("review");
    return s;
  }, [plan, multiclassable, view]);
  useEffect(() => {
    if (steps.length && !steps.includes(step)) setStep(steps[0]);
  }, [steps, step]);
  useEffect(() => {
    document.querySelector(".lu-steps li.on")?.scrollIntoView?.({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [step]);

  const featInfo = (view?.feats ?? []).find((f: any) => f.slug === feat);
  const subSpec = feat ? featSubSpec(feat) : null;

  async function rollHp() {
    if (!plan) return;
    setRolling(true);
    setErr("");
    try {
      const out = await api<any>(`/api/characters/${props.characterId}/level-up/roll`, { method: "POST", body: JSON.stringify({ classSlug: plan.classSlug, sessionId: props.sessionId }) });
      if (out.event) {
        const t = throwFromRoll(out.event.id, out.event.payload);
        if (t) diceBus.throw(t);
      }
      await new Promise<void>((r) => diceBus.afterLanding(() => r()));
      setView((v: View) => ({ ...v, pendingRoll: out.roll }));
      setHpMethod("roll");
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setRolling(false);
    }
  }

  function choices() {
    const c: any = { classSlug, hp: { method: hpMethod ?? "average" } };
    if (plan?.subclass.required) c.subclassSlug = subclass;
    if (plan?.asi) c.asi = asiMode === "asi" ? { mode: "asi", plus } : { mode: "feat", feat, ability: featAbility, sub: subSpec ? featSub : undefined };
    if (plan?.fightingStyle) c.fightingStyle = style;
    if (plan?.expertise) c.expertise = expertise;
    if (plan?.multiclassSkill) c.skill = skill;
    if (book && steps.includes("spells")) c.spellbook = { cantrips: book.cantrips, known: book.known, prepared: book.prepared, picks: book.picks, options: book.options };
    c.sessionId = props.sessionId;
    return c;
  }

  const stepOk = (s: Step): string | null => {
    if (!plan) return "Loading";
    if (s === "class") return plan.prereqs.ok ? null : `Needs ${plan.prereqs.missing.join(", ")}`;
    if (s === "hp") return hpMethod ? null : "Roll or take the average";
    if (s === "subclass") return subclass ? null : "Choose a subclass";
    if (s === "asi") {
      if (asiMode === "asi") {
        const sum = Object.values(plus).reduce((n, v) => n + Number(v || 0), 0);
        return sum === 2 ? null : `Spend ${2 - sum} more point${2 - sum === 1 ? "" : "s"}`;
      }
      if (!feat) return "Choose a feat";
      if (featInfo?.abilityOptions?.length && !featAbility) return "Choose the ability it increases";
      if (subSpec?.list && !featSub.list) return "Choose a spell list";
      if (subSpec?.ability && !featSub.ability) return "Choose a spellcasting ability";
      if (subSpec?.skills && (featSub.skills ?? []).length !== subSpec.skills) return `Choose ${subSpec.skills} skills`;
      return null;
    }
    if (s === "style") return style ? null : "Choose a Fighting Style";
    if (s === "expertise") return expertise.length === Math.min(plan.expertise.count, plan.expertise.options.length) ? null : `Choose ${plan.expertise.count} skills`;
    if (s === "skill") return skill ? null : "Choose a skill";
    return null;
  };

  const rec = view?.recommend as { choices?: any; reasons?: Record<string, string> } | undefined;
  const recChoices = rec?.choices;
  const recReasons = rec?.reasons ?? {};
  function applyRecommended() {
    if (!recChoices) return;
    setHpMethod("average");
    if (recChoices.subclassSlug) setSubclass(recChoices.subclassSlug);
    if (recChoices.asi?.mode === "asi") {
      setAsiMode("asi");
      setPlus(recChoices.asi.plus ?? {});
    }
    if (recChoices.fightingStyle) setStyle(recChoices.fightingStyle);
    if (recChoices.expertise) setExpertise(recChoices.expertise);
    if (recChoices.skill) setSkill(recChoices.skill);
    const review = steps.includes("review") ? "review" : steps[steps.length - 1];
    if (review) setStep(review);
  }

  async function confirm() {
    setBusy(true);
    setErr("");
    try {
      const out = await api<any>(`/api/characters/${props.characterId}/level-up/complete`, { method: "POST", body: JSON.stringify(choices()) });
      props.onDone?.(out);
      props.onClose();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!props.open) return null;
  const idx = steps.indexOf(step);
  const blocker = stepOk(step);
  const sheetAbilities: Record<string, number> = view?.abilities ?? {};
  const hpGain = plan ? Math.max(1, (hpMethod === "roll" && view?.pendingRoll ? view.pendingRoll.value : plan.hpAverage) + plan.conMod) + plan.bonusHpPerLevel : 0;

  const sheet = (
    <div className="sb-overlay lu-overlay lu-ceremony" role="dialog" aria-modal="true" aria-label="Level up" onClick={props.onClose}>
      <div className="sb-sheet lu-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sb-grabber" aria-hidden />
        <button type="button" className="sb-close secondary" onClick={props.onClose} aria-label="Close level up">
          ✕
        </button>
        <header className="lu-head">
          <h1 className="lu-title">Level Up</h1>
          <p className="lu-sub">
            {view ? `${view.name} → level ${plan?.toLevel ?? ""}` : "Gathering your story…"}
            {plan ? ` · ${plan.isNewClass && plan.fromLevel > 0 ? `First level of ${plan.className}` : `${plan.className} ${plan.classLevel}`}` : ""}
            {plan && (view.classes.length > 1 || plan.isNewClass) ? ` · ${[...view.classes.filter((c: any) => c.slug !== plan.classSlug).map((c: any) => `${cap(c.slug)} ${c.level}`), `${plan.className} ${plan.classLevel}`].join(" / ")}` : ""}
            {view?.pendingLevels > 1 ? ` · ${view.pendingLevels} levels waiting` : ""}
          </p>
        </header>

        {!view && !err && <div className="lu-loading">Consulting the tomes…</div>}
        {plan && (
          <div className="lu-ceremony-grid">
            <aside className="lu-ladder">
              {steps.length > 1 && (
                <ol className="lu-steps" aria-label="Steps">
                  {steps.map((s, i) => (
                    <li key={s} className={s === step ? "on" : i < idx ? "done" : ""}>
                      <button type="button" onClick={() => i <= idx && setStep(s)} disabled={i > idx} aria-current={s === step ? "step" : undefined}>
                        <i>{i + 1}</i>
                        <span>{STEP_LABEL[s]}</span>
                      </button>
                      {s === step && <span className="lu-step-blurb">{STEP_BLURB[s]}</span>}
                    </li>
                  ))}
                </ol>
              )}
              <div className="lu-you-gain">
                <h3>You gain</h3>
                <ul>
                  <li>+{hpGain} hit points</li>
                  {plan.proficiencyBonusUp && <li>Proficiency bonus +{plan.proficiencyBonus}</li>}
                  {(plan.features ?? []).map((f: any) => (
                    <li key={f.name}>{f.name}</li>
                  ))}
                  {(plan.features ?? []).length === 0 && !plan.proficiencyBonusUp && <li>Your hit points and spells still grow</li>}
                </ul>
              </div>
            </aside>
            <div className="lu-hero-stage">
              <div className="lu-hero-frame">
                {(view.portraitUrl || view.sheet?.portraitUrl || view.portrait) ? (
                  <img src={view.portraitUrl || view.sheet?.portraitUrl || view.portrait} alt="" />
                ) : (
                  <span className="lu-hero-initial" aria-hidden>{String(view.name || "?").trim().charAt(0).toUpperCase()}</span>
                )}
              </div>
              <div className="lu-nameplate">
                <strong>{view.name}</strong>
                <span>{plan.className} · Level {plan.toLevel}</span>
              </div>
            </div>
          <section className="lu-body" key={step}>
            {step === "class" && (
              <div className="lu-grid">
                {view.classOptions.map((o: any) => (
                  <button
                    key={o.slug}
                    type="button"
                    className={`lu-card ${o.slug === classSlug ? "picked" : ""}`}
                    disabled={!o.ok || (view.pendingRoll && view.pendingRoll.classSlug !== o.slug)}
                    onClick={() => void load(o.slug)}
                    aria-pressed={o.slug === classSlug}
                  >
                    <strong>{o.name}</strong>
                    <small>
                      d{o.hitDie} · {o.current ? `level ${o.current} → ${o.current + 1}` : "multiclass"}
                      {o.primaryAbilityText ? ` · ${o.primaryAbilityText}` : o.primaryAbility?.length ? ` · ${o.primaryAbility.join(", ")}` : ""}
                    </small>
                    {!o.ok && <em className="lu-warn">Needs {o.missing.join(", ")}</em>}
                  </button>
                ))}
                {view.pendingRoll && <p className="muted lu-note">Your Hit Die was rolled as {cap(view.pendingRoll.classSlug)} — this level stays in that class.</p>}
              </div>
            )}

            {step === "hp" && (
              <div className="lu-hp">
                <div className="lu-hp-die" aria-hidden>
                  d{plan.hitDie}
                </div>
                <p>
                  Gain one {plan.className} Hit Die. Roll it or take the fixed {plan.hpAverage}, then add your Constitution modifier ({fmt(plan.conMod)})
                  {plan.bonusHpPerLevel ? ` and Dwarven Toughness (+${plan.bonusHpPerLevel})` : ""}.
                </p>
                <div className="lu-hp-choices">
                  <button type="button" className={`lu-choice ${hpMethod === "average" ? "picked" : ""}`} disabled={Boolean(view.pendingRoll)} onClick={() => setHpMethod("average")}>
                    <strong>Take {plan.hpAverage}{recChoices?.hp?.method === "average" && <span className="lu-rec">Recommended</span>}</strong>
                    <small>Safe and steady</small>
                    {recReasons.hp && <em className="lu-rec-why">{recReasons.hp}</em>}
                  </button>
                  <button type="button" className={`lu-choice ${hpMethod === "roll" ? "picked" : ""}`} disabled={rolling} onClick={() => (view.pendingRoll ? setHpMethod("roll") : void rollHp())}>
                    <strong>{view.pendingRoll ? `Rolled ${view.pendingRoll.value}` : rolling ? "Rolling…" : `Roll 1d${plan.hitDie}`}</strong>
                    <small>{view.pendingRoll ? "The dice have spoken" : "Trust the dice (one roll, no take-backs)"}</small>
                  </button>
                </div>
                {hpMethod && (
                  <p className="lu-total">
                    +{hpGain} HP <span className="muted">· proficiency bonus {plan.proficiencyBonusUp ? <b>rises to +{plan.proficiencyBonus}</b> : `+${plan.proficiencyBonus}`}</span>
                  </p>
                )}
              </div>
            )}

            {step === "features" && (
              <div className="lu-features">
                {plan.proficiencyBonusUp && <div className="lu-pill">Proficiency bonus +{plan.proficiencyBonus}</div>}
                {plan.multiclassGains.length > 0 && (
                  <div className="lu-feature">
                    <h4>Multiclass proficiencies</h4>
                    <p>{plan.multiclassGains.join(" · ")}</p>
                  </div>
                )}
                {plan.features.length === 0 && <p className="muted">No new class features this level — but your hit points and spells still grow.</p>}
                {plan.features.map((f: any) => (
                  <details key={`${f.source}-${f.name}`} className="lu-feature" open={plan.features.length <= 3}>
                    <summary>
                      <h4>{f.name}</h4>
                      <small>{f.source}</small>
                    </summary>
                    <p><RichText text={f.text} maxPerKey={8} /></p>
                  </details>
                ))}
                {plan.notes.map((n: string) => (
                  <p key={n} className="muted lu-note">
                    <RichText text={n} maxPerKey={8} />
                  </p>
                ))}
              </div>
            )}

            {step === "subclass" && (
              <div className="lu-grid lu-grid-wide">
                {plan.subclass.options.map((o: any) => (
                  <button key={o.slug} type="button" className={`lu-card ${subclass === o.slug ? "picked" : ""}`} onClick={() => setSubclass(o.slug)} aria-pressed={subclass === o.slug}>
                    <strong>{o.name}{recChoices?.subclassSlug === o.slug && <span className="lu-rec">Recommended</span>}</strong>
                    <small className="lu-summary"><RichText text={o.summary} maxPerKey={8} /></small>
                    {recChoices?.subclassSlug === o.slug && recReasons.subclass && <em className="lu-rec-why">{recReasons.subclass}</em>}
                  </button>
                ))}
                {plan.subclass.options.length === 1 && <p className="muted lu-note">The SRD includes one {plan.className} subclass.</p>}
              </div>
            )}

            {step === "asi" && (
              <div className="lu-asi">
                <div className="lu-seg" role="tablist">
                  <button type="button" role="tab" aria-selected={asiMode === "asi"} onClick={() => setAsiMode("asi")}>
                    Ability scores
                  </button>
                  <button type="button" role="tab" aria-selected={asiMode === "feat"} onClick={() => setAsiMode("feat")}>
                    {plan.asi.kind === "epic" ? "Epic Boon / feat" : "Feat"}
                  </button>
                </div>
                {asiMode === "asi" ? (
                  <div className="lu-abilities">
                    <p className="muted">+2 to one score or +1 to two (max 20).{recReasons.asi && asiMode === "asi" ? <em className="lu-rec-why">{recReasons.asi}</em> : null}</p>
                    {ABILITIES.map((a) => {
                      const cur = Number(sheetAbilities[a] ?? 10);
                      const add = Number(plus[a] ?? 0);
                      const spent = Object.values(plus).reduce((n, v) => n + Number(v || 0), 0);
                      const others = Object.entries(plus).filter(([k, v]) => k !== a && Number(v) > 0).length;
                      const canAdd = spent < 2 && cur + add < 20 && !(add === 1 && others > 0) && !(add === 0 && others >= 2);
                      return (
                        <div key={a} className={`lu-ab ${add ? "up" : ""}`}>
                          <span className="lu-ab-name">{AB_NAME[a]}{Number(recChoices?.asi?.plus?.[a] ?? 0) > 0 && <span className="lu-rec">Recommended</span>}</span>
                          <span className="lu-ab-val">
                            {cur + add} <small>({fmt(abilityMod(cur + add))})</small>
                          </span>
                          <span className="lu-ab-ctl">
                            <button type="button" className="secondary" aria-label={`Lower ${AB_NAME[a]}`} disabled={!add} onClick={() => setPlus({ ...plus, [a]: add - 1 })}>
                              −
                            </button>
                            <b>{add ? `+${add}` : ""}</b>
                            <button type="button" aria-label={`Raise ${AB_NAME[a]}`} disabled={!canAdd} onClick={() => setPlus({ ...plus, [a]: add + 1 })}>
                              +
                            </button>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="lu-feats">
                    <input className="lu-search" placeholder="Search feats" value={featQ} onChange={(e) => setFeatQ(e.target.value)} aria-label="Search feats" />
                    <div className="lu-feat-list">
                      {(view.feats as any[])
                        .filter((f) => f.slug !== "ability-score-improvement" && f.category !== "fighting-style")
                        .filter((f) => !featQ || f.name.toLowerCase().includes(featQ.toLowerCase()))
                        .sort((a, b) => Number(b.ok) - Number(a.ok) || (a.category === "epic-boon" ? -1 : 0) || a.name.localeCompare(b.name))
                        .map((f) => (
                          <button
                            key={f.slug}
                            type="button"
                            className={`lu-feat ${feat === f.slug ? "picked" : ""}`}
                            disabled={!f.ok}
                            onClick={() => {
                              setFeat(f.slug);
                              setFeatAbility(f.abilityOptions.length === 1 ? f.abilityOptions[0] : null);
                              setFeatSub({});
                            }}
                          >
                            <span>
                              <strong>{f.name}</strong>
                              {f.category && <small className="lu-tag">{f.category.replace("-", " ")}</small>}
                            </span>
                            {!f.ok ? <em className="lu-warn">{f.reason}</em> : <small className="lu-summary"><RichText text={f.text} maxPerKey={8} /></small>}
                          </button>
                        ))}
                    </div>
                    {featInfo && featInfo.abilityOptions.length > 0 && (
                      <div className="lu-sub-choice">
                        <span>{featInfo.name} increases</span>
                        <div className="srd-chips">
                          {featInfo.abilityOptions.map((a: Ability) => (
                            <button key={a} type="button" className="srd-chip" aria-pressed={featAbility === a} disabled={Number(sheetAbilities[a] ?? 10) >= featInfo.abilityMax} onClick={() => setFeatAbility(a)}>
                              {a.toUpperCase()} {sheetAbilities[a]}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {subSpec && <FeatSubPicker spec={subSpec} value={featSub} onChange={setFeatSub} have={view.skills ?? []} />}
                  </div>
                )}
              </div>
            )}

            {step === "style" && (
              <div className="lu-grid lu-grid-wide">
                {(plan.edition === "2024" ? view.fightingStyleFeats : plan.fightingStyle.options).map((o: any) => (
                  <button key={o.slug} type="button" className={`lu-card ${style === o.slug ? "picked" : ""}`} disabled={o.taken} onClick={() => setStyle(o.slug)} aria-pressed={style === o.slug}>
                    <strong>{o.name}{recChoices?.fightingStyle === o.slug && <span className="lu-rec">Recommended</span>}</strong>
                    <small className="lu-summary">{o.taken ? "Already known" : <RichText text={o.text} maxPerKey={8} />}</small>
                    {recChoices?.fightingStyle === o.slug && recReasons.style && <em className="lu-rec-why">{recReasons.style}</em>}
                  </button>
                ))}
              </div>
            )}

            {step === "expertise" && (
              <div>
                <p className="muted">Double your proficiency bonus with {plan.expertise.count} skills you're proficient in.</p>
                <div className="srd-chips">
                  {plan.expertise.options.map((s: string) => (
                    <button key={s} type="button" className="srd-chip" aria-pressed={expertise.includes(s)} onClick={() => setExpertise(expertise.includes(s) ? expertise.filter((x) => x !== s) : expertise.length >= plan.expertise.count ? expertise : [...expertise, s])}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {step === "skill" && (
              <div>
                <p className="muted">Multiclassing into {plan.className} grants one skill proficiency.</p>
                <div className="srd-chips">
                  {plan.multiclassSkill.options.map((s: string) => (
                    <button key={s} type="button" className="srd-chip" aria-pressed={skill === s} onClick={() => setSkill(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {step === "spells" && view.spells && book && spells && (
              <div className="sb-root lu-spells">
                <SpellGrowth before={view.spells.before} after={view.spells.after} />
                <SpellPicker profile={view.spells.after} state={book} spells={spells} onChange={setBook} />
              </div>
            )}

            {step === "review" && (
              <div className="lu-review">
                <div className="lu-review-row">
                  <span>Hit points</span>
                  <b>+{hpGain}</b>
                </div>
                <div className="lu-review-row">
                  <span>Class</span>
                  <b>
                    {plan.className} {plan.classLevel}
                  </b>
                </div>
                {subclass && (
                  <div className="lu-review-row">
                    <span>Subclass</span>
                    <b>{plan.subclass.options.find((o: any) => o.slug === subclass)?.name}</b>
                  </div>
                )}
                {plan.asi && (
                  <div className="lu-review-row">
                    <span>{asiMode === "asi" ? "Ability scores" : "Feat"}</span>
                    <b>
                      {asiMode === "asi"
                        ? Object.entries(plus)
                            .filter(([, v]) => Number(v) > 0)
                            .map(([k, v]) => `${k.toUpperCase()} +${v}`)
                            .join(", ")
                        : `${featInfo?.name ?? feat}${featAbility ? ` (${featAbility.toUpperCase()} +1)` : ""}`}
                    </b>
                  </div>
                )}
                {style && (
                  <div className="lu-review-row">
                    <span>Fighting Style</span>
                    <b>{(plan.edition === "2024" ? view.fightingStyleFeats : plan.fightingStyle.options).find((o: any) => o.slug === style)?.name}</b>
                  </div>
                )}
                {expertise.length > 0 && (
                  <div className="lu-review-row">
                    <span>Expertise</span>
                    <b>{expertise.join(", ")}</b>
                  </div>
                )}
                {skill && (
                  <div className="lu-review-row">
                    <span>Skill</span>
                    <b>{skill}</b>
                  </div>
                )}
                <div className="lu-review-row">
                  <span>New features</span>
                  <b>{plan.features.map((f: any) => f.name).join(", ") || "—"}</b>
                </div>
              </div>
            )}
          </section>
          </div>
        )}

        {err && <p className="error lu-err">{err}</p>}
        {plan && (
          <footer className="lu-foot">
            <button type="button" className="secondary" disabled={idx <= 0} onClick={() => setStep(steps[idx - 1])}>
              Back
            </button>
            {recChoices && step !== "review" && (
              <button type="button" className="secondary lu-rec-use" onClick={applyRecommended} data-testid="lu-use-recommended">
                Use recommended picks
              </button>
            )}
            {blocker && step !== "review" && <span className="muted lu-blocker">{blocker}</span>}
            {step === "review" ? (
              <button type="button" className="lu-go" disabled={busy || steps.some((s) => stepOk(s))} onClick={confirm}>
                {busy ? "Rising…" : `Become level ${plan.toLevel}`}
              </button>
            ) : (
              <button type="button" disabled={Boolean(blocker)} onClick={() => setStep(steps[idx + 1])}>
                Next: {STEP_LABEL[steps[idx + 1]]}
              </button>
            )}
          </footer>
        )}
      </div>
    </div>
  );
  return typeof document === "undefined" ? sheet : createPortal(sheet, document.body);
}


function SpellGrowth(props: { before: any; after: any }) {
  const rows: Array<[string, string, string]> = [];
  const lv = new Set([...Object.keys(props.before.slots ?? {}), ...Object.keys(props.after.slots ?? {})]);
  for (const l of [...lv].sort()) {
    const a = props.before.slots?.[l] ?? 0;
    const b = props.after.slots?.[l] ?? 0;
    if (a !== b) rows.push([`Level ${l} slots`, String(a), String(b)]);
  }
  const cmp = (label: string, k: string) => {
    const a = props.before[k] ?? 0;
    const b = props.after[k] ?? 0;
    if (a !== b) rows.push([label, String(a), String(b)]);
  };
  cmp("Cantrips", "cantripsMax");
  cmp("Prepared spells", "preparedMax");
  cmp("Spells known", "knownMax");
  cmp("Spellbook (new spells)", "spellbookMax");
  if (props.after.pact && JSON.stringify(props.after.pact) !== JSON.stringify(props.before.pact)) rows.push(["Pact slots", props.before.pact ? `${props.before.pact.slots}×L${props.before.pact.level}` : "—", `${props.after.pact.slots}×L${props.after.pact.level}`]);
  if (!rows.length) return null;
  return (
    <div className="lu-spell-growth">
      {rows.map(([l, a, b]) => (
        <div key={l} className="lu-review-row">
          <span>{l}</span>
          <b>
            {a} → <em>{b}</em>
          </b>
        </div>
      ))}
    </div>
  );
}

/** Feat sub-choices: Magic Initiate (list + spellcasting ability), Skilled (three skills). */
export function FeatSubPicker(props: { spec: ReturnType<typeof featSubSpec>; value: FeatSubChoice; onChange: (v: FeatSubChoice) => void; have: string[]; title?: string }) {
  const s = props.spec;
  if (!s) return null;
  const v = props.value;
  return (
    <div className="lu-sub-choice">
      {props.title && <strong>{props.title}</strong>}
      {s.list && (
        <>
          <span>Spell list{s.fixedList ? ` (set by your background)` : ""}</span>
          <div className="srd-chips">
            {MAGIC_INITIATE_LIST_OPTIONS.map((l) => (
              <button key={l} type="button" className="srd-chip" aria-pressed={(s.fixedList ?? v.list) === l} disabled={Boolean(s.fixedList) && s.fixedList !== l} onClick={() => props.onChange({ ...v, list: l })}>
                {cap(l)}
              </button>
            ))}
          </div>
        </>
      )}
      {s.ability && (
        <>
          <span>Spellcasting ability</span>
          <div className="srd-chips">
            {MAGIC_INITIATE_ABILITIES.map((a) => (
              <button key={a} type="button" className="srd-chip" aria-pressed={v.ability === a} onClick={() => props.onChange({ ...v, ability: a })}>
                {AB_NAME[a]}
              </button>
            ))}
          </div>
        </>
      )}
      {s.skills && (
        <>
          <span>
            Choose {s.skills} skills ({(v.skills ?? []).length}/{s.skills})
          </span>
          <div className="srd-chips">
            {ALL_SKILLS.map((k) => {
              const on = (v.skills ?? []).includes(k);
              return (
                <button key={k} type="button" className="srd-chip" aria-pressed={on || props.have.includes(k)} disabled={props.have.includes(k)} onClick={() => props.onChange({ ...v, skills: on ? (v.skills ?? []).filter((x) => x !== k) : (v.skills ?? []).length >= s.skills! ? v.skills : [...(v.skills ?? []), k] })}>
                  {k}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
