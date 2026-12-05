import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { itemArtUrl, offlineSheet as O, offlinePlay as P } from "@tableforge/shared";
import { artSrc } from "../../art-src";
import { diceBus, throwFromRoll } from "../../dice3d/bus";
import { Compendium, loadCompendium } from "./Compendium";
import { PaperDoll } from "../hud/PaperDoll";

type C = O.OfflineCharacter;
type Ab = O.Ab;
type Mode = P.RollMode;
const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const ord = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;
const AB_NAME: Record<Ab, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
const skillName = (s: string) => O.srd.skills[s]?.name ?? s;

/** A roll the sheet wants made. Offline: rolled here with the 3D dice. In a game: sent to the table. */
export type SheetRoll = { kind: "d20"; rollKind: P.RollKind; label: string; modifier: number; mode: Mode; sources: { label: string; kind: "adv" | "dis" }[]; ability?: Ab; skill?: string } | { kind: "damage"; label: string; dice: string; modifier: number; crit: boolean };
export type RollOutcome = { label: string; total: number; text: string; nat20?: boolean; nat1?: boolean; animated?: boolean };

let rid = 0;
export function localRoll(r: SheetRoll, who: string): RollOutcome {
  if (r.kind === "d20") {
    const x = P.rollD20(r.label, r.modifier, r.mode, r.sources);
    const t = throwFromRoll(`oc-${Date.now()}-${rid++}`, { expr: x.expr, dice: x.dice, kept: x.kept, mode: x.mode, modifier: x.modifier, total: x.total, label: r.label, characterName: who, nat20: x.nat20, nat1: x.nat1 });
    const animated = !!t && diceBus.throw(t);
    const srcs = x.sources.length ? ` · ${x.sources.map((s) => s.label).join(", ")}` : "";
    return { animated: animated && !x.sources.length, label: r.label, total: x.total, nat20: x.nat20, nat1: x.nat1, text: `${x.dice.join(" / ")}${x.mode !== "normal" ? ` (${x.mode})` : ""} ${sign(x.modifier)}${srcs}` };
  }
  const x = P.rollDamage(r.label, r.dice, r.modifier, r.crit);
  const t = throwFromRoll(`oc-${Date.now()}-${rid++}`, { expr: `${x.dice.length}d${x.sides}`, dice: x.dice, modifier: x.modifier, total: x.total, label: r.label, characterName: who });
  const animated = !!t && diceBus.throw(t);
  return { animated, label: r.label, total: x.total, text: `${x.dice.join(" + ")}${x.modifier ? ` ${sign(x.modifier)}` : ""}${r.crit ? " (crit)" : ""}` };
}

type Tab = "main" | "actions" | "spells" | "bag" | "features" | "notes" | "rules";

