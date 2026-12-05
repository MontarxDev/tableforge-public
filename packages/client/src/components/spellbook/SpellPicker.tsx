import { useMemo, useState } from "react";
import {
  canPick,
  castingTimeBucket,
  classSpellList,
  spellMechanics,
  suggestedState,
  type SpellEntity,
  type SpellbookState,
  type SpellcastingProfile,
} from "@tableforge/shared";
import { SpellCard } from "./SpellCard";
import { DAMAGE_TYPES, LEVEL_LABEL, SCHOOLS, cap, ordinal } from "./spellData";

type Filters = { q: string; school: string; ritual: boolean; conc: "" | "yes" | "no"; time: string; damage: string; mine: boolean; hideLocked: boolean };
const EMPTY: Filters = { q: "", school: "", ritual: false, conc: "", time: "", damage: "", mine: false, hideLocked: false };

/** Rules-aware spell chooser: counters, filters, level groups, suggested picks. */
export function SpellPicker(props: {
  profile: SpellcastingProfile;
  state: SpellbookState;
  spells: SpellEntity[];
  onChange: (next: SpellbookState) => void;
  readOnly?: boolean;
}) {
  const { profile, state } = props;
  const [f, setF] = useState<Filters>(EMPTY);
  const [showFilters, setShowFilters] = useState(false);
  const [pool, setPool] = useState<string>("class");
  const [why, setWhy] = useState<{ slug: string; text: string } | null>(null);
  const idx = useMemo(() => new Map(props.spells.map((s) => [s.slug, s])), [props.spells]);
  const grants = useMemo(() => new Map(profile.grants.filter((g) => g.kind !== "expanded").map((g) => [g.slug, g])), [profile]);
  const activePool = profile.pools.find((p) => p.key === pool) ?? null;

  const list = useMemo(() => {
    let base: SpellEntity[];
    if (activePool) base = props.spells.filter((s) => (s.data.classes ?? []).includes(activePool.list) && s.data.level >= (activePool.minLevel ?? activePool.maxLevel) && s.data.level <= activePool.maxLevel);
    else {
      base = classSpellList(profile, props.spells);
      if (!profile.cantripsMax) base = base.filter((s) => s.data.level > 0);
      // show granted spells too (always prepared / species cantrips)
      for (const g of grants.keys()) if (!base.some((b) => b.slug === g) && idx.get(g)) base.push(idx.get(g)!);
    }
    const q = f.q.trim().toLowerCase();
    const mine = new Set([...state.cantrips, ...state.known, ...state.prepared, ...Object.values(state.picks).flat(), ...grants.keys()]);
    return base
      .filter((s) => !q || s.name.toLowerCase().includes(q) || (s.textMarkdown ?? "").toLowerCase().includes(q))
      .filter((s) => !f.school || s.data.school === f.school)
      .filter((s) => !f.ritual || s.data.ritual)
      .filter((s) => !f.conc || (f.conc === "yes") === Boolean(s.data.concentration))
      .filter((s) => !f.time || castingTimeBucket(s.data.castingTime) === f.time)
      .filter((s) => !f.damage || spellMechanics(s).damageType === f.damage)
      .filter((s) => !f.mine || mine.has(s.slug))
      .filter((s) => !f.hideLocked || s.data.level <= Math.max(profile.maxSpellLevel, 0) || activePool)
      .sort((a, b) => a.data.level - b.data.level || a.name.localeCompare(b.name));
  }, [props.spells, profile, activePool, f, state, grants, idx]);

  const groups = useMemo(() => {
    const m = new Map<number, SpellEntity[]>();
    for (const s of list) {
      if (!m.has(s.data.level)) m.set(s.data.level, []);
      m.get(s.data.level)!.push(s);
    }
    return [...m.entries()];
  }, [list]);

  function toggle(spell: SpellEntity, target: string) {
    if (props.readOnly) return;
    const arr: string[] =
      target === "cantrips" || target === "known" || target === "prepared" ? (state as any)[target] : state.picks[target] ?? [];
    const on = arr.includes(spell.slug);
    if (!on) {
      const r = canPick(profile, state, spell, target, idx);
      if (!r.ok) {
        setWhy({ slug: spell.slug, text: r.reason ?? "Not allowed" });
        return;
      }
    }
    setWhy(null);
    const nextArr = on ? arr.filter((x) => x !== spell.slug) : [...arr, spell.slug];
    let next: SpellbookState;
    if (target === "cantrips" || target === "known" || target === "prepared") next = { ...state, [target]: nextArr };
    else next = { ...state, picks: { ...state.picks, [target]: nextArr } };
    // removing from a wizard's spellbook also unprepares it
    if (target === "known" && on && profile.mode === "spellbook") next.prepared = next.prepared.filter((x) => x !== spell.slug);
    props.onChange(next);
  }

  const counters = [
    profile.cantripsMax > 0 && { label: "Cantrips", n: state.cantrips.length, max: profile.cantripsMax },
    profile.mode === "spellbook" && { label: "Spellbook", n: state.known.length, max: profile.spellbookMax },
    profile.mode === "known" && { label: "Known", n: state.known.length, max: profile.knownMax },
    (profile.mode === "prepared" || profile.mode === "spellbook") && { label: "Prepared", n: state.prepared.length, max: profile.preparedMax },
    ...profile.pools.map((p) => ({ label: shortPool(p.label), n: (state.picks[p.key] ?? []).length, max: p.count })),
  ].filter(Boolean) as { label: string; n: number; max: number }[];

  function controls(s: SpellEntity) {
    const lvl = s.data.level;
    const g = grants.get(s.slug);
    if (activePool) return [pickBtn(s, activePool.key, "Pick")];
    if (g && (lvl === 0 || profile.mode !== "spellbook")) return [<span key="g" className="sb-granted">Always</span>];
    if (lvl === 0) return [pickBtn(s, "cantrips", "Learn")];
    if (profile.mode === "known") return [pickBtn(s, "known", "Learn")];
    if (profile.mode === "spellbook") return [pickBtn(s, "known", "Book"), g ? <span key="g" className="sb-granted">Always</span> : pickBtn(s, "prepared", "Prep")];
    return [pickBtn(s, "prepared", "Prepare")];
  }
  function pickBtn(s: SpellEntity, target: string, label: string) {
    const arr: string[] = target === "cantrips" || target === "known" || target === "prepared" ? (state as any)[target] : state.picks[target] ?? [];
    const on = arr.includes(s.slug);
    const r = on ? { ok: true } : canPick(profile, state, s, target, idx);
    return (
      <button
        key={target}
        type="button"
        className={`sb-pick${on ? " on" : ""}${!r.ok ? " blocked" : ""}`}
        aria-pressed={on}
        aria-disabled={!r.ok || props.readOnly}
        title={r.ok ? undefined : r.reason}
        disabled={props.readOnly}
        onClick={() => toggle(s, target)}
      >
        {on ? "✓ " : ""}
        {label}
      </button>
    );
  }

  const activeFilters = Object.entries(f).filter(([k, v]) => k !== "q" && v).length;

  return (
    <div className="sb-picker">
      <div className="sb-counters" role="status">
        {counters.map((c) => (
          <div key={c.label} className={`sb-counter${c.n >= c.max ? " full" : ""}${c.n > c.max ? " over" : ""}`}>
            <span className="sb-counter-n">
              {c.n}<small>/{c.max}</small>
            </span>
            <span className="sb-counter-l">{c.label}</span>
          </div>
        ))}
      </div>

      {profile.pools.length > 0 && (
        <div className="sb-seg" role="tablist" aria-label="Spell list">
          <button type="button" role="tab" aria-selected={pool === "class"} onClick={() => setPool("class")}>
            {profile.isCaster ? `${profile.className} list` : "Granted"}
          </button>
          {profile.pools.map((p) => (
            <button key={p.key} type="button" role="tab" aria-selected={pool === p.key} onClick={() => setPool(p.key)}>
              {p.label}
            </button>
          ))}
        </div>
      )}

      <div className="sb-searchrow">
        <input
          type="search"
          inputMode="search"
          placeholder="Search spells…"
          value={f.q}
          onChange={(e) => setF({ ...f, q: e.target.value })}
          aria-label="Search spells"
        />
        <button type="button" className="secondary sb-filter-btn" aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>
          Filters{activeFilters ? ` · ${activeFilters}` : ""}
        </button>
      </div>
      {showFilters && (
        <div className="sb-filters">
          <select value={f.school} onChange={(e) => setF({ ...f, school: e.target.value })} aria-label="School">
            <option value="">Any school</option>
            {SCHOOLS.map((s) => <option key={s} value={s}>{cap(s)}</option>)}
          </select>
          <select value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} aria-label="Casting time">
            <option value="">Any casting time</option>
            <option value="action">Action</option>
            <option value="bonus">Bonus Action</option>
            <option value="reaction">Reaction</option>
            <option value="long">1 minute or longer</option>
          </select>
          <select value={f.damage} onChange={(e) => setF({ ...f, damage: e.target.value })} aria-label="Damage type">
            <option value="">Any damage</option>
            {DAMAGE_TYPES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}
          </select>
          <select value={f.conc} onChange={(e) => setF({ ...f, conc: e.target.value as Filters["conc"] })} aria-label="Concentration">
            <option value="">Concentration: any</option>
            <option value="yes">Concentration only</option>
            <option value="no">No concentration</option>
          </select>
          <label className="sb-check"><input type="checkbox" checked={f.ritual} onChange={(e) => setF({ ...f, ritual: e.target.checked })} /> Rituals</label>
          <label className="sb-check"><input type="checkbox" checked={f.mine} onChange={(e) => setF({ ...f, mine: e.target.checked })} /> My spells</label>
          <label className="sb-check"><input type="checkbox" checked={f.hideLocked} onChange={(e) => setF({ ...f, hideLocked: e.target.checked })} /> Hide too-high levels</label>
          {activeFilters > 0 && <button type="button" className="ghost" onClick={() => setF({ ...EMPTY, q: f.q })}>Clear</button>}
        </div>
      )}

      {!props.readOnly && profile.isCaster && (
        <div className="sb-suggest">
          <button
            type="button"
            className="secondary"
            onClick={() => props.onChange(suggestedState(profile, state, props.spells))}
          >
            ✦ Suggested picks
          </button>
          <span className="muted">{profile.edition === "2024" ? "Fills your empty slots with the SRD's recommended starting spells — your own picks stay." : "Fills your empty slots with a solid beginner set — your own picks stay."}</span>
        </div>
      )}
      {profile.notes.map((n) => <p key={n} className="sb-rule-note">{n}</p>)}

      {groups.length === 0 && <p className="muted">No spells match.</p>}
      {groups.map(([lvl, ss]) => {
        const locked = lvl > 0 && lvl > profile.maxSpellLevel && !activePool;
        return (
          <section key={lvl} className="sb-level">
            <h4 className="sb-level-h">
              <span>{LEVEL_LABEL(lvl)}</span>
              {locked && <small>{profile.unlocks[String(lvl)] ? `at ${profile.className} ${profile.unlocks[String(lvl)]}` : "not on your table"}</small>}
            </h4>
            {ss.map((s) => {
              const g = grants.get(s.slug);
              return (
                <SpellCard
                  key={s.slug}
                  spell={s}
                  profile={profile}
                  dimmed={locked}
                  badges={g ? <span className="sb-badge">{g.source}</span> : locked ? <span className="sb-badge lock">Locked</span> : null}
                  actions={locked ? null : controls(s)}
                  note={why?.slug === s.slug ? why.text : null}
                />
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

/** Compact counter labels so five counters fit a phone row. */
function shortPool(label: string): string {
  return label
    .replace(/ \(.*?\)/, "")
    .replace(/^Magic Initiate/, "Initiate")
    .replace(/level 1 spell/i, "1st level")
    .replace(/cantrips?/i, "cantrip");
}
