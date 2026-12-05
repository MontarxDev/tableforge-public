import { useEffect, useMemo, useState } from "react";
import { offlineSheet as O } from "@tableforge/shared";

type Comp = { spells: Record<string, { desc: string; higher: string; material: string }>; magicItems: Record<string, string>; rules: { slug: string; name: string; text: string }[]; conditions: Record<string, { name: string; text: string }>; equipment: Record<string, string> };
let cache: Promise<Comp> | null = null;
/** The SRD text is bundled with the app but loaded on demand (keeps start-up fast). */
export function loadCompendium(): Promise<Comp> {
  cache ??= import("@tableforge/shared/src/data/srd51-compendium.json").then((m: any) => (m.default ?? m) as Comp);
  return cache;
}

type Hit = { kind: string; name: string; sub: string; text: () => string };
/** Offline SRD 5.1 compendium: spells, conditions, rules, magic items, equipment, class features. */
export function Compendium() {
  const [c, setC] = useState<Comp | null>(null);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("all");
  useEffect(() => { void loadCompendium().then(setC); }, []);
  const all = useMemo<Hit[]>(() => {
    if (!c) return [];
    return [
      ...O.srd.spells.map((s) => ({ kind: "Spells", name: s.name, sub: `${s.level ? `Level ${s.level}` : "Cantrip"} ${s.school} · ${s.classes.join(", ")}`, text: () => `${s.castingTime} · ${s.range} · ${s.components} · ${s.duration}\n\n${c.spells[s.slug]?.desc ?? ""}${c.spells[s.slug]?.higher ? `\n\nAt higher levels. ${c.spells[s.slug].higher}` : ""}` })),
      ...Object.values(c.conditions).map((x) => ({ kind: "Conditions", name: x.name, sub: "Condition", text: () => x.text })),
      ...c.rules.map((r) => ({ kind: "Rules", name: r.name, sub: "Rules", text: () => r.text.replace(/^#+ /gm, "") })),
      ...Object.entries(O.srd.magicItems).map(([k, m]) => ({ kind: "Magic items", name: m.name, sub: `${m.rarity}${m.attune ? ", requires attunement" : ""}`, text: () => c.magicItems[k] ?? "" })),
      ...Object.entries(O.srd.items).map(([k, i]) => ({ kind: "Equipment", name: i.name, sub: `${i.category} · ${i.cost} · ${i.weight} lb`, text: () => c.equipment[k] ?? "" })),
      ...Object.entries(O.srd.features).map(([, f]) => ({ kind: "Features", name: f.name, sub: "Class feature", text: () => f.text })),
      ...Object.values(O.srd.traits).map((t) => ({ kind: "Features", name: t.name, sub: "Racial trait", text: () => t.text })),
      ...Object.values(O.srd.feats).map((f) => ({ kind: "Features", name: f.name, sub: "Feat", text: () => f.text })),
      ...Object.values(O.srd.backgrounds).map((b) => ({ kind: "Features", name: `${b.name} (background)`, sub: "Background", text: () => `${b.feature.name}: ${b.feature.text}` })),
    ];
  }, [c]);
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    return all.filter((h) => (kind === "all" || h.kind === kind) && (!s || h.name.toLowerCase().includes(s))).slice(0, 60);
  }, [all, q, kind]);
  return (
    <section className="panel oc-comp">
      <h3>Rules &amp; spells (SRD 5.1)</h3>
      <input placeholder="Search spells, conditions, rules, items…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the rules" />
      <div className="oc-chips">{["all", "Spells", "Conditions", "Rules", "Magic items", "Equipment", "Features"].map((k) => <button key={k} className={kind === k ? "chip on" : "chip"} onClick={() => setKind(k)}>{k === "all" ? "All" : k}</button>)}</div>
      {!c && <p className="muted">Loading…</p>}
      {hits.map((h, i) => <details key={`${h.kind}-${h.name}-${i}`}><summary><b>{h.name}</b> <small className="muted">{h.sub}</small></summary><p className="oc-text">{h.text()}</p></details>)}
      <p className="muted" style={{ fontSize: ".75rem" }}>{O.SRD51_ATTRIBUTION}</p>
    </section>
  );
}