export function PlaySheet(props: {
  c: C;
  /** Persist a change. Return errors to reject it. */
  save: (c: C) => string[];
  onBack?: () => void;
  onLevelUp?: () => void;
  onBringToGame?: (code: string) => void;
  onDelete?: () => void;
  /** In a game: send rolls to the table instead of rolling locally. */
  roll?: (r: SheetRoll) => Promise<RollOutcome | null>;
  syncLabel?: string;
}) {
  const [c, setC] = useState(() => P.ensureInventory(props.c));
  useEffect(() => setC(P.ensureInventory(props.c)), [props.c]);
  const [tab, setTab] = useState<Tab>("main");
  const [mode, setMode] = useState<Mode>("normal");
  const [toast, setToast] = useState<RollOutcome | null>(null);
  const [err, setErr] = useState<string[]>([]);
  const d = useMemo(() => P.derivePlay(c), [c]);
  const put = (n: C) => { const e = props.save(n); if (e.length) { setErr(e); return false; } setErr([]); setC(n); return true; };
  const edit = (f: (n: C) => void) => { const n: C = JSON.parse(JSON.stringify(c)); f(n); return put(n); };
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 5000); return () => clearTimeout(t); }, [toast]);

  async function roll(r: SheetRoll) {
    if (r.kind === "d20") { r = { ...r, mode }; setMode("normal"); }
    const out = props.roll ? await props.roll(r) : localRoll(r, c.name);
    if (out && !out.animated) diceBus.afterLanding(() => setToast(out));
  }
  const d20 = (rollKind: P.RollKind, label: string, modifier: number, ability?: Ab, skill?: string) => {
    const sources = P.rollSources(c, rollKind, ability);
    if (skill === "stealth") { const g = O.gear(c); if (g.armor && O.srd.armor[g.armor].stealthDisadvantage) sources.push({ label: `${O.srd.armor[g.armor].name} (stealth)`, kind: "dis" }); }
    if (rollKind === "save" && ability && P.autoFailSave(c, ability)) { setToast({ label, total: 0, text: "Automatic failure (condition)" }); return; }
    void roll({ kind: "d20", rollKind, label, modifier, mode, sources, ability, skill });
  };
  const hp = Math.min(c.currentHp ?? d.effectiveMaxHp, d.effectiveMaxHp);
  const down = hp === 0;
  const tabs: [Tab, string][] = [["main", "Sheet"], ["actions", "Actions"], ...(d.spellcasting.length || d.pact ? [["spells", "Spells"] as [Tab, string]] : []), ["bag", "Inventory"], ["features", "Features"], ["notes", "Notes"], ["rules", "Rules"]];

  return (
    <div className="layout oc oc-sheet oc-gilded" data-testid="oc-sheet" data-tab={tab}>
      <div className="row oc-head">
        {props.onBack && <button className="secondary" onClick={props.onBack}>‹ Characters</button>}
        {props.syncLabel && <span className="muted oc-sync">{props.syncLabel}</span>}
        {props.onLevelUp && <button onClick={props.onLevelUp} disabled={d.totalLevel >= 20} data-testid="oc-levelup">Level up</button>}
      </div>
      <header className="oc-hero">
        <Portrait c={c} onChange={(url) => edit((n) => { n.portrait = url; })} />
        <div>
          <h2>{c.name}</h2>
          <p className="muted">{O.raceOf(c)?.subraces.find((s) => s.slug === c.subrace)?.name ?? O.raceOf(c)?.name ?? c.customRace?.name} · {d.classLine}</p>
          <p className="muted">Level {d.totalLevel} · {O.srd.backgrounds[c.background]?.name ?? c.customBackground?.name}</p>
        </div>
      </header>

      <section className="oc-vitals">
        <div className={`oc-hpbox ${down ? "down" : ""}`}>
          <small>Hit points</small>
          <b>{hp}<span>/{d.effectiveMaxHp}</span></b>
          {c.tempHp ? <small>+{c.tempHp} temp</small> : null}
          <HpControls c={c} onApply={(n) => put(n)} />
        </div>
        <Stat label="AC" value={d.ac} title={d.acMath} />
        <Stat label="Initiative" value={sign(d.initiative)} onClick={() => d20("initiative", "Initiative", d.initiative, "dex")} />
        <Stat label="Speed" value={`${d.effectiveSpeed}`} title={d.speedWhy.join("; ") || undefined} />
        <Stat label="Prof" value={sign(d.pb)} />
      </section>
      {down && <DeathSaves c={c} onRoll={(n, text) => { put(n); setToast({ label: "Death save", total: 0, text }); }} onSet={put} />}

      <div className="oc-mode" role="group" aria-label="Roll mode">
        {(["disadvantage", "normal", "advantage"] as Mode[]).map((m) => <button key={m} className={mode === m ? "chip on" : "chip"} onClick={() => setMode(m)}>{m === "normal" ? "Normal" : m === "advantage" ? "Advantage" : "Disadvantage"}</button>)}
      </div>

      <nav className="oc-tabs">{tabs.map(([t, l]) => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{l}</button>)}</nav>
      {err.length > 0 && <ul className="oc-errors">{err.map((e) => <li key={e}>{e}</li>)}</ul>}

      {tab === "main" && <div className="oc-columns">
        <div className="oc-col-left">
        <section className="panel">
          <div className="oc-abilities">
            {O.ABS.map((x) => (
              <div key={x} className="oc-ab">
                <button className="oc-tap" onClick={() => d20("check", `${AB_NAME[x]} check`, d.mods[x], x)} title={d.abilityWhy[x].join(", ")}><small>{AB_NAME[x]}</small><b>{sign(d.mods[x])}</b><span>{d.abilities[x]}</span></button>
                <button className="oc-tap oc-save" onClick={() => d20("save", `${AB_NAME[x]} save`, d.saves[x].bonus, x)}>Save {sign(d.saves[x].bonus)}{d.saves[x].proficient ? " ●" : ""}</button>
              </div>
            ))}
          </div>
          <p className="muted">Passive Perception {d.passivePerception} · Passive Investigation {10 + d.skills.investigation.bonus} · Passive Insight {10 + d.skills.insight.bonus}</p>
        </section>
        <section className="panel">
          <h3>Skills</h3>
          <ul className="oc-skills">
            {Object.entries(d.skills).map(([s, v]) => <li key={s}><button className="oc-tap oc-row" onClick={() => d20("check", skillName(s), v.bonus, v.ability, s)} title={v.why}><span>{v.expertise ? "◆" : v.proficient ? "●" : "○"} {skillName(s)} <small className="muted">{v.ability.toUpperCase()}</small></span><b>{sign(v.bonus)}</b></button></li>)}
          </ul>
        </section>
        <Conditions c={c} onChange={(n) => put(n)} />
        <Resources c={c} d={d} onChange={(n) => put(n)} />
        <Rests c={c} d={d} onChange={(n, msg) => { if (put(n) && msg) setToast({ label: "Rest", total: 0, text: msg }); }} />
        </div>
        <div className="oc-col-center">
          <PaperDoll portrait={<Portrait c={c} onChange={(url) => edit((n) => { n.portrait = url; })} />} items={c.inventory ?? []} />
        </div>
        <div className="oc-col-right">
          <section className="panel">
            <h3>Carrying {d.weight.total} / {d.weight.capacity} lb</h3>
            <div className="oc-bar"><span style={{ width: `${Math.min(100, (d.weight.total / Math.max(1, d.weight.capacity)) * 100)}%` }} className={d.weight.status !== "ok" ? "bad" : ""} /></div>
            <p className="muted">{P.coinsTotalGp(c)} gp · Attuned {d.attuned}/3</p>
          </section>
        </div>
      </div>}

      {tab === "actions" && <>
        <section className="panel">
          <h3>Attacks</h3>
          {d.attacks.length === 0 && <p className="muted">Equip a weapon in Inventory to see it here.</p>}
          {d.attacks.map((a, i) => (
            <div key={i} className="oc-attack">
              <span><b>{a.name}</b><small className="muted"> {a.math}</small></span>
              <button onClick={() => d20("attack", `${a.name} attack`, a.bonus)}>Hit {sign(a.bonus)}</button>
              <button className="secondary" onClick={() => roll({ kind: "damage", label: `${a.name} damage`, dice: a.dice, modifier: a.damageMod, crit: false })}>{a.damage}</button>
              <button className="ghost" onClick={() => roll({ kind: "damage", label: `${a.name} crit`, dice: a.dice, modifier: a.damageMod, crit: true })}>Crit</button>
            </div>
          ))}
          <div className="oc-attack"><span><b>Unarmed strike</b></span><button onClick={() => d20("attack", "Unarmed strike", d.mods.str + d.pb)}>Hit {sign(d.mods.str + d.pb)}</button><span>{Math.max(0, 1 + d.mods.str)} bludgeoning</span></div>
        </section>
        <CastList c={c} d={d} onCast={(n, r) => { if (put(n) && r) void roll(r); }} onAttack={(label, mod) => d20("attack", label, mod)} />
      </>}

      {tab === "spells" && <SpellsTab c={c} d={d} onChange={put} />}
      {tab === "bag" && <Inventory c={c} d={d} onChange={put} onErr={setErr} />}
      {tab === "features" && (
        <section className="panel">
          <h3>Features &amp; traits</h3>
          {d.features.map((f, i) => <details key={i}><summary>{f.name} <small className="muted">{f.source}{f.level ? ` ${f.level}` : ""}</small></summary><p className="oc-text">{f.text}</p></details>)}
          <p className="muted">Proficiencies: {d.proficiencies.join(", ")}. Languages: {d.languages.join(", ")}</p>
          <AuditBox c={c} d={d} />
        </section>
      )}
      {tab === "notes" && <Notes c={c} onChange={put} />}
      {tab === "rules" && <Compendium />}

      <section className="panel">
        <h3>Share</h3>
        <div className="row">
          {props.onBringToGame && <button onClick={() => props.onBringToGame!(O.encodeOfflineSheet(c))}>Join a game with {c.name}</button>}
          <button className="secondary" onClick={() => download(`${c.name || "character"}.tableforge.json`, P.exportFile(c))}>Export file</button>
          <button className="secondary" onClick={() => { const code = O.encodeOfflineSheet(c); navigator.clipboard?.writeText(code).then(() => setToast({ label: "Copied", total: 0, text: "Character code copied" }), () => prompt("Copy this code", code)); }}>Copy code</button>
          {props.onDelete && <button className="ghost" onClick={() => { if (confirm(`Delete ${c.name} from this phone?`)) props.onDelete!(); }}>Delete</button>}
        </div>
      </section>
      {toast && <div className="oc-toast" role="status" onClick={() => setToast(null)}><small>{toast.label}</small><b className={toast.nat20 ? "crit" : toast.nat1 ? "fumble" : ""}>{toast.total || ""}</b><span>{toast.text}</span></div>}
    </div>
  );
}

