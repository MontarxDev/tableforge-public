import { Icon } from "../ui/Icon";
import { useEffect, useMemo, useState } from "react";
import { formatPurse } from "@tableforge/shared";
import { api } from "../../api";

type Foe = { slug: string; name: string; count: number; xp: number };

/** Phase 5.2: encounter builder (XP budget), homebrew editor, notes → scene cards. DM only. */
export function DmPrepKit(props: { campaignId: string; sessionId: string | null }) {
  const [tab, setTab] = useState<"oneshot" | "enc" | "hb" | "notes">("oneshot");
  const [plan, setPlan] = useState<any>(null);
  const [osDiff, setOsDiff] = useState("medium");
  const [osTheme, setOsTheme] = useState("");
  const [saveCards, setSaveCards] = useState(true);
  const [osBusy, setOsBusy] = useState(false);
  const [foes, setFoes] = useState<Foe[]>([]);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<any[]>([]);
  const [pv, setPv] = useState<any>(null);
  const [msg, setMsg] = useState<{ t: string; err?: boolean } | null>(null);
  const [cards, setCards] = useState<any[]>([]);
  const [notes, setNotes] = useState("");
  const [hbKind, setHbKind] = useState<"monster" | "item" | "spell">("monster");
  const [hb, setHb] = useState<Record<string, string>>({ name: "", ac: "13", hp: "22", xp: "100", damage: "1d8+2", attackBonus: "4" });
  const [hbList, setHbList] = useState<any[]>([]);
  const base = `/api/campaigns/${props.campaignId}`;

  useEffect(() => {
    const t = setTimeout(() => {
      api<{ monsters: any[] }>(`${base}/encounter/monsters?q=${encodeURIComponent(q)}`).then((r) => setHits(r.monsters.slice(0, 12))).catch(() => {});
    }, 200);
    return () => clearTimeout(t);
  }, [q, base]);
  useEffect(() => {
    api(`${base}/encounter/preview`, { method: "POST", body: JSON.stringify({ monsters: foes.map((f) => ({ slug: f.slug, count: f.count })) }) }).then(setPv).catch(() => {});
  }, [JSON.stringify(foes), base]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    api<{ cards: any[] }>(`${base}/scene-cards`).then((r) => setCards(r.cards)).catch(() => {});
    api<{ homebrew: any[] }>(`${base}/homebrew`).then((r) => setHbList(r.homebrew)).catch(() => {});
  }, [base]);

  const add = (m: { slug: string; name: string; xp: number }, n = 1) =>
    setFoes((fs) => (fs.some((f) => f.slug === m.slug) ? fs.map((f) => (f.slug === m.slug ? { ...f, count: Math.max(0, f.count + n) } : f)).filter((f) => f.count > 0) : n > 0 ? [...fs, { ...m, count: n }] : fs));
  const suggest = async (difficulty: string) => {
    const r = await api<any>(`${base}/encounter/suggest`, { method: "POST", body: JSON.stringify({ difficulty, theme: q || undefined }) });
    setFoes(r.foes.map((f: any) => ({ slug: f.slug, name: f.name, xp: f.xp, count: f.count })));
  };
  const start = async () => {
    if (!props.sessionId) return;
    try {
      const r = await api<any>(`${base}/encounter/start`, { method: "POST", body: JSON.stringify({ sessionId: props.sessionId, monsters: foes.map((f) => ({ slug: f.slug, count: f.count })) }) });
      setMsg({ t: `Fight on: ${r.totalXp} XP (${r.rating}).` });
    } catch (e: any) {
      setMsg({ t: e.message, err: true });
    }
  };
  const saveHb = async () => {
    try {
      const data: any = { ...hb };
      const r = await api<any>(`${base}/homebrew`, { method: "POST", body: JSON.stringify({ kind: hbKind, data }) });
      setHbList((l) => [...l.filter((x) => x.slug !== r.homebrew.slug), r.homebrew]);
      setMsg({ t: `Saved ${r.homebrew.name}.` });
    } catch (e: any) {
      setMsg({ t: e.message, err: true });
    }
  };
  const importNotes = async () => {
    try {
      const r = await api<any>(`${base}/scene-cards/import`, { method: "POST", body: JSON.stringify({ markdown: notes }) });
      setCards(r.cards);
      setMsg({ t: `${r.imported} scene card${r.imported === 1 ? "" : "s"} made.` });
    } catch (e: any) {
      setMsg({ t: e.message, err: true });
    }
  };

  const buildOneShot = async () => {
    setOsBusy(true);
    try {
      const r = await api<any>(`${base}/prep/one-shot`, { method: "POST", body: JSON.stringify({ difficulty: osDiff, theme: osTheme || undefined, saveCards }) });
      setPlan(r);
      if (r.cards) setCards(r.cards);
      const fight = (r.scenes ?? []).find((s: any) => s.encounter?.foes?.length);
      if (fight?.encounter?.foes) setFoes(fight.encounter.foes.map((f: any) => ({ slug: f.slug, name: f.name, xp: f.xp, count: f.count })));
      setMsg({ t: saveCards ? "One-shot ready. The scenes were added to your notes." : "One-shot ready." });
    } catch (e: any) {
      setMsg({ t: e.message, err: true });
    } finally {
      setOsBusy(false);
    }
  };
  const startOneShotFight = async (enc: any) => {
    if (!props.sessionId || !enc?.foes?.length) return;
    setOsBusy(true);
    try {
      const r = await api<any>(`${base}/encounter/start`, { method: "POST", body: JSON.stringify({ sessionId: props.sessionId, monsters: enc.foes }) });
      setMsg({ t: `Fight on: ${r.totalXp} XP (${r.rating}).` });
    } catch (e: any) {
      setMsg({ t: e.message, err: true });
    } finally {
      setOsBusy(false);
    }
  };
  const awardTreasure = async () => {
    if (!plan?.treasure || !props.sessionId) return;
    setOsBusy(true);
    try {
      await api(`${base}/loot`, { method: "POST", body: JSON.stringify({ sessionId: props.sessionId, source: plan.title, coins: plan.treasure.coins, items: plan.treasure.items, kind: "party" }) });
      setMsg({ t: "Treasure is ready to divide." });
    } catch (e: any) {
      setMsg({ t: e.message, err: true });
    } finally {
      setOsBusy(false);
    }
  };
  const openPlanShop = async () => {
    if (!plan?.shop || !props.sessionId) return;
    setOsBusy(true);
    try {
      await api(`${base}/shops`, { method: "POST", body: JSON.stringify({ type: plan.shop.type, name: plan.shop.name, rarityMax: plan.shop.rarityMax, sessionId: props.sessionId }) });
      setMsg({ t: `${plan.shop.name} is open.` });
    } catch (e: any) {
      setMsg({ t: e.message, err: true });
    } finally {
      setOsBusy(false);
    }
  };

  const bandBar = useMemo(() => {
    if (!pv?.bands) return null;
    const max = pv.bands.deadly * 1.25 || 1;
    return (
      <div className="enc-bar" aria-hidden>
        {(["easy", "medium", "hard", "deadly"] as const).map((k) => <span key={k} className={`enc-band ${k}`} style={{ left: `${(pv.bands[k] / max) * 100}%` }} title={`${k} ${pv.bands[k]} XP`} />)}
        <span className="enc-fill" style={{ width: `${Math.min(100, (pv.totalXp / max) * 100)}%` }} />
      </div>
    );
  }, [pv]);
  const hbFields = hbKind === "monster" ? ["name", "ac", "hp", "xp", "attackBonus", "damage", "cr"] : hbKind === "item" ? ["name", "category", "rarity", "costGp", "armorType", "baseAc", "acBonus", "damage", "notes"] : ["name", "level", "school", "range", "damage", "save", "text"];

  return (
    <section className="panel dm-prep" data-testid="dm-prep" aria-label="Prep kit">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={{ margin: 0 }}>Prep kit</h3>
        <div className="mode-tabs" role="tablist">
          {([["oneshot", "One-shot"], ["enc", "Encounter"], ["hb", "Homebrew"], ["notes", "Notes → scenes"]] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "" : "secondary"} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
      </div>

      {tab === "oneshot" && (
        <div className="stack-gap" data-testid="oneshot-builder">
          <p className="muted">Build a short session: a hook, scenes, a fight at the party&apos;s level, treasure from the campaign catalog, and a shop.</p>
          <div className="util-row">
            <select value={osDiff} onChange={(e) => setOsDiff(e.target.value)} aria-label="Difficulty">
              {["easy", "medium", "hard", "deadly"].map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <input value={osTheme} onChange={(e) => setOsTheme(e.target.value)} placeholder="Theme (optional)" aria-label="Theme" />
            <label className="tf-check"><input type="checkbox" checked={saveCards} onChange={(e) => setSaveCards(e.target.checked)} /> Save scenes as notes</label>
            <button type="button" disabled={osBusy} onClick={() => void buildOneShot()} data-testid="oneshot-build">Build me a one-shot</button>
          </div>
          {plan && (
            <div className="tf-oneshot">
              <h4>{plan.title}</h4>
              <p className="muted">{plan.tagline}</p>
              <p><strong>Hook.</strong> {plan.hook}</p>
              <div className="scene-cards">
                {plan.scenes.map((s: any, i: number) => (
                  <article key={s.title + i} className="scene-card">
                    <h4>{s.title}</h4>
                    {s.readAloud && <blockquote>{s.readAloud}</blockquote>}
                    {s.notes && <p className="muted">{s.notes}</p>}
                    {s.encounter?.foes?.length ? (
                      <div className="util-row">
                        <span>Fight: {s.encounter.foes.map((f: any) => `${f.count}× ${f.name}`).join(", ")} ({s.encounter.xp} XP, {s.encounter.rating})</span>
                        <button type="button" className="secondary" disabled={osBusy || !props.sessionId} onClick={() => void startOneShotFight(s.encounter)}>Start this fight</button>
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
              <div className="util-row">
                <span><strong>Treasure.</strong> {formatPurse(plan.treasure?.coins ?? {}, { empty: "no coins" })}{plan.treasure?.items?.length ? ` · ${plan.treasure.items.map((it: any) => it.name).join(", ")}` : " · no items"}</span>
                <button type="button" className="secondary" disabled={osBusy || !props.sessionId} onClick={() => void awardTreasure()}>Award treasure</button>
              </div>
              <div className="util-row">
                <span><strong>Shop.</strong> {plan.shop?.name} ({plan.shop?.type}, up to {plan.shop?.rarityMax}) · {(plan.shop?.stock ?? []).length} listings</span>
                <button type="button" className="secondary" disabled={osBusy || !props.sessionId} onClick={() => void openPlanShop()}>Open this shop</button>
              </div>
            </div>
          )}
        </div>
      )}
      {tab === "enc" && (
        <div className="stack-gap" data-testid="enc-builder">
          <input placeholder="Search monsters (SRD + homebrew)…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search monsters" />
          <div className="util-row enc-hits">
            {hits.map((m) => (
              <button key={m.slug} type="button" className="secondary" onClick={() => add(m)} title={`AC ${m.ac} · HP ${m.hp}`}>
                + {m.name} <small>{m.homebrew ? "homebrew" : `CR ${m.cr}`} · {m.xp} XP</small>
              </button>
            ))}
          </div>
          {foes.length > 0 && (
            <ul className="enc-list">
              {foes.map((f) => (
                <li key={f.slug}>
                  <button type="button" className="secondary" onClick={() => add(f, -1)} aria-label={`One fewer ${f.name}`}>−</button>
                  <b>{f.count}×</b> {f.name} <small className="muted">{f.xp * f.count} XP</small>
                  <button type="button" className="secondary" onClick={() => add(f, 1)} aria-label={`One more ${f.name}`}>+</button>
                </li>
              ))}
            </ul>
          )}
          {pv && (
            <div className={`enc-rating r-${String(pv.rating).replace(/\s+/g, "-")}`} data-testid="enc-rating">
              <strong>{pv.totalXp} XP — {pv.rating}</strong> <small className="muted">for {pv.levels?.length || 0} PC{pv.levels?.length === 1 ? "" : "s"} (easy {pv.bands.easy} · medium {pv.bands.medium} · hard {pv.bands.hard} · deadly {pv.bands.deadly})</small>
              {bandBar}
            </div>
          )}
          <div className="util-row">
            {["easy", "medium", "hard", "deadly"].map((d) => <button key={d} type="button" className="secondary" onClick={() => void suggest(d)}>Suggest {d}</button>)}
            <button type="button" disabled={!foes.length || !props.sessionId} onClick={() => void start()} data-testid="enc-start"><Icon name="combat" /> Start this fight</button>
          </div>
        </div>
      )}
      {tab === "hb" && (
        <div className="stack-gap" data-testid="homebrew">
          <div className="util-row">
            {(["monster", "item", "spell"] as const).map((k) => <button key={k} type="button" className={hbKind === k ? "" : "secondary"} onClick={() => setHbKind(k)}>{k}</button>)}
          </div>
          <div className="hb-grid">
            {hbFields.map((f) => (
              <label key={f}>
                {f}
                <input value={hb[f] ?? ""} onChange={(e) => setHb((h) => ({ ...h, [f]: e.target.value }))} />
              </label>
            ))}
          </div>
          <button type="button" onClick={() => void saveHb()} data-testid="hb-save">Save {hbKind}</button>
          {hbList.length > 0 && <p className="muted">Homebrew: {hbList.map((h) => `${h.name} (${h.kind})`).join(", ")}</p>}
        </div>
      )}
      {tab === "notes" && (
        <div className="stack-gap" data-testid="notes-import">
          <textarea rows={6} placeholder={"# The Old Mill\n> Wind moans through broken sails.\nThe miller hides a cellar.\nMonsters: 3 goblin warriors\n\n## The Cellar\n…"} value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Session notes (markdown)" />
          <div className="util-row">
            <button type="button" onClick={() => void importNotes()} disabled={!notes.trim()}>Make scene cards</button>
            <label className="secondary util-file">
              <input type="file" accept=".md,.txt,text/markdown,text/plain" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void f.text().then(setNotes); }} />
              ⤒ Load .md
            </label>
          </div>
          <div className="scene-cards">
            {cards.map((c) => (
              <article key={c.id} className="scene-card">
                <h4>{c.title}</h4>
                {c.readAloud && <blockquote>{c.readAloud}</blockquote>}
                {c.notes && <p className="muted">{c.notes.slice(0, 220)}</p>}
                {c.encounter && (
                  <button type="button" className="secondary" onClick={() => { setFoes(c.encounter.foes); setTab("enc"); }}>
                    <Icon name="combat" /> {c.encounter.foes.map((f: any) => `${f.count}× ${f.name}`).join(", ")} · {c.encounter.xp} XP ({c.encounter.rating})
                  </button>
                )}
              </article>
            ))}
          </div>
        </div>
      )}
      {msg && <p className={msg.err ? "error" : "muted"} role="status">{msg.t}</p>}
    </section>
  );
}
