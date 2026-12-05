import { useMemo, useState } from "react";
import { offlineSheet as O } from "@tableforge/shared";
import { offlinePlay as P } from "@tableforge/shared";
import { deleteCharacter, loadCharacters, PENDING_IMPORT, saveCharacter } from "./store";
import { PlaySheet } from "./PlaySheet";
import { Dice3DLayer } from "../../dice3d/Dice3DLayer";
import "./offline.css";

type C = O.OfflineCharacter;
type Ab = O.Ab;
const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const AB_NAME: Record<Ab, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const skillName = (s: string) => O.srd.skills[s]?.name ?? s;
const ord = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;

/** Offline characters: works with no DM connection. Rules + numbers come from the bundled SRD 5.1 engine. */
export function OfflineCharacters(props: { onBringToGame?: (code: string) => void; onBack?: () => void }) {
  const [list, setList] = useState(loadCharacters);
  const [mode, setMode] = useState<{ k: "list" } | { k: "new" } | { k: "sheet"; id: string } | { k: "level"; id: string }>({ k: "list" });
  const refresh = () => setList(loadCharacters());
  const cur = "id" in mode ? list.find((c) => c.id === mode.id) : undefined;

  return <>{typeof window !== "undefined" && <Dice3DLayer variant="phone" />}{body()}</>;
  function body() {
  if (mode.k === "new") return <Builder onCancel={() => setMode({ k: "list" })} onSaved={(c) => { refresh(); setMode({ k: "sheet", id: c.id }); }} />;
  if (mode.k === "sheet" && cur) return <Sheet c={cur} onBack={() => { refresh(); setMode({ k: "list" }); }} onLevelUp={() => setMode({ k: "level", id: cur.id })} onBringToGame={props.onBringToGame} onChange={refresh} />;
  if (mode.k === "level" && cur) return <LevelUp c={cur} onDone={() => { refresh(); setMode({ k: "sheet", id: cur.id }); }} />;
  return (
    <div className="layout oc">
      <div className="row oc-head">
        <h2>My characters</h2>
        {props.onBack && <button className="secondary" onClick={props.onBack}>Back</button>}
      </div>
      <p className="muted">Works offline. Built on the D&amp;D 5e 2014 rules (SRD 5.1); every number is calculated and checked for you.</p>
      <button onClick={() => setMode({ k: "new" })} data-testid="oc-new">+ New character</button>
      <button className="secondary" onClick={() => {
        const code = prompt("Paste a character code (tfc1_…)");
        if (!code) return;
        try { const c = O.decodeOfflineSheet(code); const e = saveCharacter({ ...c, id: c.id || `oc_${Date.now()}` }); if (e.length) alert(e.join("\n")); refresh(); } catch (e: any) { alert(e.message); }
      }}>Import code</button>
      <label className="secondary oc-filebtn">Import file<input type="file" accept=".json,application/json" hidden onChange={async (e) => {
        const f = e.target.files?.[0]; if (!f) return;
        const r = P.importFile(await f.text());
        if (!r.c) return alert(r.errors.join("\n"));
        const ex = loadCharacters().some((x) => x.id === r.c!.id);
        saveCharacter(ex && !confirm(`${r.c.name} is already on this phone. Replace it?`) ? { ...r.c, id: `oc_${Date.now().toString(36)}` } : r.c); refresh();
      }} /></label>
      <ul className="oc-list">
        {list.map((c) => { const d = O.deriveSheet(c); return (
          <li key={c.id}><button className="oc-card" onClick={() => setMode({ k: "sheet", id: c.id })}>
            <span className="oc-mini">{c.portrait ? <img src={c.portrait} alt="" /> : (c.name || "?").slice(0, 1)}</span>
            <strong>{c.name}</strong><span className="muted">{(O.raceOf(c)?.name ?? c.customRace?.name)} · {d.classLine}</span>
            <span>HP {c.currentHp ?? d.maxHp}/{d.maxHp} · AC {d.ac}</span>
          </button></li>); })}
        {!list.length && <li className="muted">No characters yet.</li>}
      </ul>
      <p className="muted oc-text" style={{ fontSize: ".75rem" }}>{O.SRD51_ATTRIBUTION} Only SRD options are built in (one subclass per class, the Acolyte background, the Grappler feat, nine races); add others from your own book by name and the app still checks the numbers.</p>
    </div>
  );
}
}