export function download(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = name.replace(/[^\w.\- ]+/g, "_");
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function Stat(p: { label: string; value: ReactNode; title?: string; onClick?: () => void }) {
  return p.onClick ? <button className="oc-stat oc-tap" onClick={p.onClick} title={p.title}><small>{p.label}</small><b>{p.value}</b></button>
    : <div className="oc-stat" title={p.title}><small>{p.label}</small><b>{p.value}</b></div>;
}

function Portrait(p: { c: C; onChange: (url: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const pick = (f: File) => {
    const img = new Image();
    img.onload = () => {
      const s = 256, cv = document.createElement("canvas"); cv.width = s; cv.height = s;
      const k = Math.max(s / img.width, s / img.height), w = img.width * k, h = img.height * k;
      cv.getContext("2d")!.drawImage(img, (s - w) / 2, (s - h) / 2, w, h);
      p.onChange(cv.toDataURL("image/jpeg", 0.85));
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(f);
  };
  return (
    <button className="oc-portrait" onClick={() => ref.current?.click()} aria-label="Change portrait">
      {p.c.portrait ? <img src={p.c.portrait} alt="" /> : <span>{(p.c.name || "?").slice(0, 1)}</span>}
      <input ref={ref} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) pick(f); }} />
    </button>
  );
}

function HpControls(p: { c: C; onApply: (c: C) => void }) {
  const [v, setV] = useState("");
  const n = Math.max(0, Math.floor(Number(v) || 0));
  return (
    <div className="oc-hpctl">
      <input inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, ""))} placeholder="0" aria-label="Amount" />
      <button className="secondary" disabled={!n} onClick={() => { p.onApply(P.applyDamage(p.c, n)); setV(""); }}>Damage</button>
      <button className="secondary" disabled={!n} onClick={() => { p.onApply(P.heal(p.c, n)); setV(""); }}>Heal</button>
      <button className="ghost" disabled={!n} onClick={() => { p.onApply(P.setTempHp(p.c, n)); setV(""); }}>Temp</button>
    </div>
  );
}

