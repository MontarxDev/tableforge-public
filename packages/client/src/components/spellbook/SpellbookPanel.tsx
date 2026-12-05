import { Icon } from "../ui/Icon";
import { useCallback, useEffect, useMemo, useState } from "react";
import { slotsRemaining, spellMechanics, spellArea, type SpellEntity, type SpellbookState, type SpellcastingProfile } from "@tableforge/shared";
import { api } from "../../api";
import { SpellCard } from "./SpellCard";
import { SpellPicker } from "./SpellPicker";
import { LEVEL_LABEL, cap, ordinal, useSpells } from "./spellData";
import "./spellbook.css";

type View = {
  characterId: string;
  name: string;
  catalogId: string;
  profile: SpellcastingProfile;
  state: SpellbookState;
  remaining: { slots: Record<string, number>; pact: number };
  castable: Array<{ slug: string; source: string; freeCast?: boolean; freeCastLevel?: number; ritualOnly?: boolean }>;
  subclassSlug: string | null;
  subclasses: { slug: string; name: string }[];
  subclassLevel: number;
  canEdit?: boolean;
};

/** The spellbook: cast (slots, concentration, quick bar, rests) and choose (rules-checked picking). */
export function SpellbookPanel(props: {
  characterId: string;
  catalogId: string;
  sessionId?: string | null;
  readOnly?: boolean;
  /** Table log line after a cast/rest so the page can show it in chat. */
  onTableEvent?: (text: string) => void;
  /** Sheet changed (HP after long rest, spells list). */
  onSheetChanged?: () => void;
  initialTab?: "cast" | "choose";
}) {
  const { spells, error: spellsErr } = useSpells(props.catalogId);
  const [view, setView] = useState<View | null>(null);
  const [tab, setTab] = useState<"cast" | "choose">(props.initialTab ?? "cast");
  const [draft, setDraft] = useState<SpellbookState | null>(null);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  /** Server-rolled spell attack / damage (shows as 3D dice at the table and on this phone). */
  async function rollSpell(kind: "spell_attack" | "spell_damage", slug: string, castLevel: number) {
    if (!props.sessionId) return;
    try {
      const out = await api<{ text: string }>(`/api/sessions/${props.sessionId}/roll`, {
        method: "POST",
        body: JSON.stringify({ kind, spell: slug, castLevel, characterId: props.characterId }),
      });
      setToast(out.text);
    } catch (e: any) {
      setErr(e.message);
    }
  }
  const [busy, setBusy] = useState(false);
  const readOnly = props.readOnly || view?.canEdit === false;

  const load = useCallback(async () => {
    try {
      const v = await api<View>(`/api/characters/${props.characterId}/spellbook`);
      setView(v);
      setDraft(null);
      if (!v.state.cantrips.length && !v.state.known.length && !v.state.prepared.length && v.profile.isCaster && !props.initialTab) setTab("choose");
    } catch (e: any) {
      setErr(e.message);
    }
  }, [props.characterId, props.initialTab]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(""), 4200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const idx = useMemo(() => new Map((spells ?? []).map((s) => [s.slug, s])), [spells]);

  async function save(next: Partial<SpellbookState> & { subclassSlug?: string | null }, quiet = false) {
    setBusy(true);
    setErr("");
    try {
      const v = await api<View>(`/api/characters/${props.characterId}/spellbook`, { method: "PUT", body: JSON.stringify(next) });
      setView((old) => ({ ...v, canEdit: old?.canEdit }));
      setDraft(null);
      if (!quiet) setToast("Spellbook saved");
      props.onSheetChanged?.();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function post(path: string, body: any) {
    setBusy(true);
    setErr("");
    try {
      const out = await api<View & { cast?: { text: string }; event?: { payload: { text: string } } | null }>(
        `/api/characters/${props.characterId}/${path}`,
        { method: "POST", body: JSON.stringify({ ...body, sessionId: props.sessionId ?? undefined }) },
      );
      setView((old) => ({ ...out, canEdit: old?.canEdit }));
      const text = out.cast?.text ?? out.event?.payload?.text;
      if (text) {
        setToast(text);
        props.onTableEvent?.(text);
      }
      props.onSheetChanged?.();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (err && !view) return <div className="sb-root"><p className="error">{err}</p></div>;
  if (!view || !spells) return <div className="sb-root sb-loading">Opening the spellbook…{spellsErr && <span className="error"> {spellsErr}</span>}</div>;
  const { profile } = view;
  if (!profile.hasSpells) {
    return (
      <div className="sb-root">
        <p className="muted">{view.name} has no spellcasting{profile.className ? ` as a level ${profile.level} ${profile.className}` : ""}.</p>
      </div>
    );
  }
  const state = draft ?? view.state;
  const dirty = draft != null;
  const rem = slotsRemaining(profile, view.state);
  const castable = new Map(view.castable.map((c) => [c.slug, c]));
  const favorites = view.state.favorites.filter((f) => castable.has(f));

  return (
    <div className="sb-root">
      <header className="sb-header">
        <div className="sb-title">
          <span className="sb-kicker">Spellbook</span>
          <h3>{view.name}</h3>
          <span className="muted">
            {profile.className} {profile.level}
            {profile.edition === "2024" ? " · SRD 5.2.1" : " · SRD 5.1"}
          </span>
        </div>
        {profile.saveDC != null && (
          <div className="sb-stats">
            <div><b>{profile.saveDC}</b><span>Save DC</span></div>
            <div><b>+{profile.attackBonus}</b><span>Attack</span></div>
            <div><b>{profile.ability?.toUpperCase()}</b><span>Ability</span></div>
          </div>
        )}
      </header>

      {view.state.concentration && (
        <div className="sb-conc" role="status">
          <span className="sb-conc-dot" aria-hidden />
          <span>
            Concentrating on <b>{view.state.concentration.name}</b>
          </span>
          {!readOnly && (
            <button type="button" className="secondary" disabled={busy} onClick={() => post("spellbook/concentration/end", {})}>
              End
            </button>
          )}
        </div>
      )}

      <div className="sb-seg sb-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "cast"} onClick={() => setTab("cast")}>Cast</button>
        <button type="button" role="tab" aria-selected={tab === "choose"} onClick={() => setTab("choose")}>
          {readOnly ? "All spells" : profile.mode === "known" ? "Learn" : "Prepare"}
        </button>
      </div>

      {err && <p className="error sb-err">{err}</p>}

      {tab === "cast" && (
        <>
          <Slots profile={profile} rem={rem} />
          {!readOnly && (
            <div className="sb-rests">
              <button type="button" className="secondary" disabled={busy} onClick={() => post("rest", { type: "short" })}>
                Short Rest
              </button>
              <button type="button" className="secondary" disabled={busy} onClick={() => post("rest", { type: "long" })}>
                Long Rest
              </button>
            </div>
          )}
          {favorites.length > 0 && (
            <div className="sb-quick" aria-label="Quick bar">
              {favorites.map((f) => {
                const s = idx.get(f);
                if (!s) return null;
                return (
                  <button
                    key={f}
                    type="button"
                    className="sb-quick-btn"
                    disabled={readOnly || busy || !canCastAny(s, profile, rem, castable.get(f), view.state)}
                    onClick={() => post("spellbook/cast", { slug: f })}
                    title={`Cast ${s.name}${s.data.level ? ` with a level ${s.data.level} slot` : ""}`}
                  >
                    <span>{s.name}</span>
                    <small>{s.data.level === 0 ? "cantrip" : ordinal(s.data.level)}</small>
                  </button>
                );
              })}
            </div>
          )}
          <CastList
            view={view}
            idx={idx}
            rem={rem}
            busy={busy}
            readOnly={readOnly}
            onCast={(body) => post("spellbook/cast", body)}
            onRoll={props.sessionId ? (kind, slug, castLevel) => rollSpell(kind, slug, castLevel) : undefined}
            onFavorite={(slug) =>
              save({ favorites: view.state.favorites.includes(slug) ? view.state.favorites.filter((x) => x !== slug) : [...view.state.favorites, slug] }, true)
            }
            onChoose={() => setTab("choose")}
          />
        </>
      )}

      {tab === "choose" && (
        <>
          {!readOnly && (view.subclasses.length > 0 || profile.landOptions.length > 0 || needsMiList(profile)) && (
            <div className="sb-options">
              {view.subclasses.length > 0 && (
                <label>
                  Subclass
                  <select
                    value={view.subclassSlug ?? ""}
                    disabled={busy || profile.level < view.subclassLevel}
                    onChange={(e) => save({ subclassSlug: e.target.value || null }, true)}
                  >
                    <option value="">{profile.level < view.subclassLevel ? `Chosen at level ${view.subclassLevel}` : "—"}</option>
                    {view.subclasses.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}
                  </select>
                </label>
              )}
              {profile.landOptions.length > 0 && (
                <label>
                  Land
                  <select value={state.options.land ?? ""} disabled={busy} onChange={(e) => save({ options: { ...state.options, land: e.target.value || null } }, true)}>
                    <option value="">Choose…</option>
                    {profile.landOptions.map((l) => <option key={l} value={l}>{cap(l)}</option>)}
                  </select>
                </label>
              )}
              {needsMiList(profile) && (
                <label>
                  Magic Initiate list
                  <select value={state.options.magicInitiateList ?? ""} disabled={busy} onChange={(e) => save({ options: { ...state.options, magicInitiateList: e.target.value || null } }, true)}>
                    <option value="">{profile.pools.some((p) => p.source === "Magic Initiate") ? "From background" : "Choose…"}</option>
                    <option value="cleric">Cleric</option>
                    <option value="druid">Druid</option>
                    <option value="wizard">Wizard</option>
                  </select>
                </label>
              )}
            </div>
          )}
          <SpellPicker profile={profile} state={state} spells={spells} onChange={setDraft} readOnly={readOnly} />
          {!readOnly && (
            <div className={`sb-savebar${dirty ? " show" : ""}`}>
              <button type="button" className="secondary" disabled={!dirty || busy} onClick={() => setDraft(null)}>
                Undo
              </button>
              <button
                type="button"
                disabled={!dirty || busy}
                onClick={() => save({ cantrips: state.cantrips, known: state.known, prepared: state.prepared, picks: state.picks })}
              >
                {busy ? "Saving…" : "Save spells"}
              </button>
            </div>
          )}
        </>
      )}
      {toast && <div className="sb-toast" role="status">{toast}</div>}
    </div>
  );
}

function needsMiList(profile: SpellcastingProfile) {
  return profile.notes.some((n) => n.startsWith("Magic Initiate")) || profile.pools.some((p) => p.source === "Magic Initiate");
}

function canCastAny(
  s: SpellEntity,
  profile: SpellcastingProfile,
  rem: { slots: Record<string, number>; pact: number },
  how: View["castable"][number] | undefined,
  state: SpellbookState,
) {
  if (!how || how.ritualOnly) return false;
  const lvl = s.data.level;
  if (lvl === 0) return true;
  if (how.freeCast && !state.freeUsed.includes(`${how.source}:${s.slug}`)) return true;
  if (profile.pact) return rem.pact > 0 && profile.pact.level >= lvl;
  return Object.entries(rem.slots).some(([l, n]) => Number(l) >= lvl && n > 0);
}

function Slots({ profile, rem }: { profile: SpellcastingProfile; rem: { slots: Record<string, number>; pact: number } }) {
  const levels = Object.keys(profile.slots).map(Number).sort((a, b) => a - b);
  if (!levels.length && !profile.pact) return null;
  return (
    <div className="sb-slots" aria-label="Spell slots">
      {levels.map((l) => (
        <div key={l} className="sb-slot-row">
          <span className="sb-slot-l">{ordinal(l)}</span>
          <span className="sb-pips">
            {Array.from({ length: profile.slots[String(l)] }).map((_, i) => (
              <i key={i} className={i < rem.slots[String(l)] ? "pip on" : "pip"} />
            ))}
          </span>
          <span className="sb-slot-n">{rem.slots[String(l)]}/{profile.slots[String(l)]}</span>
        </div>
      ))}
      {profile.pact && (
        <div className="sb-slot-row pact">
          <span className="sb-slot-l">Pact · {ordinal(profile.pact.level)}</span>
          <span className="sb-pips">
            {Array.from({ length: profile.pact.count }).map((_, i) => (
              <i key={i} className={i < rem.pact ? "pip on" : "pip"} />
            ))}
          </span>
          <span className="sb-slot-n">{rem.pact}/{profile.pact.count}</span>
        </div>
      )}
    </div>
  );
}

function CastList(props: {
  view: View;
  idx: Map<string, SpellEntity>;
  rem: { slots: Record<string, number>; pact: number };
  busy: boolean;
  readOnly: boolean;
  onCast: (body: { slug: string; slotLevel?: number; ritual?: boolean; free?: boolean }) => void;
  onRoll?: (kind: "spell_attack" | "spell_damage", slug: string, castLevel: number) => void;
  onFavorite: (slug: string) => void;
  onChoose: () => void;
}) {
  const { view, idx, rem } = props;
  const { profile } = view;
  const [upcast, setUpcast] = useState<Record<string, number>>({});
  const entries = view.castable
    .map((c) => ({ ...c, spell: idx.get(c.slug)! }))
    .filter((c) => c.spell)
    .sort((a, b) => a.spell.data.level - b.spell.data.level || Number(Boolean(a.ritualOnly)) - Number(Boolean(b.ritualOnly)) || a.spell.name.localeCompare(b.spell.name));
  if (!entries.length) {
    return (
      <div className="sb-empty">
        <p>Your spellbook is empty.</p>
        {!props.readOnly && <button type="button" onClick={props.onChoose}>Choose your spells</button>}
      </div>
    );
  }
  const groups = new Map<number, typeof entries>();
  for (const e of entries) {
    if (!groups.has(e.spell.data.level)) groups.set(e.spell.data.level, []);
    groups.get(e.spell.data.level)!.push(e);
  }
  return (
    <>
      {[...groups.entries()].map(([lvl, es]) => (
        <section key={lvl} className="sb-level">
          <h4 className="sb-level-h"><span>{LEVEL_LABEL(lvl)}</span></h4>
          {es.map((e) => {
            const s = e.spell;
            const fav = view.state.favorites.includes(s.slug);
            const slotLevels = profile.pact
              ? profile.pact.level >= lvl && rem.pact > 0 ? [profile.pact.level] : []
              : Object.entries(rem.slots).filter(([l, n]) => Number(l) >= lvl && n > 0).map(([l]) => Number(l));
            const chosen = upcast[s.slug] && slotLevels.includes(upcast[s.slug]) ? upcast[s.slug] : slotLevels[0];
            const freeKey = `${e.source}:${s.slug}`;
            const freeLeft = e.freeCast && !view.state.freeUsed.includes(freeKey);
            const ritualOk = s.data.ritual && (profile.edition === "2024" || profile.ritual !== "none" || e.ritualOnly);
            const badges = (
              <>
                {e.source !== profile.className && e.source !== "Spellbook" && <span className="sb-badge">{e.source}</span>}
                {e.ritualOnly && <span className="sb-badge">{s.data.ritual ? "In book · ritual" : "In book · not prepared"}</span>}
              </>
            );
            const actions = props.readOnly ? null : (
              <>
                <button type="button" className={`sb-star${fav ? " on" : ""}`} aria-pressed={fav} aria-label={fav ? "Remove from quick bar" : "Add to quick bar"} onClick={() => props.onFavorite(s.slug)}>
                  {fav ? "★" : "☆"}
                </button>
                {lvl === 0 ? (
                  <button type="button" className="sb-cast" disabled={props.busy} aria-label={`Cast ${s.name}`} title={`Cast ${s.name}`} onClick={() => props.onCast({ slug: s.slug })}>Cast</button>
                ) : e.ritualOnly && !s.data.ritual ? (
                  <button type="button" className="sb-cast secondary" disabled title="Prepare it on the Prepare tab (you can change prepared spells after a Long Rest)">
                    Not prepared
                  </button>
                ) : e.ritualOnly ? (
                  <button type="button" className="sb-cast secondary" disabled={props.busy || !ritualOk} onClick={() => props.onCast({ slug: s.slug, ritual: true })}>Ritual</button>
                ) : (
                  <button
                    type="button"
                    className="sb-cast"
                    disabled={props.busy || (!chosen && !freeLeft)}
                    aria-label={`Cast ${s.name}`}
                    title={!chosen && !freeLeft ? "No slots left — rest to recover them" : `Cast ${s.name}`}
                    onClick={() => (chosen ? props.onCast({ slug: s.slug, slotLevel: chosen }) : props.onCast({ slug: s.slug, free: true }))}
                  >
                    {chosen ? `Cast ${ordinal(chosen)}` : "Cast free"}
                  </button>
                )}
              </>
            );
            const mech = spellMechanics(s, lvl > 0 ? chosen ?? lvl : 0, profile ? { level: profile.level ?? 1 } : undefined);
            const area = spellArea(s);
            const rollBar =
              !props.readOnly && (props.onRoll || area) && (mech.attack || mech.damage || mech.heal || area) ? (
                <div className="sb-rollbar">
                  {props.onRoll && mech.attack && profile.attackBonus != null && (
                    <button type="button" className="secondary" onClick={() => props.onRoll!("spell_attack", s.slug, chosen ?? lvl)}>
                      <Icon name="d20" /> Attack +{profile.attackBonus}
                    </button>
                  )}
                  {props.onRoll && (mech.damage || mech.heal) && (
                    <button type="button" className="secondary" onClick={() => props.onRoll!("spell_damage", s.slug, lvl > 0 ? chosen ?? lvl : 0)}>
                      <Icon name="dice" /> {mech.damage ? `Damage ${mech.damage}` : `Healing ${mech.heal}`}
                    </button>
                  )}
                  {area && (
                    <button
                      type="button"
                      className="secondary"
                      title="Place this spell's area on the battle map"
                      onClick={() => window.dispatchEvent(new CustomEvent("tf:spell-template", { detail: { slug: s.slug, label: s.name, ...area } }))}
                    >
                      ◎ {area.sizeFt} ft {area.shape}
                    </button>
                  )}
                </div>
              ) : null;
            const footer =
              !props.readOnly && lvl > 0 && !e.ritualOnly ? (
                <div className="sb-castopts">
                  {slotLevels.length > 1 && (
                    <label>
                      Slot level
                      <select value={chosen} onChange={(ev) => setUpcast({ ...upcast, [s.slug]: Number(ev.target.value) })}>
                        {slotLevels.map((l) => <option key={l} value={l}>{ordinal(l)}{l > lvl ? " (upcast)" : ""}</option>)}
                      </select>
                    </label>
                  )}
                  {ritualOk && <button type="button" className="secondary" disabled={props.busy} onClick={() => props.onCast({ slug: s.slug, ritual: true })}>Cast as ritual (no slot)</button>}
                  {e.freeCast && (
                    <button type="button" className="secondary" disabled={props.busy || !freeLeft} onClick={() => props.onCast({ slug: s.slug, free: true })}>
                      {freeLeft ? `Free cast (${e.source})` : "Free cast used — Long Rest"}
                    </button>
                  )}
                </div>
              ) : null;
            return (
              <SpellCard
                key={s.slug}
                spell={s}
                profile={profile}
                castLevel={lvl > 0 ? chosen ?? lvl : 0}
                badges={badges}
                actions={actions}
                footer={
                  rollBar || footer ? (
                    <>
                      {rollBar}
                      {footer}
                    </>
                  ) : null
                }
                dimmed={Boolean(e.ritualOnly)}
              />
            );
          })}
        </section>
      ))}
    </>
  );
}