// ------------------------------------------------------------------------------------------
function Pick(props: { label: string; options: { v: string; l: string; disabled?: boolean }[]; value: string[]; count: number; onChange: (v: string[]) => void }) {
  const toggle = (v: string) => {
    const has = props.value.includes(v);
    if (has) props.onChange(props.value.filter((x) => x !== v));
    else if (props.count === 1) props.onChange([v]);
    else if (props.value.length < props.count) props.onChange([...props.value, v]);
  };
  return (
    <fieldset className="oc-pick">
      <legend>{props.label} <span className={props.value.length === props.count ? "ok" : "need"}>{props.value.length}/{props.count}</span></legend>
      <div className="oc-chips">
        {props.options.map((o) => (
          <button type="button" key={o.v} disabled={o.disabled && !props.value.includes(o.v)} className={props.value.includes(o.v) ? "chip on" : "chip"} onClick={() => toggle(o.v)}>{o.l}</button>
        ))}
      </div>
    </fieldset>
  );
}
const spellOpts = (list: { slug: string; name: string; level: number }[]) => list.map((s) => ({ v: s.slug, l: s.level ? `${s.name} (${ord(s.level)})` : s.name }));

export function Builder(props: { onCancel: () => void; onSaved: (c: C) => void }) {
  const [c, setC] = useState<C>(() => O.suggestNewCharacter("fighter", { name: "" }));
  const [equipPicks, setEquipPicks] = useState<number[]>([]);
  const [anyPicks, setAnyPicks] = useState<Record<number, string[]>>({});
  const [customRace, setCustomRace] = useState(false);
  const [customBg, setCustomBg] = useState(false);
  const set = (f: (x: C) => void) => setC((p) => { const n = clone(p); f(n); return n; });
  const k = c.classes[0];
  const cd = O.srd.classes[k.slug];
  const race = O.raceOf(c);
  const d = useMemo(() => { try { return O.deriveSheet(c); } catch { return null; } }, [c]);
  const errors = useMemo(() => O.validateCharacter(c), [c]);
  const sc = d?.spellcasting[0];
  const bgSkills = c.customBackground?.skills ?? O.srd.backgrounds[c.background]?.skills ?? [];
  const otherSkills = [...bgSkills, ...(race?.skills ?? []), ...(c.raceSkillChoices ?? [])];
  const changeClass = (slug: string) => setC((p) => {
    const n = O.suggestNewCharacter(slug, { name: p.name, race: p.race, subrace: p.subrace, background: p.background, raceAbilityChoices: p.raceAbilityChoices, raceSkillChoices: p.raceSkillChoices, raceCantrip: p.raceCantrip, customRace: p.customRace, customBackground: p.customBackground });
    return n;
  });
  const equipment = O.startingEquipment(k.slug, c.background, equipPicks, anyPicks);
  const save = () => {
    const n = clone(c);
    n.equipment = equipment.items;
    n.gold = equipment.gold;
    const armor = Object.entries(O.srd.armor).filter(([, a]) => a.category !== "shield" && n.equipment.includes(a.name));
    n.armor = armor.length ? armor[0][0] : null;
    n.shield = n.equipment.includes("Shield");
    if (O.validateCharacter(n).some((e) => /armor|shield/i.test(e))) { n.armor = null; n.shield = false; }
    const inv = P.ensureInventory(n);
    inv.currentHp = O.deriveSheet(inv).maxHp;
    const e = saveCharacter(inv);
    if (e.length) return alert(e.join("\n"));
    props.onSaved(inv);
  };
  const pbSpent = O.pointBuySpent(c.base);

  return (
    <div className="layout oc">
      <div className="row oc-head"><h2>New character</h2><button className="secondary" onClick={props.onCancel}>Cancel</button></div>
      <section className="panel">
        <label>Name <input value={c.name} onChange={(e) => set((n) => { n.name = e.target.value; })} placeholder="e.g. Durek" maxLength={40} /></label>
      </section>

      <section className="panel">
        <h3>1. Race</h3>
        <select value={customRace ? "__custom" : c.race} onChange={(e) => {
          const v = e.target.value;
          if (v === "__custom") { setCustomRace(true); set((n) => { n.customRace = { name: "", bonuses: {}, speed: 30, skills: [] }; n.race = "custom"; n.subrace = null; n.raceAbilityChoices = []; n.raceSkillChoices = []; }); return; }
          setCustomRace(false);
          set((n) => { n.customRace = null; n.race = v; n.subrace = O.srd.races[v].subraces[0]?.slug ?? null; n.raceAbilityChoices = []; n.raceSkillChoices = []; n.raceCantrip = n.subrace === "high-elf" ? "fire-bolt" : null; });
        }}>
          {Object.entries(O.srd.races).map(([s, r]) => <option key={s} value={s}>{r.name}</option>)}
          <option value="__custom">Other race (from your book)…</option>
        </select>
        {race && race.subraces.length > 0 && (
          <select value={c.subrace ?? ""} onChange={(e) => set((n) => { n.subrace = e.target.value; n.raceCantrip = e.target.value === "high-elf" ? "fire-bolt" : null; })}>
            {race.subraces.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}
          </select>
        )}
        {race && <p className="muted">{Object.entries(race.bonuses).map(([a, b]) => `${a.toUpperCase()} +${b}`).join(", ")}{race.subraces.find((s) => s.slug === c.subrace) ? `, ${Object.entries(race.subraces.find((s) => s.slug === c.subrace)!.bonuses).map(([a, b]) => `${a.toUpperCase()} +${b}`).join(", ")}` : ""} · speed {race.speed} ft · {race.traits.map((t) => O.srd.traits[t]?.name ?? t).join(", ")}</p>}
        {race?.bonusOptions && <Pick label={`+${race.bonusOptions.amount} to`} count={race.bonusOptions.choose} value={c.raceAbilityChoices ?? []} options={race.bonusOptions.from.map((a) => ({ v: a, l: a.toUpperCase() }))} onChange={(v) => set((n) => { n.raceAbilityChoices = v as Ab[]; })} />}
        {c.race === "half-elf" && <Pick label="Skill Versatility" count={2} value={c.raceSkillChoices ?? []} options={Object.keys(O.srd.skills).map((s) => ({ v: s, l: skillName(s), disabled: [...k.skills, ...bgSkills].includes(s) }))} onChange={(v) => set((n) => { n.raceSkillChoices = v; })} />}
        {c.subrace === "high-elf" && <label>High Elf cantrip <select value={c.raceCantrip ?? ""} onChange={(e) => set((n) => { n.raceCantrip = e.target.value; })}>{O.srd.spells.filter((s) => s.level === 0 && s.classes.includes("wizard")).map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}</select></label>}
        {customRace && c.customRace && (
          <div className="oc-custom">
            <p className="muted">Not in the free SRD: type it from your book. Bonuses are checked (2014 races give +3 total).</p>
            <input placeholder="Race name" value={c.customRace.name} onChange={(e) => set((n) => { n.customRace!.name = e.target.value; })} />
            <div className="oc-abgrid">{O.ABS.map((a) => <label key={a}>{a.toUpperCase()} <input type="number" min={-2} max={2} value={c.customRace!.bonuses[a] ?? 0} onChange={(e) => set((n) => { n.customRace!.bonuses[a] = Number(e.target.value); })} /></label>)}</div>
            <label>Speed <input type="number" step={5} value={c.customRace.speed} onChange={(e) => set((n) => { n.customRace!.speed = Number(e.target.value); })} /></label>
          </div>
        )}
      </section>

      <section className="panel">
        <h3>2. Class</h3>
        <select value={k.slug} onChange={(e) => changeClass(e.target.value)}>
          {O.CLASS_SLUGS.map((s) => <option key={s} value={s}>{O.srd.classes[s].name} (d{O.srd.classes[s].hitDie})</option>)}
        </select>
        <p className="muted">Saves: {cd.saves.map((s) => s.toUpperCase()).join(", ")} · {cd.proficiencies.join(", ")}</p>
        <Pick label="Class skills" count={cd.skillChoices.choose} value={k.skills} options={cd.skillChoices.from.map((s) => ({ v: s, l: skillName(s), disabled: otherSkills.includes(s) }))} onChange={(v) => set((n) => { n.classes[0].skills = v; })} />
        {k.subclass && <p>Subclass at level 1: <strong>{cd.subclass.name}</strong> (the SRD option){" "}
          <button type="button" className="ghost" onClick={() => { const nm = prompt(`Other ${cd.name} subclass name (from your book)`); if (nm) set((n) => { n.classes[0].subclass = null; n.classes[0].customSubclass = nm; }); }}>use another</button></p>}
        {k.customSubclass && <p>Subclass: <strong>{k.customSubclass}</strong> (entered by you, confirm features with your DM) <button className="ghost" type="button" onClick={() => set((n) => { n.classes[0].customSubclass = null; n.classes[0].subclass = cd.subclass.slug; })}>use SRD</button></p>}
        {O.levelRow(k.slug, 1).features.concat(k.subclass ? O.levelRow(k.slug, 1).subclassFeatures : []).map((f) => {
          const ch = O.srd.features[f]?.choice;
          if (O.EXPERTISE_FEATURES[f]) return <Pick key={f} label={O.featureName(f)} count={O.EXPERTISE_FEATURES[f]} value={k.expertise?.[f] ?? []} options={[...k.skills, ...otherSkills, ...(k.slug === "rogue" ? ["thieves-tools"] : [])].map((s) => ({ v: s, l: s === "thieves-tools" ? "Thieves' tools" : skillName(s) }))} onChange={(v) => set((n) => { n.classes[0].expertise = { ...(n.classes[0].expertise ?? {}), [f]: v }; })} />;
          if (ch?.options && ch.kind !== "invocations") return <Pick key={f} label={O.featureName(f)} count={ch.choose} value={k.featureChoices?.[f] ?? []} options={ch.options.map((o) => ({ v: o.slug, l: o.name.replace(/^.*?: /, "") }))} onChange={(v) => set((n) => { n.classes[0].featureChoices = { ...(n.classes[0].featureChoices ?? {}), [f]: v }; })} />;
          return null;
        })}
      </section>

      <section className="panel">
        <h3>3. Background</h3>
        <select value={customBg ? "__custom" : c.background} onChange={(e) => {
          if (e.target.value === "__custom") { setCustomBg(true); set((n) => { n.customBackground = { name: "", skills: [] }; n.background = "custom"; }); }
          else { setCustomBg(false); set((n) => { n.customBackground = null; n.background = e.target.value; }); }
        }}>
          {Object.entries(O.srd.backgrounds).map(([s, b]) => <option key={s} value={s}>{b.name}</option>)}
          <option value="__custom">Other background (from your book)…</option>
        </select>
        {!customBg && O.srd.backgrounds[c.background] && <p className="muted">Skills: {O.srd.backgrounds[c.background].skills.map(skillName).join(", ")} · Feature: {O.srd.backgrounds[c.background].feature.name}</p>}
        {customBg && c.customBackground && <>
          <input placeholder="Background name" value={c.customBackground.name} onChange={(e) => set((n) => { n.customBackground!.name = e.target.value; })} />
          <Pick label="Background skills" count={2} value={c.customBackground.skills} options={Object.keys(O.srd.skills).map((s) => ({ v: s, l: skillName(s), disabled: k.skills.includes(s) }))} onChange={(v) => set((n) => { n.customBackground!.skills = v; })} />
        </>}
      </section>

      <section className="panel">
        <h3>4. Ability scores</h3>
        <div className="row">
          {(["standard", "pointbuy", "manual"] as const).map((m) => (
            <label key={m} className="oc-radio"><input type="radio" checked={c.abilityMethod === m} onChange={() => set((n) => { n.abilityMethod = m; if (m === "pointbuy") n.base = { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 }; if (m === "standard") n.base = O.suggestNewCharacter(k.slug).base; })} />
              {m === "standard" ? "Standard array" : m === "pointbuy" ? "Point buy (27)" : "Rolled / manual"}</label>
          ))}
        </div>
        {c.abilityMethod === "pointbuy" && <p className={pbSpent > 27 ? "error" : "muted"}>Points spent: {pbSpent}/27</p>}
        <div className="oc-abgrid">
          {O.ABS.map((a) => (
            <label key={a}>{a.toUpperCase()}
              {c.abilityMethod === "standard" ? (
                <select value={c.base[a]} onChange={(e) => set((n) => { const v = Number(e.target.value); const other = O.ABS.find((b) => b !== a && n.base[b] === v); if (other) n.base[other] = n.base[a]; n.base[a] = v; })}>
                  {[15, 14, 13, 12, 10, 8].map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              ) : (
                <input type="number" min={c.abilityMethod === "pointbuy" ? 8 : 3} max={c.abilityMethod === "pointbuy" ? 15 : 18} value={c.base[a]} onChange={(e) => set((n) => { n.base[a] = Number(e.target.value); })} />
              )}
              {d && <span className="muted">→ {d.abilities[a]} ({sign(d.mods[a])})</span>}
            </label>
          ))}
        </div>
      </section>

      {sc && (
        <section className="panel">
          <h3>5. Spells</h3>
          <p className="muted">{sc.math}</p>
          {sc.cantrips > 0 && <Pick label="Cantrips" count={sc.cantrips} value={k.cantrips ?? []} options={spellOpts(O.srd.spells.filter((s) => s.level === 0 && s.classes.includes(k.slug)))} onChange={(v) => set((n) => { n.classes[0].cantrips = v; })} />}
          {sc.known != null && sc.known > 0 && <Pick label="Spells known" count={sc.known} value={k.spells ?? []} options={spellOpts(O.srd.spells.filter((s) => s.level === 1 && (s.classes.includes(k.slug) || sc.extraList.includes(s.slug))))} onChange={(v) => set((n) => { n.classes[0].spells = v; })} />}
          {sc.spellbookMin != null && <Pick label="Spellbook (6 first-level spells)" count={6} value={k.spells ?? []} options={spellOpts(O.srd.spells.filter((s) => s.level === 1 && s.classes.includes("wizard")))} onChange={(v) => set((n) => { n.classes[0].spells = v; n.classes[0].prepared = (n.classes[0].prepared ?? []).filter((x) => v.includes(x)); })} />}
          {sc.prepared != null && <Pick label="Prepared today" count={sc.prepared} value={k.prepared ?? []} options={spellOpts((k.slug === "wizard" ? O.srd.spells.filter((s) => (k.spells ?? []).includes(s.slug)) : O.srd.spells.filter((s) => s.level === 1 && s.classes.includes(k.slug))).filter((s) => !sc.alwaysPrepared.includes(s.slug)))} onChange={(v) => set((n) => { n.classes[0].prepared = v; })} />}
          {sc.alwaysPrepared.length > 0 && <p className="muted">Always prepared: {sc.alwaysPrepared.map(O.spellName).join(", ")}</p>}
        </section>
      )}

      <section className="panel">
        <h3>{sc ? 6 : 5}. Starting equipment</h3>
        {cd.equipmentOptions.map((o, i) => (
          <div key={i} className="oc-equip">
            <select value={equipPicks[i] ?? 0} onChange={(e) => { const p = [...equipPicks]; p[i] = Number(e.target.value); setEquipPicks(p); }}>
              {o.choices.map((ch, j) => <option key={j} value={j}>{ch}</option>)}
            </select>
            {(o.choices[equipPicks[i] ?? 0] ?? "").includes("any ") && (
              <select value={anyPicks[i]?.[0] ?? O.defaultAnyPick((o.choices[equipPicks[i] ?? 0] ?? "").split(/, (?=\d+ × |[A-Z]|any )/).find((x) => x.startsWith("any ")) ?? "")[0] ?? ""} onChange={(e) => setAnyPicks({ ...anyPicks, [i]: [e.target.value] })}>
                <option value="">pick…</option>
                {Object.values(O.srd.weapons).filter((w) => (o.choices[equipPicks[i] ?? 0] ?? "").toLowerCase().includes(w.category)).map((w) => <option key={w.name}>{w.name}</option>)}
                {Object.values(O.srd.weapons).every((w) => !(o.choices[equipPicks[i] ?? 0] ?? "").toLowerCase().includes(w.category)) && ["Lute", "Flute", "Drum", "Holy symbol (amulet)", "Component pouch", "Arcane focus (crystal)", "Druidic focus (sprig of mistletoe)"].map((x) => <option key={x}>{x}</option>)}
              </select>
            )}
          </div>
        ))}
        <p className="muted">{equipment.items.join(", ")}{equipment.gold ? ` · ${equipment.gold} gp` : ""}</p>
      </section>

      {d && (
        <section className="panel oc-summary">
          <h3>Your numbers</h3>
          <div className="oc-stats">
            <span>HP <b>{d.maxHp}</b></span><span>AC <b>{d.ac}</b>*</span><span>Prof <b>{sign(d.pb)}</b></span><span>Init <b>{sign(d.initiative)}</b></span><span>Speed <b>{d.speed}</b></span><span>Passive Perception <b>{d.passivePerception}</b></span>
          </div>
          <p className="muted">{d.hpMath}. *AC before armor from your equipment.</p>
        </section>
      )}
      {errors.length > 0 && <ul className="oc-errors">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      <button disabled={errors.length > 0} onClick={save} data-testid="oc-save">Save character</button>
    </div>
  );
}

// ------------------------------------------------------------------------------------------
export function Sheet(props: { c: C; onBack: () => void; onLevelUp: () => void; onBringToGame?: (code: string) => void; onChange: () => void }) {
  const owed = props.c.pendingLevelUps ?? 0;
  return <>
    {owed > 0 && <div className="panel oc-owed" role="status" data-testid="oc-owed">The DM granted {owed} level{owed > 1 ? "s" : ""} in the game. <button onClick={props.onLevelUp}>Level up</button></div>}
    <PlaySheet c={props.c} save={(n) => { const e = saveCharacter(n); if (!e.length) props.onChange(); return e; }} onBack={props.onBack} onLevelUp={props.onLevelUp} onBringToGame={props.onBringToGame} onDelete={() => { deleteCharacter(props.c.id); props.onBack(); }} />
  </>;
}

// ------------------------------------------------------------------------------------------
export function LevelUp(props: { c: C; onDone: () => void }) {
  const c = props.c;
  const [cls, setCls] = useState(c.classes[c.classes.length - 1].slug);
  const plan = useMemo(() => O.planLevelUp(c, cls), [c, cls]);
  const [pick, setPick] = useState<O.LevelUpPick>(() => O.suggestLevelUp(c, cls));
  const [err, setErr] = useState<string[]>([]);
  const upd = (f: (p: O.LevelUpPick) => void) => setPick((p) => { const n = clone(p); f(n); return n; });
  const choose = (s: string) => { setCls(s); setErr([]); try { setPick(O.suggestLevelUp(c, s)); } catch { setPick({ classSlug: s, hp: { method: "average" } }); } };
  const k = c.classes.find((x) => x.slug === cls);
  const preview = useMemo(() => { try { return O.deriveSheet(O.applyOfflineLevelUp(c, pick)); } catch { return null; } }, [c, pick]);
  const sim = useMemo(() => { const n = clone(c); const kk = n.classes.find((x) => x.slug === cls); if (kk) kk.level++; else n.classes.push({ slug: cls, level: 1, skills: [] }); if (plan.needSubclass && pick.subclass) n.classes.find((x) => x.slug === cls)!.subclass = pick.subclass; return n; }, [c, cls, plan.needSubclass, pick.subclass]);
  const scAfter = useMemo(() => { try { return O.deriveSheet(sim).spellcasting.find((s) => s.classSlug === cls); } catch { return undefined; } }, [sim, cls]);
  const learnable = scAfter ? O.srd.spells.filter((s) => s.level >= 1 && s.level <= scAfter.maxSpellLevel && (s.classes.includes(cls) || scAfter.extraList.includes(s.slug))) : [];
  const known = [...(k?.spells ?? [])];
  const finish = () => {
    try { const n = O.applyOfflineLevelUp(c, pick); const e = saveCharacter(n); if (e.length) return setErr(e); props.onDone(); }
    catch (e: any) { setErr(e.errors ?? [e.message]); }
  };
  const asi = pick.asi;
  const { scores } = O.finalAbilities(c);
  return (
    <div className="layout oc">
      <div className="row oc-head"><h2>Level up {c.name}</h2><button className="secondary" onClick={props.onDone}>Cancel</button></div>
      <section className="panel">
        <h3>Class for level {plan.newTotal}</h3>
        <select value={cls} onChange={(e) => choose(e.target.value)}>
          {O.CLASS_SLUGS.map((s) => { const p = O.planLevelUp(c, s); const kk = c.classes.find((x) => x.slug === s); return <option key={s} value={s} disabled={p.blocked.length > 0}>{O.srd.classes[s].name} {kk ? `${kk.level} → ${kk.level + 1}` : "(multiclass)"}{p.blocked.length ? " – needs " + p.blocked.join("; ").replace(/.*need /, "") : ""}</option>; })}
        </select>
        {plan.isNewClass && <p className="muted">Multiclassing gives: {plan.multiclassProficiencies.join(", ") || "no new armor/weapon proficiencies"}. Saving throws stay from your first class.</p>}
        {plan.blocked.length > 0 && <p className="error">{plan.blocked.join(". ")}</p>}
      </section>
      <section className="panel">
        <h3>1. Hit points (d{plan.hitDie})</h3>
        <label className="oc-radio"><input type="radio" checked={pick.hp.method === "average"} onChange={() => upd((p) => { p.hp = { method: "average" }; })} /> Take the average: {plan.average}</label>
        <label className="oc-radio"><input type="radio" checked={pick.hp.method === "roll"} onChange={() => upd((p) => { p.hp = { method: "roll", roll: 1 + Math.floor(Math.random() * plan.hitDie) }; })} /> Roll d{plan.hitDie}{pick.hp.method === "roll" ? `: rolled ` : ""}</label>
        {pick.hp.method === "roll" && <input type="number" min={1} max={plan.hitDie} value={pick.hp.roll ?? 1} onChange={(e) => upd((p) => { p.hp.roll = Number(e.target.value); })} aria-label="Your roll" />}
        <p className="muted">Plus your CON modifier ({sign(O.mod(scores.con))}), minimum 1.</p>
      </section>
      {(plan.features.length > 0 || plan.subclassFeatures.length > 0) && (
        <section className="panel">
          <h3>2. New features</h3>
          {[...plan.features, ...plan.subclassFeatures].map((f) => <details key={f.slug}><summary>{f.name}</summary><p className="oc-text">{f.text}</p></details>)}
        </section>
      )}
      {plan.needSubclass && (
        <section className="panel">
          <h3>Subclass</h3>
          <label className="oc-radio"><input type="radio" checked={!!pick.subclass} onChange={() => upd((p) => { p.subclass = plan.subclassOption.slug; p.customSubclass = null; })} /> {plan.subclassOption.name} <small className="muted">(SRD)</small></label>
          <label className="oc-radio"><input type="radio" checked={!pick.subclass} onChange={() => upd((p) => { p.subclass = null; p.customSubclass = p.customSubclass ?? ""; })} /> Another subclass from your book</label>
          {!pick.subclass && <input placeholder="Subclass name" value={pick.customSubclass ?? ""} onChange={(e) => upd((p) => { p.customSubclass = e.target.value; })} />}
        </section>
      )}
      {plan.multiclassSkill && <section className="panel"><Pick label="Multiclass skill" count={1} value={pick.multiclassSkills ?? []} options={plan.multiclassSkill.from.map((s) => ({ v: s, l: skillName(s) }))} onChange={(v) => upd((p) => { p.multiclassSkills = v; })} /></section>}
      {plan.asi && (
        <section className="panel">
          <h3>Ability Score Improvement or feat</h3>
          <div className="row">
            <label className="oc-radio"><input type="radio" checked={asi?.kind === "asi"} onChange={() => upd((p) => { p.asi = O.suggestAsi(c, cls); })} /> +2 / +1+1</label>
            <label className="oc-radio"><input type="radio" checked={asi?.kind === "feat"} onChange={() => upd((p) => { p.asi = { kind: "feat", feat: "grappler" }; })} /> Grappler (SRD feat)</label>
            <label className="oc-radio"><input type="radio" checked={asi?.kind === "custom-feat"} onChange={() => upd((p) => { p.asi = { kind: "custom-feat", name: "" }; })} /> Other feat from your book</label>
          </div>
          {asi?.kind === "asi" && <div className="oc-abgrid">{O.ABS.map((a) => <label key={a}>{a.toUpperCase()} {scores[a]}<select value={asi.plus[a] ?? 0} onChange={(e) => upd((p) => { (p.asi as any).plus[a] = Number(e.target.value); })}>{[0, 1, 2].map((v) => <option key={v} value={v} disabled={scores[a] + v > 20}>+{v}</option>)}</select></label>)}</div>}
          {asi?.kind === "custom-feat" && <div className="oc-custom">
            <input placeholder="Feat name (e.g. Tough)" value={asi.name} onChange={(e) => upd((p) => { (p.asi as any).name = e.target.value; })} />
            <label>Ability +1 to <select value={Object.keys(asi.plus ?? {})[0] ?? ""} onChange={(e) => upd((p) => { (p.asi as any).plus = e.target.value ? { [e.target.value]: 1 } : {}; })}><option value="">none</option>{O.ABS.map((a) => <option key={a} value={a} disabled={scores[a] >= 20}>{a.toUpperCase()}</option>)}</select></label>
            <label>Extra HP per level <input type="number" min={0} max={2} value={asi.hpPerLevel ?? 0} onChange={(e) => upd((p) => { (p.asi as any).hpPerLevel = Number(e.target.value); })} /></label>
          </div>}
        </section>
      )}
      {plan.expertise.map((e) => <section className="panel" key={e.feature}><Pick label={O.featureName(e.feature)} count={e.count} value={pick.expertise?.[e.feature] ?? []} options={Object.entries(O.deriveSheet(c).skills).filter(([s, v]) => (v.proficient || (pick.multiclassSkills ?? []).includes(s)) && !v.expertise).map(([s]) => ({ v: s, l: skillName(s) })).concat(cls === "rogue" ? [{ v: "thieves-tools", l: "Thieves' tools" }] : [])} onChange={(v) => upd((p) => { p.expertise = { ...(p.expertise ?? {}), [e.feature]: v }; })} /></section>)}
      {plan.featureChoices.map((f) => <section className="panel" key={f.feature}><Pick label={f.name} count={f.count} value={pick.featureChoices?.[f.feature] ?? []} options={f.options.map((o) => ({ v: o.slug, l: o.name.replace(/^.*?: /, ""), disabled: Object.values(k?.featureChoices ?? {}).flat().includes(o.slug) }))} onChange={(v) => upd((p) => { p.featureChoices = { ...(p.featureChoices ?? {}), [f.feature]: v }; })} /></section>)}
      {plan.invocations && <section className="panel"><Pick label={`Eldritch Invocations (${plan.invocations.total} known; you may swap one)`} count={plan.invocations.total} value={pick.invocations ?? []} options={plan.invocations.options.map((o) => ({ v: o.slug, l: o.name.replace(/^.*?: /, "") }))} onChange={(v) => upd((p) => { p.invocations = v; })} /></section>}
      {scAfter && (
        <section className="panel">
          <h3>Spells</h3>
          <p className="muted">New level: up to {ord(Math.max(1, scAfter.maxSpellLevel))}-level spells · DC {scAfter.saveDc} · attack {sign(scAfter.attack)}</p>
          {plan.cantripsAdd > 0 && <Pick label="New cantrips" count={plan.cantripsAdd} value={pick.cantripsAdd ?? []} options={spellOpts(O.srd.spells.filter((s) => s.level === 0 && s.classes.includes(cls) && !(k?.cantrips ?? []).includes(s.slug)))} onChange={(v) => upd((p) => { p.cantripsAdd = v; })} />}
          {(plan.spellsKnownAdd > 0 || plan.spellbookAdd > 0) && <Pick label={plan.spellbookAdd ? "Copy into spellbook" : "New spells known"} count={plan.spellsKnownAdd || plan.spellbookAdd} value={pick.spellsAdd ?? []} options={spellOpts(learnable.filter((s) => !known.includes(s.slug)))} onChange={(v) => upd((p) => { p.spellsAdd = v; })} />}
          {plan.canReplaceKnown && known.length > 0 && (
            <div className="oc-equip"><span>Swap one known spell (optional):</span>
              <select value={pick.replace?.out ?? ""} onChange={(e) => upd((p) => { p.replace = e.target.value ? { out: e.target.value, in: p.replace?.in ?? "" } : null; })}><option value="">keep all</option>{known.map((s) => <option key={s} value={s}>{O.spellName(s)}</option>)}</select>
              {pick.replace && <select value={pick.replace.in} onChange={(e) => upd((p) => { p.replace!.in = e.target.value; })}><option value="">for…</option>{learnable.filter((s) => !known.includes(s.slug) && !(pick.spellsAdd ?? []).includes(s.slug)).map((s) => <option key={s.slug} value={s.slug}>{s.name} ({ord(s.level)})</option>)}</select>}
            </div>
          )}
          {plan.secretsAdd > 0 && <Pick label="Magical Secrets (any class list)" count={plan.secretsAdd} value={pick.secretsAdd ?? []} options={spellOpts(O.srd.spells.filter((s) => s.level <= scAfter.maxSpellLevel && !known.includes(s.slug)))} onChange={(v) => upd((p) => { p.secretsAdd = v; })} />}
          {plan.arcanumLevel && <label>Mystic Arcanum ({ord(plan.arcanumLevel)} level) <select value={pick.arcanum ?? ""} onChange={(e) => upd((p) => { p.arcanum = e.target.value; })}>{O.srd.spells.filter((s) => s.level === plan.arcanumLevel && s.classes.includes("warlock")).map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}</select></label>}
          {scAfter.prepared != null && <Pick label="Prepared spells" count={scAfter.prepared} value={pick.prepared ?? []} options={spellOpts((cls === "wizard" ? O.srd.spells.filter((s) => [...known, ...(pick.spellsAdd ?? [])].includes(s.slug)) : learnable).filter((s) => !scAfter.alwaysPrepared.includes(s.slug)))} onChange={(v) => upd((p) => { p.prepared = v; })} />}
        </section>
      )}
      <section className="panel oc-summary">
        <h3>What changes</h3>
        <p>Proficiency bonus {sign(plan.pbBefore)} → <b>{sign(plan.pbAfter)}</b></p>
        {plan.slotsAfter.some(Boolean) && <p>Spell slots {plan.slotsBefore.filter(Boolean).join("/") || "none"} → <b>{plan.slotsAfter.filter(Boolean).join("/")}</b></p>}
        {preview && <p>HP {O.deriveSheet(c).maxHp} → <b>{preview.maxHp}</b> · AC {preview.ac} · Passive Perception {preview.passivePerception}{preview.spellcasting.map((s) => ` · ${O.srd.classes[s.classSlug].name} DC ${s.saveDc}`).join("")}</p>}
      </section>
      {err.length > 0 && <ul className="oc-errors">{err.map((e) => <li key={e}>{e}</li>)}</ul>}
      <button onClick={finish} disabled={plan.blocked.length > 0} data-testid="oc-finish">Finish level {plan.newTotal}</button>
    </div>
  );
}
export { PENDING_IMPORT };