function DeathSaves(p: { c: C; onRoll: (c: C, text: string) => void; onSet: (c: C) => void }) {
  const ds = p.c.deathSaves ?? { success: 0, fail: 0 };
  return (
    <section className="panel oc-death">
      <h3>{ds.dead ? "Dead" : ds.stable ? "Stable (unconscious)" : "Death saves"}</h3>
      <div className="row">
        <span>Successes {[0, 1, 2].map((i) => <button key={i} className={i < ds.success ? "pip on" : "pip"} onClick={() => p.onSet({ ...p.c, deathSaves: { ...ds, success: i < ds.success ? i : i + 1, stable: i + 1 >= 3 } })} />)}</span>
        <span>Failures {[0, 1, 2].map((i) => <button key={i} className={i < ds.fail ? "pip bad" : "pip"} onClick={() => p.onSet({ ...p.c, deathSaves: { ...ds, fail: i < ds.fail ? i : i + 1, dead: i + 1 >= 3 } })} />)}</span>
      </div>
      {!ds.dead && !ds.stable && <button onClick={() => { const r = 1 + Math.floor(Math.random() * 20); p.onRoll(P.deathSave(p.c, r), `Rolled ${r}${r === 20 ? ": back up with 1 HP!" : r === 1 ? ": two failures" : r >= 10 ? ": success" : ": failure"}`); }}>Roll death save</button>}
    </section>
  );
}

function Conditions(p: { c: C; onChange: (c: C) => void }) {
  const cur = p.c.conditions ?? [];
  const ex = p.c.exhaustion ?? 0;
  return (
    <section className="panel">
      <h3>Conditions</h3>
      <div className="oc-chips">
        {Object.entries(O.srd.conditions).filter(([k]) => k !== "exhaustion").map(([k, name]) => (
          <button key={k} className={cur.includes(k) ? "chip on" : "chip"} onClick={() => p.onChange({ ...p.c, conditions: cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k] })}>{name}</button>
        ))}
      </div>
      <label className="oc-ex">Exhaustion
        <select value={ex} onChange={(e) => p.onChange({ ...p.c, exhaustion: Number(e.target.value) })}>{[0, 1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}{n ? ` – ${P.EXHAUSTION_EFFECTS[n]}` : " – none"}</option>)}</select>
      </label>
      {ex > 0 && <p className="muted">Exhaustion effects stack: {P.EXHAUSTION_EFFECTS.slice(1, ex + 1).join("; ")}.</p>}
    </section>
  );
}

function Resources(p: { c: C; d: P.PlayDerived; onChange: (c: C) => void }) {
  const slots = p.d.slots;
  const used = p.c.slotsUsed ?? [];
  if (!p.d.resources.length && !slots.some(Boolean) && !p.d.pact) return null;
  return (
    <section className="panel">
      <h3>Trackers</h3>
      {p.d.resources.map((r) => (
        <div key={r.key} className="oc-res">
          <span>{r.name} <small className="muted">({r.recharge} rest{r.note ? ` · ${r.note}` : ""})</small></span>
          {r.max <= 8 ? <span>{Array.from({ length: r.max }, (_, j) => <button key={j} className={j < r.max - r.used ? "pip on" : "pip"} onClick={() => p.onChange(P.useResource(p.c, r.key, j < r.max - r.used ? 1 : -1))} aria-label={`${r.name} ${j + 1}`} />)}</span>
            : <span className="oc-count"><button className="ghost" onClick={() => p.onChange(P.useResource(p.c, r.key, 1))}>−</button>{r.max - r.used}/{r.max}<button className="ghost" onClick={() => p.onChange(P.useResource(p.c, r.key, -1))}>+</button></span>}
        </div>
      ))}
      {slots.map((n, i) => n > 0 && (
        <div key={i} className="oc-res"><span>{ord(i + 1)}-level slots</span>
          <span>{Array.from({ length: n }, (_, j) => <button key={j} className={j < n - (used[i] ?? 0) ? "pip on" : "pip"} onClick={() => { const u = [...used]; u[i] = j < n - (used[i] ?? 0) ? (used[i] ?? 0) + 1 : Math.max(0, (used[i] ?? 0) - 1); p.onChange({ ...p.c, slotsUsed: u }); }} />)}</span></div>
      ))}
      {p.d.pact && <div className="oc-res"><span>Pact slots ({ord(p.d.pact.level)}, short rest)</span><span>{Array.from({ length: p.d.pact.slots }, (_, j) => <button key={j} className={j < p.d.pact!.slots - (p.c.pactUsed ?? 0) ? "pip on" : "pip"} onClick={() => p.onChange({ ...p.c, pactUsed: j < p.d.pact!.slots - (p.c.pactUsed ?? 0) ? (p.c.pactUsed ?? 0) + 1 : Math.max(0, (p.c.pactUsed ?? 0) - 1) })} />)}</span></div>}
    </section>
  );
}

