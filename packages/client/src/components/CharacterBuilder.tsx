import { useEffect, useMemo, useState } from "react";
import {
  ABILITIES,
  STANDARD_ARRAY,
  POINT_BUY_BUDGET,
  POINT_BUY_COST,
  abilityMod,
  buildSrdSheet,
  featSubSpec,
  suggestOriginPicks,
  pointBuySpent,
  resolveOrigin,
  speciesOriginFeat,
  speciesSkillRule,
  validateBaseAbilities,
  type AbilityMethod,
  type FeatSubChoice,
  type TableSettings,
  defaultPortraitPath,
  emptySpellbook,
  suggestedState,
  flatSpellList,
  spellcastingProfile,
  type Ability,
  type SpellbookState,
} from "@tableforge/shared";
import { api } from "../api";
import { SpellPicker } from "./spellbook/SpellPicker";
import { useSpells } from "./spellbook/spellData";
import { FeatSubPicker } from "./growth/LevelUpWizard";
import { diceBus, throwFromRoll } from "../dice3d/bus";
import { assignStandardByClass, CLASS_BLURBS } from "./builderScores";
import { markHeroMade } from "../hasHero";
import "../srd.css";
import "./spellbook/spellbook.css";
import "./growth/growth.css";

type Roll = { dice: number[]; dropped: number; total: number };
const METHOD_LABEL: Record<AbilityMethod, string> = { standard: "Standard array (fixed scores you assign)", pointbuy: "Point buy (spend points on scores)", roll: "Roll four dice, drop the lowest (4d6)" };

type Ent = { slug: string; name: string; data: any };
const fmt = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

/** SRD character creation: class, species, background, standard array, skills, starting spells + gear. */
/** " — Book Title" for options that came from an imported rulebook. */
const bookTag = (e: { data?: any }) => (e.data?.imported && e.data?.source ? ` — ${e.data.source}` : "");