function Rests(p: { c: C; d: P.PlayDerived; onChange: (c: C, msg?: string) => void }) {
  const [open, setOpen] = useState(false);
  const [dice, setDice] = useState<{ die: number; roll: number }[]>([]);
  const spent = p.c.hitDiceSpent ?? {};
  const left = Object.entries(p.d.hitDice).map(([die, n]) => ({ die: Number(die), n: n - (spent[die] ?? 0) - dice.filter((x) => x.die === Number(die)).length }));
  return (
    <section className="panel">
      <h3>Rest</h3>
      <p className="muted">Hit dice left: {left.map((x) => `${x.n}d${x.die}`).join(" + ")}</p>
      {!open ? <div className="row">
        <button className="secondary" onClick={() => setOpen(true)}>Short rest…</button>
        <button className="secondary" onClick={() => { if (confirm("Take a long rest? (8 hours)")) p.onChange(P.longRest(p.c), "Long rest: HP, slots and features restored; half your hit dice back; exhaustion −1."); }}>Long rest</button>
      </div> : <div>
        <p>Spend hit dice (each heals roll {sign(p.d.mods.con)} CON):</p>
        <div className="row">{left.filter((x) => x.n > 0).map((x) => <button key={x.die} className="secondary" onClick={() => setDice([...dice, { die: x.die, roll: 1 + Math.floor(Math.random() * x.die) }])}>Roll d{x.die}</button>)}</div>
        {dice.length > 0 && <p>Rolled {dice.map((x) => `${x.roll} (d${x.die})`).join(", ")} → heals {dice.reduce((n, x) => n + Math.max(0, x.roll + p.d.mods.con), 0)}</p>}
        <div className="row"><button onClick={() => { const r = P.shortRest(p.c, dice); setDice([]); setOpen(false); p.onChange(r.c, `Short rest: healed ${r.healed}. Pact slots and short-rest features restored.`); }}>Finish short rest</button><button className="ghost" onClick={() => { setDice([]); setOpen(false); }}>Cancel</button></div>
      </div>}
    </section>
  );
}

function spellDamage(sp: (typeof O.srd.spells)[number], slot: number, charLevel: number) {
  const dm = sp.damage;
  if (dm?.slot) return dm.slot[String(slot)] ?? dm.slot[String(sp.level)];
  if (dm?.char) { const ks = Object.keys(dm.char).map(Number).filter((k) => k <= charLevel).sort((a, b) => b - a); return dm.char[String(ks[0] ?? 1)]; }
  if (sp.heal) return sp.heal[String(slot)] ?? sp.heal[String(sp.level)];
  return null;
}
function knownSpellsFor(c: C) {
  const out: { slug: string; cls: string; always?: boolean }[] = [];
  const d = O.deriveSheet(c);
  for (const sc of d.spellcasting) {
    const k = c.classes.find((x) => x.slug === sc.classSlug)!;
    const list = sc.prepared != null ? [...(k.prepared ?? []), ...sc.alwaysPrepared] : [...(k.spells ?? []), ...(k.secrets ?? [])];
    for (const s of k.cantrips ?? []) out.push({ slug: s, cls: k.slug });
    for (const s of list) out.push({ slug: s, cls: k.slug, always: sc.alwaysPrepared.includes(s) });
    for (const s of Object.values(k.arcanum ?? {})) out.push({ slug: s, cls: k.slug });
  }
  if (c.raceCantrip) out.push({ slug: c.raceCantrip, cls: "wizard" });
  return out;
}

function CastList(p: { c: C; d: P.PlayDerived; onCast: (c: C, r: SheetRoll | null) => void; onAttack: (label: string, mod: number) => void }) {
  const spells = knownSpellsFor(p.c).map((x) => ({ ...x, sp: O.srd.spells.find((s) => s.slug === x.slug)! })).filter((x) => x.sp).sort((a, b) => a.sp.level - b.sp.level);
  const [slotFor, setSlotFor] = useState<Record<string, number>>({});
  if (!spells.length) return null;
  const used = p.c.slotsUsed ?? [];
  return (
    <section className="panel">
      <h3>Spells</h3>
      {spells.map(({ slug, cls, sp }) => {
        const sc = p.d.spellcasting.find((s) => s.classSlug === cls) ?? p.d.spellcasting[0];
        const isArc = Object.values(p.c.classes.find((k) => k.slug === cls)?.arcanum ?? {}).includes(slug);
        const slotOpts = sp.level === 0 || isArc ? [] : [...p.d.slots.map((n, i) => ({ lvl: i + 1, left: n - (used[i] ?? 0), pact: false })).filter((s) => s.lvl >= sp.level && s.left > 0), ...(p.d.pact && cls === "warlock" && p.d.pact.level >= sp.level && p.d.pact.slots - (p.c.pactUsed ?? 0) > 0 ? [{ lvl: p.d.pact.level, left: p.d.pact.slots - (p.c.pactUsed ?? 0), pact: true }] : [])];
        const chosen = slotFor[slug] ?? slotOpts[0]?.lvl ?? sp.level;
        const dmg = spellDamage(sp, chosen, p.d.totalLevel);
        const cast = () => {
          let n: C = JSON.parse(JSON.stringify(p.c));
          if (sp.level > 0 && !isArc) {
            const o = slotOpts.find((s) => s.lvl === chosen);
            if (!o) return alert("No slot left at that level");
            if (o.pact) n.pactUsed = (n.pactUsed ?? 0) + 1; else n = P.spendSlot(n, chosen)!;
          }
          const mod = sp.heal ? (sc ? p.d.mods[sc.ability] : 0) : 0;
          p.onCast(n, dmg ? { kind: "damage", label: `${sp.name}${sp.level ? ` (${ord(chosen)})` : ""}`, dice: dmg.replace(/\s*\+\s*MOD/i, ""), modifier: mod, crit: false } : null);
        };
        return (
          <div key={`${cls}-${slug}`} className="oc-attack">
            <span><b>{sp.name}</b> <small className="muted">{sp.level ? ord(sp.level) : "cantrip"} · {sp.castingTime}{sp.concentration ? " · conc." : ""}{sp.dc && sc ? ` · ${sp.dc.toUpperCase()} save DC ${sc.saveDc}` : ""}</small></span>
            {sp.attack && sc && <button onClick={() => p.onAttack(`${sp.name} attack`, sc.attack)}>Hit {sign(sc.attack)}</button>}
            {slotOpts.length > 1 && <select value={chosen} onChange={(e) => setSlotFor({ ...slotFor, [slug]: Number(e.target.value) })}>{slotOpts.map((s) => <option key={`${s.lvl}${s.pact}`} value={s.lvl}>{ord(s.lvl)}{s.pact ? " pact" : ""} ({s.left})</option>)}</select>}
            <button className="secondary" disabled={sp.level > 0 && !isArc && !slotOpts.length} onClick={cast}>{dmg ? `Cast · ${dmg}` : "Cast"}</button>
          </div>
        );
      })}
    </section>
  );
}

function SpellCard(p: { slug: string; extra?: ReactNode }) {
  const sp = O.srd.spells.find((s) => s.slug === p.slug);
  const [text, setText] = useState<{ desc: string; higher: string; material: string } | null>(null);
  if (!sp) return <details><summary>{p.slug}</summary></details>;
  return (
    <details className="oc-spell" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !text) void loadCompendium().then((cm) => setText(cm.spells[p.slug] ?? { desc: "", higher: "", material: "" })); }}>
      <summary><b>{sp.name}</b> <small className="muted">{sp.level ? `${ord(sp.level)}-level` : "Cantrip"} {sp.school.toLowerCase()}{sp.ritual ? " (ritual)" : ""}</small>{p.extra}</summary>
      <p className="muted">{sp.castingTime} · {sp.range} · {sp.components}{text?.material ? ` (${text.material})` : ""} · {sp.concentration ? "Concentration, " : ""}{sp.duration}</p>
      {text ? <><p className="oc-text">{text.desc}</p>{text.higher && <p className="oc-text"><b>At higher levels.</b> {text.higher}</p>}</> : <p className="muted">Loading…</p>}
    </details>
  );
}

function SpellsTab(p: { c: C; d: P.PlayDerived; onChange: (c: C) => boolean }) {
  return <>{p.d.spellcasting.map((sc) => {
    const k = p.c.classes.find((x) => x.slug === sc.classSlug)!;
    const nm = O.srd.classes[sc.classSlug].name;
    const prepared = k.prepared ?? [];
    const pool = sc.prepared == null ? [] : sc.classSlug === "wizard" ? (k.spells ?? []) : O.classSpellOptions(p.c, sc.classSlug).map((s) => s.slug);
    const toggle = (s: string) => p.onChange({ ...p.c, classes: p.c.classes.map((x) => x.slug === k.slug ? { ...x, prepared: prepared.includes(s) ? prepared.filter((y) => y !== s) : [...prepared, s] } : x) });
    return (
      <section className="panel" key={sc.classSlug}>
        <h3>{nm} spells</h3>
        <p>Save DC <b>{sc.saveDc}</b> · Attack <b>{sign(sc.attack)}</b> · {sc.ability.toUpperCase()} <small className="muted">({sc.math})</small></p>
        {(k.cantrips ?? []).length > 0 && <><h4>Cantrips</h4>{k.cantrips!.map((s) => <SpellCard key={s} slug={s} />)}</>}
        {sc.known != null && <><h4>Known ({(k.spells ?? []).length}/{sc.known})</h4><p className="muted">You can swap one known spell when you level up.</p>{(k.spells ?? []).map((s) => <SpellCard key={s} slug={s} />)}{(k.secrets ?? []).map((s) => <SpellCard key={s} slug={s} extra={<small> · Magical Secrets</small>} />)}</>}
        {sc.alwaysPrepared.length > 0 && <><h4>Always prepared</h4>{sc.alwaysPrepared.map((s) => <SpellCard key={s} slug={s} />)}</>}
        {sc.prepared != null && <>
          <h4>Prepared {prepared.length}/{sc.prepared} <small className="muted">(change after a long rest)</small></h4>
          {pool.filter((s) => !sc.alwaysPrepared.includes(s)).sort((a, b) => (O.srd.spells.find((x) => x.slug === a)?.level ?? 0) - (O.srd.spells.find((x) => x.slug === b)?.level ?? 0)).map((s) => (
            <SpellCard key={s} slug={s} extra={<button className={prepared.includes(s) ? "chip on" : "chip"} disabled={!prepared.includes(s) && prepared.length >= sc.prepared!} onClick={(e) => { e.preventDefault(); toggle(s); }}>{prepared.includes(s) ? "Prepared" : "Prepare"}</button>} />
          ))}
        </>}
        {sc.classSlug === "wizard" && <WizardCopy c={p.c} onChange={p.onChange} />}
      </section>
    );
  })}</>;
}
function WizardCopy(p: { c: C; onChange: (c: C) => boolean }) {
  const k = p.c.classes.find((x) => x.slug === "wizard")!;
  const opts = O.classSpellOptions(p.c, "wizard").filter((s) => !(k.spells ?? []).includes(s.slug));
  const [s, setS] = useState("");
  return <div className="oc-equip"><span>Copy a found spell into your spellbook (2 hours + 50 gp per level):</span>
    <select value={s} onChange={(e) => setS(e.target.value)}><option value="">pick…</option>{opts.map((x) => <option key={x.slug} value={x.slug}>{x.name} ({ord(x.level)})</option>)}</select>
    <button className="secondary" disabled={!s} onClick={() => { const lv = O.srd.spells.find((x) => x.slug === s)!.level; p.onChange({ ...p.c, coins: { ...(p.c.coins ?? { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }), gp: Math.max(0, (p.c.coins?.gp ?? 0) - 50 * lv) }, classes: p.c.classes.map((x) => x.slug === "wizard" ? { ...x, spells: [...(x.spells ?? []), s] } : x) }); setS(""); }}>Copy</button></div>;
}