export function CharacterBuilder(props: {
  campaignId: string;
  catalogId: string;
  sessionId?: string | null;
  onCreated: (character: any) => void;
  isDm?: boolean;
}) {
  const edition = props.catalogId === "dnd.srd51.ccby.v1" ? "2014" : "2024";
  const [classes, setClasses] = useState<Ent[]>([]);
  const [species, setSpecies] = useState<Ent[]>([]);
  const [backgrounds, setBackgrounds] = useState<Ent[]>([]);
  const [featEnts, setFeatEnts] = useState<Ent[]>([]);
  const [settings, setSettings] = useState<TableSettings | null>(null);
  const [method, setMethod] = useState<AbilityMethod>("standard");
  const [pb, setPb] = useState<Record<Ability, number>>({ str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 });
  const [rolls, setRolls] = useState<Roll[] | null>(null);
  const [rollAssign, setRollAssign] = useState<Record<Ability, number>>({ str: 0, dex: 1, con: 2, int: 3, wis: 4, cha: 5 });
  const [rolling, setRolling] = useState(false);
  const [speciesSkills, setSpeciesSkills] = useState<string[]>([]);
  const [originFeat, setOriginFeat] = useState<string>("skilled");
  const [featChoices, setFeatChoices] = useState<Record<string, FeatSubChoice>>({});
  const [expertise, setExpertise] = useState<string[]>([]);
  const { spells: fullSpells } = useSpells(props.catalogId);
  const [items, setItems] = useState<Map<string, any>>(new Map());
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [allowPartial, setAllowPartial] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");

  const [name, setName] = useState("");
  const [classSlug, setClassSlug] = useState("fighter");
  const [speciesSlug, setSpeciesSlug] = useState("human");
  const [lineageSlug, setLineageSlug] = useState("");
  const [backgroundSlug, setBackgroundSlug] = useState("");
  const [assign, setAssign] = useState<Record<Ability, number>>({ str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 });
  const [bonusMode, setBonusMode] = useState<"all" | "split">("split");
  const [plus2, setPlus2] = useState<Ability>("str");
  const [plus1, setPlus1] = useState<Ability>("con");
  const [skills, setSkills] = useState<string[]>([]);
  const [book, setBook] = useState<SpellbookState>(emptySpellbook());
  // Starter spells are filled in for a new caster (like class skills) so nobody walks in with an empty spellbook;
  // once the player edits the list we leave it alone, even if they clear it.
  const [bookTouched, setBookTouched] = useState(false);
  const [bookAutoFilled, setBookAutoFilled] = useState(false);
  const [classKit, setClassKit] = useState(0);

  useEffect(() => {
    (async () => {
      try {
        const q = (t: string) => api<{ entities: Ent[] }>(`/api/catalogs/${props.catalogId}/entities?entityType=${t}&summary=1`);
        const [c, s, b, it, ft, st, rl] = await Promise.all([
          q("class"),
          q("species"),
          q("background"),
          q("item"),
          q("feat"),
          api<{ settings: TableSettings }>(`/api/campaigns/${props.campaignId}/settings`).catch(() => null),
          api<{ rolls: Roll[] | null }>(`/api/campaigns/${props.campaignId}/ability-rolls`).catch(() => null),
        ]);
        setFeatEnts(ft.entities);
        if (st?.settings) {
          setSettings(st.settings);
          setMethod(st.settings.abilityMethods[0] ?? "standard");
        }
        if (rl?.rolls) setRolls(rl.rolls);
        // Imported classes stay visible; incomplete ones are marked and can't be built.
        setClasses(c.entities);
        setSpecies(s.entities);
        setBackgrounds(b.entities);
        setItems(new Map(it.entities.map((e) => [e.slug, e.data])));
        setBackgroundSlug(b.entities.find((x) => x.slug === "soldier")?.slug ?? b.entities[0]?.slug ?? "");
      } catch (e: any) {
        setErr(e.message);
      }
    })();
  }, [props.catalogId, props.campaignId]);

  const cls = classes.find((c) => c.slug === classSlug);
  const sp = species.find((s) => s.slug === speciesSlug);
  const bg = backgrounds.find((b) => b.slug === backgroundSlug);
  // Base scores for the chosen method (before background / species increases).
  const base: Record<Ability, number> = useMemo(() => {
    if (method === "pointbuy") return pb;
    if (method === "roll") return Object.fromEntries(ABILITIES.map((a) => [a, rolls?.[rollAssign[a]]?.total ?? 8])) as Record<Ability, number>;
    return assign;
  }, [method, pb, rolls, rollAssign, assign]);
  const baseErrors = validateBaseAbilities(method, base, rolls ? rolls.map((r) => r.total) : null);
  const arrayOk = baseErrors.length === 0;

  // keep +2/+1 valid for the background's three abilities (2024)
  useEffect(() => {
    const allowed: Ability[] = bg?.data?.abilityScores ?? [];
    if (edition === "2024" && allowed.length) {
      if (!allowed.includes(plus2)) setPlus2(allowed[0]);
      if (!allowed.includes(plus1) || plus1 === plus2) setPlus1(allowed.find((a) => a !== (allowed.includes(plus2) ? plus2 : allowed[0])) ?? allowed[1]);
    }
  }, [bg, edition, plus1, plus2]);
  // Until the player touches the bonus pickers, put +2/+1 on the background's best-scoring abilities
  // (a Sage wizard gets +2 INT, not +2 CON).
  const [bonusTouched, setBonusTouched] = useState(false);
  useEffect(() => {
    const allowed: Ability[] = bg?.data?.abilityScores ?? [];
    if (edition !== "2024" || bonusTouched || allowed.length < 2) return;
    const ranked = [...allowed].sort((a, b) => base[b] - base[a]);
    setPlus2(ranked[0]);
    setPlus1(ranked[1]);
  }, [bg, edition, base, bonusTouched]);
  useEffect(() => {
    setBook(emptySpellbook());
    setBookTouched(false);
    setBookAutoFilled(false);
    setClassKit(0);
    const current = classes.find((c) => c.slug === classSlug);
    if (method === "standard" && current) setAssign(assignStandardByClass(current.data?.primaryAbility));
  }, [classSlug, classes, method]);
  // Preselect class skills so Create character is not blocked with the reason buried below.
  useEffect(() => {
    const current = classes.find((c) => c.slug === classSlug);
    const currentBg = backgrounds.find((b) => b.slug === backgroundSlug);
    const opts: string[] = current?.data?.skillChoices?.options ?? [];
    const need: number = current?.data?.skillChoices?.choose ?? 0;
    const taken = new Set<string>(currentBg?.data?.skillProficiencies ?? []);
    setSkills(opts.filter((s) => !taken.has(s)).slice(0, need));
  }, [classSlug, backgroundSlug, classes, backgrounds]);
  useEffect(() => setLineageSlug(""), [speciesSlug]);

  // Preselect species skills (e.g. Human Skillful) and origin-feat picks (e.g. Skilled's three skills)
  // so Create character is not blocked after the player only types a name.
  useEffect(() => {
    const currentBg = backgrounds.find((b) => b.slug === backgroundSlug);
    if (!currentBg) return;
    const suggested = suggestOriginPicks({
      edition,
      speciesSlug,
      background: currentBg,
      originFeat: speciesOriginFeat(edition, speciesSlug) ? originFeat : null,
      baseSkills: [...(currentBg.data?.skillProficiencies ?? []), ...skills],
    });
    setSpeciesSkills(suggested.speciesSkills);
    setFeatChoices(suggested.featChoices);
  }, [speciesSlug, edition, backgroundSlug, backgrounds, skills, originFeat]);
  useEffect(() => {
    const current = classes.find((c) => c.slug === classSlug);
    const need = ((current?.data?.levels ?? []).find((l: any) => l.level === 1)?.features ?? []).includes("Expertise");
    if (!need) {
      setExpertise([]);
      return;
    }
    const currentBg = backgrounds.find((b) => b.slug === backgroundSlug);
    const pool = [...new Set([
      ...(currentBg?.data?.skillProficiencies ?? []),
      ...skills,
      ...speciesSkills,
      ...Object.values(featChoices).flatMap((v) => v.skills ?? []),
    ])];
    setExpertise(pool.slice(0, 2));
  }, [classSlug, classes, backgroundSlug, backgrounds, skills, speciesSkills, featChoices]);
  const bgSkillsAll: string[] = bg?.data?.skillProficiencies ?? [];
  const origin = useMemo(
    () =>
      bg && sp
        ? resolveOrigin({ edition, background: bg, species: sp, feats: featEnts, originFeat: speciesOriginFeat(edition, speciesSlug) ? originFeat : null, featChoices, speciesSkills, baseSkills: [...bgSkillsAll, ...skills] })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bg, sp, edition, featEnts, originFeat, featChoices, speciesSkills, skills, speciesSlug],
  );
  const needsExpertise = ((cls?.data?.levels ?? []).find((l: any) => l.level === 1)?.features ?? []).includes("Expertise");
  const allMySkills = [...new Set([...bgSkillsAll, ...skills, ...(origin?.extraSkills ?? [])])];
  const expertiseOk = !needsExpertise || (expertise.length === 2 && expertise.every((x) => allMySkills.includes(x)));
  const feats: string[] = origin?.feats ?? (bg?.data?.feat ? [bg.data.feat] : []);
  const miList = origin?.magicInitiateList ?? null;
  useEffect(() => {
    if ((book.options.magicInitiateList ?? null) !== miList) setBook((b) => ({ ...b, options: { ...b.options, magicInitiateList: miList } }));
  }, [miList, book.options.magicInitiateList]);
  const profile = useMemo(
    () =>
      cls
        ? spellcastingProfile({
            edition,
            cls,
            level: 1,
            abilities: base,
            lineageSlug: lineageSlug || null,
            speciesSlug,
            feats,
            background: bg ?? null,
            options: book.options,
          })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cls, edition, base, lineageSlug, speciesSlug, bg, book.options, feats.join()],
  );
  const chosenSpells = useMemo(() => (profile ? flatSpellList(profile, book) : []), [profile, book]);
  useEffect(() => {
    if (!profile?.hasSpells || !fullSpells?.length || bookTouched) return;
    const empty = !book.cantrips.length && !book.known.length && !book.prepared.length && !Object.values(book.picks ?? {}).some((v) => v.length);
    if (!empty && !bookAutoFilled) return;
    // Re-suggest from scratch while the set is still ours, so raising Intelligence (or levelling the
    // preview) grows the prepared list instead of leaving it sized for the first ability scores.
    const filled = suggestedState(profile, { ...book, cantrips: [], known: [], prepared: [], picks: {} }, fullSpells);
    if (!filled.cantrips.length && !filled.known.length && !filled.prepared.length) return;
    const key = (b: typeof book) => JSON.stringify([b.cantrips, b.known, b.prepared, b.picks ?? {}]);
    if (key(filled) !== key(book)) setBook(filled);
    setBookAutoFilled(true);
  }, [profile, fullSpells, book, bookTouched, bookAutoFilled]);
  const bgSkills: string[] = bg?.data?.skillProficiencies ?? [];
  const skillNeed = cls?.data?.skillChoices?.choose ?? 0;

  const preview = useMemo(() => {
    if (!cls || !sp || !bg || !arrayOk) return null;
    try {
      return buildSrdSheet({
        catalogId: props.catalogId,
        edition,
        cls,
        species: sp,
        lineageSlug: lineageSlug || null,
        background: bg,
        baseAbilities: base,
        backgroundBonus: bonusMode === "all" ? "all" : { plus2, plus1 },
        classKit,
        skills,
        spells: chosenSpells,
        itemInfo: (slug) => items.get(slug),
      });
    } catch (e: any) {
      return { error: e.message as string };
    }
  }, [cls, sp, bg, arrayOk, base, bonusMode, plus2, plus1, classKit, skills, chosenSpells, items, lineageSlug, edition, props.catalogId]);

  const classIncomplete = Boolean(cls?.data?.partial);
  const blockedReason = classIncomplete
    ? `${cls?.name}${cls?.data?.source ? ` from ${cls.data.source}` : ""} is only partly imported, so you can't build a character from it yet.`
    : !name.trim()
    ? "Give your hero a name."
    : method === "roll" && !rolls
      ? "Roll ability scores to continue."
      : !arrayOk
        ? (baseErrors[0] ?? "Fix the ability scores.")
        : skillNeed > 0 && skills.length < skillNeed
          ? `Choose ${skillNeed - skills.length} more class skill${skillNeed - skills.length === 1 ? "" : "s"}.`
          : !expertiseOk
            ? "Pick two of your skills for Expertise."
            : origin && origin.errors.length
              ? `Still to choose: ${origin.errors.join(" · ")}`
              : preview && "error" in preview
                ? preview.error
                : err || "";

  async function rollScores() {
    setRolling(true);
    setErr("");
    try {
      const out = await api<{ rolls: Roll[]; events: any[]; reused: boolean }>(`/api/campaigns/${props.campaignId}/ability-rolls`, {
        method: "POST",
        body: JSON.stringify({ sessionId: props.sessionId, name: name.trim() || undefined }),
      });
      // Six throws, one after another, so each 4d6 lands before the next.
      for (const ev of out.events ?? []) {
        await new Promise<void>((r) => diceBus.afterLanding(() => r()));
        const t = throwFromRoll(ev.id, ev.payload);
        if (t) diceBus.throw(t);
        await new Promise((r) => setTimeout(r, 60));
      }
      await new Promise<void>((r) => diceBus.afterLanding(() => r()));
      setRolls(out.rolls);
      // Best roll to the class's primary ability, then the rest in order.
      const order = [...out.rolls.keys()].sort((a, b) => out.rolls[b].total - out.rolls[a].total);
      const prim: string[] = cls?.data?.primaryAbility ?? [];
      const ranked = [...ABILITIES].sort((a, b) => Number(prim.includes(b)) - Number(prim.includes(a)));
      setRollAssign(Object.fromEntries(ranked.map((a, i) => [a, order[i]])) as Record<Ability, number>);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setRolling(false);
    }
  }

  function setRollSlot(a: Ability, idx: number) {
    const other = (Object.keys(rollAssign) as Ability[]).find((k) => rollAssign[k] === idx);
    setRollAssign((prev) => ({ ...prev, [a]: idx, ...(other && other !== a ? { [other]: prev[a] } : {}) }));
  }

  function setScore(a: Ability, v: number) {
    // swap with whichever ability currently holds v, keeping a valid standard array
    const other = (Object.keys(assign) as Ability[]).find((k) => assign[k] === v);
    setAssign((prev) => ({ ...prev, [a]: v, ...(other && other !== a ? { [other]: prev[a] } : {}) }));
  }

  async function create() {
    if (!preview || "error" in preview || origin?.errors.length || !expertiseOk) return;
    setBusy(true);
    setErr("");
    try {
      const ch = await api(`/api/campaigns/${props.campaignId}/characters`, {
        method: "POST",
        // raceSlug: lets race×class default portraits (art pipeline) key off the SRD species.
        // Builder path: the server rebuilds the sheet from these choices (SRD-validated).
        body: JSON.stringify({
          name,
          classSlug,
          speciesSlug,
          raceSlug: speciesSlug,
          lineageSlug: lineageSlug || null,
          backgroundSlug,
          abilityMethod: method,
          baseAbilities: base,
          backgroundBonus: edition === "2024" ? (bonusMode === "all" ? "all" : { plus2, plus1 }) : undefined,
          classKit,
          skills: [...skills, ...(origin?.extraSkills ?? [])],
          speciesSkills,
          originFeat: speciesOriginFeat(edition, speciesSlug) ? originFeat : null,
          featChoices,
          expertise: needsExpertise ? expertise : undefined,
          spellbook: profile?.hasSpells ? { cantrips: book.cantrips, known: book.known, prepared: book.prepared, picks: book.picks, options: book.options } : undefined,
          dmOverride: props.isDm && allowPartial ? true : undefined,
          reason: props.isDm && allowPartial ? overrideReason : undefined,
        }),
      });
      markHeroMade();
      props.onCreated(ch);
    } catch (e: any) {
      setErr(e.message);
      if (props.isDm && /partly imported/i.test(e.message ?? "")) setAllowPartial(true);
    } finally {
      setBusy(false);
    }
  }

  const toggle = (list: string[], set: (v: string[]) => void, v: string, max: number) =>
    set(list.includes(v) ? list.filter((x) => x !== v) : list.length >= max ? list : [...list, v]);

  if (!classes.length) return <div className="panel muted">Loading SRD options… {err && <span className="error">{err}</span>}</div>;
  const lineages: Ent[] = sp?.data?.lineages ?? [];
  const kitOpts = cls?.data?.startingEquipmentOptions?.[0]?.options ?? [];

  return (
    <div className="panel stack-gap" aria-label="Create character">
      <h3>Create your character</h3>
      {blockedReason && (
        <p className="error" data-testid="cb-blocked" id="cb-blocked">{blockedReason}</p>
      )}
      <div className="cb-hero">
        <img key={`${speciesSlug}-${classSlug}`} className="cb-portrait" src={defaultPortraitPath(speciesSlug, classSlug)} alt={`${sp?.name ?? "Human"} ${cls?.name ?? "Fighter"} portrait`} />
        <div className="cb-hero-text">
          <div className="cb-hero-name">{name.trim() || "Your hero"}</div>
          <div className="muted">
            {sp?.name ?? ""} {cls?.name ?? ""}
            {bg ? ` · ${bg.name}` : ""}
          </div>
          <p className="muted srd-summary">
            {edition === "2024" ? "SRD 5.2.1 (2024 rules)" : "SRD 5.1 (2014 rules)"} · {METHOD_LABEL[method].toLowerCase()}
            {settings && settings.startingLevel > 1 && <span className="cb-start"> Starts at level {settings.startingLevel}</span>}
          </p>
          <small className="muted">Default portrait — you can upload your own from the sheet later.</small>
        </div>
      </div>
      <div className="srd-grid">
        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your hero's name" maxLength={60} />
        </label>
        <label>
          Class
          <select className="tf-select" value={classSlug} onChange={(e) => setClassSlug(e.target.value)}>
            {classes.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}{bookTag(c)}{c.data?.partial ? " (incomplete)" : ""}
              </option>
            ))}
          </select>
        </label>
        {CLASS_BLURBS[classSlug] && <small className="muted cb-blurb">{CLASS_BLURBS[classSlug]}</small>}
        {classIncomplete && (
          <small className="error" data-testid="cb-partial-class">
            This class is only partly imported, so you can look it up but you can't create a character with it yet.
          </small>
        )}
        {props.isDm && (classIncomplete || allowPartial) && (
          <div className="cb-dm-override" data-testid="cb-dm-override">
            <label>
              <input type="checkbox" checked={allowPartial} onChange={(e) => setAllowPartial(e.target.checked)} /> Allow this class anyway (DM override)
            </label>
            {allowPartial && (
              <input value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="Reason (optional)" aria-label="Override reason" />
            )}
          </div>
        )}
        {cls?.data?.hitDie && !classIncomplete && <small className="muted">Hit Die d{cls.data.hitDie} — the die added to hit points each level.</small>}
        <label>
          {edition === "2014" ? "Race" : "Species"}
          <select className="tf-select" value={speciesSlug} onChange={(e) => setSpeciesSlug(e.target.value)}>
            {species.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.name}{bookTag(s)}
              </option>
            ))}
          </select>
        </label>
        {lineages.length > 0 && (
          <label>
            {edition === "2014" ? "Subrace" : "Lineage / ancestry"}
            <select className="tf-select" value={lineageSlug} onChange={(e) => setLineageSlug(e.target.value)}>
              <option value="">—</option>
              {lineages.map((l) => (
                <option key={l.slug} value={l.slug}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Background
          <select className="tf-select" value={backgroundSlug} onChange={(e) => setBackgroundSlug(e.target.value)}>
            {backgrounds.map((b) => (
              <option key={b.slug} value={b.slug}>
                {b.name}{bookTag(b)}
              </option>
            ))}
          </select>
        </label>
        {kitOpts.length > 1 && (
          <label>
            Class equipment
            <select className="tf-select" value={classKit} onChange={(e) => setClassKit(Number(e.target.value))}>
              {kitOpts.map((k: any, i: number) => (
                <option key={i} value={i}>
                  {String.fromCharCode(65 + i)}: {k.items.length ? `${k.items.map((x: any) => x.name).slice(0, 3).join(", ")}${k.items.length > 3 ? "…" : ""} + ${k.gp} GP` : `${k.gp} GP`}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div>
        <div className="muted srd-summary">Ability scores</div>
        {(settings?.abilityMethods ?? ["standard"]).length > 1 && (
          <div className="cb-methods" role="tablist" aria-label="Ability score method">
            {(settings?.abilityMethods ?? ["standard"]).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={method === m} onClick={() => setMethod(m)}>
                {METHOD_LABEL[m]}
              </button>
            ))}
          </div>
        )}
        {method === "standard" && (
          <>
            <small className="muted">Assign 15, 14, 13, 12, 10 and 8.</small>
            <div className="srd-grid">
              {ABILITIES.map((a) => (
                <label key={a}>
                  {a.toUpperCase()}
                  <select className="tf-select" value={assign[a]} onChange={(e) => setScore(a, Number(e.target.value))}>
                    {STANDARD_ARRAY.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </>
        )}
        {method === "pointbuy" && (
          <>
            <small className="muted">
              Spend {POINT_BUY_BUDGET} points: scores 8–15 (14 and 15 cost 2 each).{" "}
              <span className={`cb-budget ${pointBuySpent(pb) > POINT_BUY_BUDGET ? "over" : ""}`}>
                {POINT_BUY_BUDGET - pointBuySpent(pb)} left
              </span>
            </small>
            <div className="cb-pb">
              {ABILITIES.map((a) => {
                const v = pb[a];
                const next = { ...pb, [a]: v + 1 };
                return (
                  <div key={a} className="cb-pb-row">
                    <span>
                      {a.toUpperCase()} <b>{v}</b> <small className="muted">({POINT_BUY_COST[v]} pt)</small>
                    </span>
                    <span className="lu-ab-ctl">
                      <button type="button" className="secondary" aria-label={`Lower ${a}`} disabled={v <= 8} onClick={() => setPb({ ...pb, [a]: v - 1 })}>
                        −
                      </button>
                      <button type="button" aria-label={`Raise ${a}`} disabled={v >= 15 || pointBuySpent(next) > POINT_BUY_BUDGET} onClick={() => setPb(next)}>
                        +
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
          </>
        )}
        {method === "roll" && (
          <>
            {!rolls ? (
              <div>
                <small className="muted">Roll 4d6 six times and drop the lowest die each time. One set per hero — your table sees the dice.</small>
                <div>
                  <button type="button" onClick={rollScores} disabled={rolling} style={{ marginTop: 6 }}>
                    {rolling ? "Rolling…" : "Roll ability scores"}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="cb-rolls" aria-label="Your rolls">
                  {rolls.map((r, i) => (
                    <span key={i} className="cb-roll">
                      <b>{r.total}</b>
                      <small>
                        {(() => {
                          let dropped = false;
                          return r.dice.map((d, j) => {
                            const drop = !dropped && d === r.dropped;
                            if (drop) dropped = true;
                            return <span key={j}>{drop ? <s>{d}</s> : d}{j < r.dice.length - 1 ? " " : ""}</span>;
                          });
                        })()}
                      </small>
                    </span>
                  ))}
                </div>
                <div className="srd-grid">
                  {ABILITIES.map((a) => (
                    <label key={a}>
                      {a.toUpperCase()}
                      <select className="tf-select" value={rollAssign[a]} onChange={(e) => setRollSlot(a, Number(e.target.value))}>
                        {rolls.map((r, i) => (
                          <option key={i} value={i}>
                            {r.total} (roll {i + 1})
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </>
            )}
          </>
        )}
        {baseErrors.length > 0 && method !== "roll" && <p className="error">{baseErrors[0]}</p>}
        {edition === "2024" && bg && (
          <div className="srd-grid" style={{ marginTop: 6 }}>
            <label>
              Background increase ({(bg.data.abilityScores ?? []).join(", ").toUpperCase()})
              <select className="tf-select" value={bonusMode} onChange={(e) => setBonusMode(e.target.value as any)}>
                <option value="split">+2 / +1</option>
                <option value="all">+1 to all three</option>
              </select>
            </label>
            {bonusMode === "split" && (
              <>
                <label>
                  +2
                  <select className="tf-select" value={plus2} onChange={(e) => (setBonusTouched(true), setPlus2(e.target.value as Ability))}>
                    {(bg.data.abilityScores ?? []).map((a: string) => (
                      <option key={a} value={a}>
                        {a.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  +1
                  <select className="tf-select" value={plus1} onChange={(e) => (setBonusTouched(true), setPlus1(e.target.value as Ability))}>
                    {(bg.data.abilityScores ?? []).filter((a: string) => a !== plus2).map((a: string) => (
                      <option key={a} value={a}>
                        {a.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
          </div>
        )}
      </div>

      {skillNeed > 0 && (
        <div>
          <div className="muted srd-summary">
            Skills — choose {skillNeed} ({skills.length}/{skillNeed}); background grants {bgSkills.join(", ") || "none"}
          </div>
          <div className="srd-chips">
            {(cls?.data?.skillChoices?.options ?? []).map((s: string) => (
              <button
                key={s}
                type="button"
                className="srd-chip"
                aria-pressed={skills.includes(s) || bgSkills.includes(s)}
                disabled={bgSkills.includes(s)}
                onClick={() => toggle(skills, setSkills, s, skillNeed)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      {sp && bg && (speciesSkillRule(edition, speciesSlug).choose > 0 || speciesOriginFeat(edition, speciesSlug) || feats.some((f) => featSubSpec(f))) && (
        <div className="cb-origin">
          <div className="muted srd-summary">Origin choices</div>
          {(() => {
            const rule = speciesSkillRule(edition, speciesSlug);
            if (!rule.choose) return null;
            const have = [...bgSkillsAll, ...skills];
            return (
              <div className="lu-sub-choice">
                <strong>
                  {rule.label}: choose {rule.choose} skill{rule.choose > 1 ? "s" : ""}
                </strong>
                <div className="srd-chips">
                  {rule.options.map((k) => (
                    <button
                      key={k}
                      type="button"
                      className="srd-chip"
                      aria-pressed={speciesSkills.includes(k) || have.includes(k)}
                      disabled={have.includes(k)}
                      onClick={() => toggle(speciesSkills, setSpeciesSkills, k, rule.choose)}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}
          {speciesOriginFeat(edition, speciesSlug) && (
            <div className="lu-sub-choice">
              <strong>Versatile: choose an Origin feat</strong>
              <div className="srd-chips">
                {featEnts
                  .filter((f) => f.data?.category === "origin")
                  .map((f) => (
                    <button key={f.slug} type="button" className="srd-chip" aria-pressed={originFeat === f.slug} disabled={bg.data?.feat === f.slug} onClick={() => setOriginFeat(f.slug)}>
                      {f.name}
                      {f.slug === "skilled" ? " (recommended)" : ""}
                    </button>
                  ))}
              </div>
            </div>
          )}
          {feats.map((f) => {
            const spec = featSubSpec(f, f === bg.data?.feat ? (bg.data?.featNote ?? null) : null);
            if (!spec) return null;
            const fe = featEnts.find((x) => x.slug === f);
            const have = [...bgSkillsAll, ...skills, ...speciesSkills, ...Object.entries(featChoices).filter(([k]) => k !== f).flatMap(([, v]) => v.skills ?? [])];
            return (
              <FeatSubPicker
                key={f}
                title={`${fe?.name ?? f}${f === bg.data?.feat ? ` (from ${bg.name})` : " (Versatile)"}`}
                spec={spec}
                value={featChoices[f] ?? {}}
                have={have}
                onChange={(v) => setFeatChoices({ ...featChoices, [f]: v })}
              />
            );
          })}
        </div>
      )}

      {needsExpertise && (
        <div className="lu-sub-choice">
          <strong>
            {cls?.name} Expertise: choose 2 of your skills ({expertise.length}/2)
          </strong>
          <div className="srd-chips">
            {allMySkills.map((k) => (
              <button key={k} type="button" className="srd-chip" aria-pressed={expertise.includes(k)} onClick={() => toggle(expertise, setExpertise, k, 2)}>
                {k}
              </button>
            ))}
          </div>
        </div>
      )}

      {profile?.hasSpells && fullSpells && (
        <details className="sb-builder" open>
          <summary>
            <span className="sb-kicker">Spellbook</span> Choose your starting spells
          </summary>
          <div className="sb-root" style={{ marginTop: 8 }}>
            {profile.notes.some((n) => n.startsWith("Magic Initiate")) && <p className="muted">Choose your Magic Initiate spell list above to pick its spells.</p>}
            {bookAutoFilled && !bookTouched && (
              <p className="muted" data-testid="cb-spells-autofilled">We picked a beginner set of spells for you. Swap any of them below, or keep them and play.</p>
            )}
            <SpellPicker
              profile={profile}
              state={book}
              spells={fullSpells}
              onChange={(next) => {
                setBookTouched(true);
                setBook(next);
              }}
            />
          </div>
        </details>
      )}

      {preview && !("error" in preview) && (
        <p className="srd-summary">
          HP {preview.maxHp} · AC {preview.ac} · Speed {preview.speed} ft. · Proficiency bonus +{preview.proficiencyBonus} · {preview.gold} GP ·{" "}
          {ABILITIES.map((a) => `${a.toUpperCase()} ${preview.abilities[a]} (${fmt(abilityMod(preview.abilities[a]))})`).join(" · ")}
        </p>
      )}
      {preview && "error" in preview && <p className="error">{preview.error}</p>}
      {origin && origin.errors.length > 0 && <p className="muted">Still to choose: {origin.errors.join(" · ")}</p>}
      {method === "roll" && !rolls && <p className="muted">Roll your ability scores to continue.</p>}
      {err && <p className="error">{err}</p>}
      <button
        type="button"
        disabled={busy || Boolean(blockedReason) || !preview || "error" in preview}
        title={blockedReason || "Create this character"}
        onClick={() => {
          if (blockedReason) {
            document.getElementById("cb-blocked")?.scrollIntoView({ behavior: "smooth", block: "center" });
            return;
          }
          void create();
        }}
      >
        {busy ? "Forging…" : "Create character"}
      </button>
      {blockedReason && <p className="muted">{blockedReason}</p>}
    </div>
  );
}