function Inventory(p: { c: C; d: P.PlayDerived; onChange: (c: C) => boolean; onErr: (e: string[]) => void }) {
  const [q, setQ] = useState("");
  const inv = p.c.inventory ?? [];
  const w = p.d.weight;
  const coins = p.c.coins ?? { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 };
  const matches = q.length >= 2 ? [...Object.values(O.srd.items).map((i) => ({ n: i.name, t: `${i.weight} lb · ${i.cost}` })), ...Object.values(O.srd.magicItems).map((i) => ({ n: i.name, t: `${i.rarity}${i.attune ? " · attunement" : ""}` }))].filter((x) => x.n.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [];
  const upd = (id: string, f: (i: O.InvItem) => void) => p.onChange({ ...p.c, inventory: inv.map((i) => { if (i.id !== id) return i; const n = { ...i }; f(n); return n; }) });
  return <>
    <section className="panel">
      <h3>Currency</h3>
      <div className="oc-coins">{(["cp", "sp", "ep", "gp", "pp"] as const).map((k) => <label key={k}>{k.toUpperCase()}<input type="number" min={0} value={coins[k]} onChange={(e) => p.onChange({ ...p.c, coins: { ...coins, [k]: Math.max(0, Math.floor(Number(e.target.value) || 0)) } })} /></label>)}</div>
      <p className="muted">Worth {P.coinsTotalGp(p.c)} gp in total.</p>
    </section>
    <section className="panel">
      <h3>Carrying {w.total} / {w.capacity} lb</h3>
      <div className="oc-bar"><span style={{ width: `${Math.min(100, (w.total / w.capacity) * 100)}%` }} className={w.status !== "ok" ? "bad" : ""} /></div>
      <p className="muted">{w.status === "over" ? "Over your carrying capacity: speed 5 ft." : w.status === "heavily" ? "Heavily encumbered: −20 ft speed, disadvantage on STR/DEX/CON rolls." : w.status === "encumbered" ? "Encumbered: −10 ft speed." : "Fine."} Push/drag/lift {w.pushDrag} lb. Coins {w.coins} lb. Attuned {p.d.attuned}/3.</p>
      <label className="oc-radio"><input type="checkbox" checked={!!p.c.variantEncumbrance} onChange={(e) => p.onChange({ ...p.c, variantEncumbrance: e.target.checked })} /> Variant encumbrance rule</label>
    </section>
    <section className="panel">
      <h3>Items</h3>
      <ul className="oc-inv">
        {inv.map((i) => {
          const eqable = !!(i.ref?.slug && (O.srd.armor[i.ref.slug] || O.srd.weapons[i.ref.slug])) || /^shield/i.test(i.name) || i.ref?.kind === "magic" || i.ref?.kind === "custom";
          return (
            <li key={i.id}>
              <details>
                <summary><img className="oc-inv-art" src={artSrc(itemArtUrl(i.hostSlug ?? i.ref?.slug ?? "", { name: i.name, category: i.ref?.kind === "magic" ? "magic-item" : O.srd.weapons[i.ref?.slug ?? ""] ? "weapon" : O.srd.armor[i.ref?.slug ?? ""] ? "armor" : undefined }))} alt="" loading="lazy" onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} /><span>{i.equipped ? "⛨ " : ""}{i.name}{i.qty > 1 ? ` ×${i.qty}` : ""}{i.fromHost ? " · from the game" : ""}</span><small className="muted">{Math.round(i.weight * i.qty * 100) / 100} lb</small></summary>
                <div className="oc-equip">
                  {eqable && <label className="oc-radio"><input type="checkbox" checked={!!i.equipped} onChange={(e) => { const r = P.setEquipped(p.c, i.id, e.target.checked); if (r.errors.length) p.onErr(r.errors); else p.onChange(r.c); }} /> Equipped</label>}
                  {i.requiresAttunement && <label className="oc-radio"><input type="checkbox" checked={!!i.attuned} onChange={(e) => { const r = P.setAttuned(p.c, i.id, e.target.checked); if (r.errors.length) p.onErr(r.errors); else p.onChange(r.c); }} /> Attuned</label>}
                  <label>Qty <input type="number" min={0} value={i.qty} onChange={(e) => upd(i.id, (n) => { n.qty = Math.max(0, Math.floor(Number(e.target.value) || 0)); })} /></label>
                  <label>Weight <input type="number" min={0} step={0.25} value={i.weight} onChange={(e) => upd(i.id, (n) => { n.weight = Math.max(0, Number(e.target.value) || 0); })} /></label>
                  {(i.ref?.kind === "magic" || i.ref?.kind === "custom") && <>
                    <label>AC + <input type="number" min={0} max={3} value={i.bonus?.ac ?? 0} onChange={(e) => upd(i.id, (n) => { n.bonus = { ...(n.bonus ?? {}), ac: Number(e.target.value) }; })} /></label>
                    <label>Attack/dmg + <input type="number" min={0} max={3} value={i.bonus?.attack ?? 0} onChange={(e) => upd(i.id, (n) => { n.bonus = { ...(n.bonus ?? {}), attack: Number(e.target.value), damage: Number(e.target.value) }; })} /></label>
                    <label>Saves + <input type="number" min={0} max={3} value={i.bonus?.saves ?? 0} onChange={(e) => upd(i.id, (n) => { n.bonus = { ...(n.bonus ?? {}), saves: Number(e.target.value) }; })} /></label>
                    <label className="oc-radio"><input type="checkbox" checked={!!i.requiresAttunement} onChange={(e) => upd(i.id, (n) => { n.requiresAttunement = e.target.checked; if (!e.target.checked) n.attuned = false; })} /> Needs attunement</label>
                  </>}
                  <button className="ghost" onClick={() => p.onChange({ ...p.c, inventory: inv.filter((x) => x.id !== i.id) })}>Remove</button>
                </div>
                {i.notes && <p className="muted">{i.notes}</p>}
                {i.ref?.kind === "magic" && <ItemText slug={i.ref.slug!} />}
              </details>
            </li>
          );
        })}
      </ul>
      <input placeholder="Add an item (search the SRD or type your own)" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="oc-chips">
        {matches.map((m) => <button key={m.n} className="chip" onClick={() => { p.onChange({ ...p.c, inventory: [...inv, P.itemFromSrd(m.n)] }); setQ(""); }}>{m.n} <small>{m.t}</small></button>)}
        {q.trim().length >= 2 && <button className="chip" onClick={() => { p.onChange({ ...p.c, inventory: [...inv, P.itemFromSrd(q.trim())] }); setQ(""); }}>+ “{q.trim()}” (custom)</button>}
      </div>
    </section>
  </>;
}
function ItemText(p: { slug: string }) {
  const [t, setT] = useState("");
  useEffect(() => { void loadCompendium().then((cm) => setT(cm.magicItems[p.slug] ?? "")); }, [p.slug]);
  return <p className="oc-text">{t}</p>;
}

function Notes(p: { c: C; onChange: (c: C) => boolean }) {
  const pe = p.c.personality ?? {};
  const f = (k: keyof NonNullable<C["personality"]>, label: string, rows = 2) => (
    <label key={k}>{label}<textarea rows={rows} value={pe[k] ?? ""} onChange={(e) => p.onChange({ ...p.c, personality: { ...pe, [k]: e.target.value } })} /></label>
  );
  return (
    <section className="panel oc-notes">
      <h3>Character</h3>
      {f("alignment", "Alignment", 1)}{f("traits", "Personality traits")}{f("ideals", "Ideals")}{f("bonds", "Bonds")}{f("flaws", "Flaws")}
      {f("appearance", "Appearance")}{f("backstory", "Backstory", 6)}{f("allies", "Allies & organizations")}
      <label>Notes<textarea rows={6} value={p.c.notes ?? ""} onChange={(e) => p.onChange({ ...p.c, notes: e.target.value })} /></label>
    </section>
  );
}

function AuditBox(p: { c: C; d: P.PlayDerived }) {
  const [open, setOpen] = useState(false);
  const a = useMemo(() => (open ? O.auditDerived(p.c) : null), [open, p.c]);
  return <div className="oc-audit">
    <button className="secondary" onClick={() => setOpen((v) => !v)}>Check my numbers</button>
    {a && <>
      <p className={a.ok ? "ok" : "error"}>{a.ok ? "All numbers match the 2014 rules." : "Something doesn't match:"}</p>
      <ul>{a.lines.map((l, i) => <li key={i} className={l.ok ? "" : "error"}><b>{l.field}: {l.value}</b> <small className="muted">{l.math} ({l.source})</small></li>)}</ul>
      {a.notes.map((n, i) => <p key={i} className="muted">{n.text}</p>)}
    </>}
  </div>;
}
