import { useEffect, useMemo, useState } from "react";
import { api } from "../../api";
import { downloadAuthed } from "./files";
import { auditSheet, compareEquip, editionForCatalog, formatDelta, gearSlot, type GearData, type ItemCompareView } from "@tableforge/shared";
import { CarryBar, ReactionPrefs } from "../combat/TacticalCards";

function catalogLookup(items: any[] | undefined): (slug: string) => GearData | null {
  const list = items ?? [];
  return (slug) => {
    const it = list.find((x) => x.slug === slug);
    if (!it) return null;
    const d = it.data && typeof it.data === "object" ? it.data : it;
    return { ...d, category: d.category ?? it.category, name: it.name ?? d.name } as GearData;
  };
}

/** 7. Rest panel: short rest spends Hit Dice (roll each), long rest once per 24h (server enforces). */
function RestPanel({ ch, sessionId, onSheet, isDm }: { ch: any; sessionId?: string | null; onSheet: (s: any) => void; isDm?: boolean }) {
  const [n, setN] = useState(0);
  const [msg, setMsg] = useState("");
  const [reason, setReason] = useState("");
  const [blocked, setBlocked] = useState<"short" | "long" | null>(null);
  const level = ch.sheet?.level ?? 1;
  const left = level - (ch.sheet?.hitDiceUsed ?? 0);
  const hd = ch.sheet?.hitDie ?? 8;
  const rest = async (type: "short" | "long", override = false) => {
    setMsg("");
    if (!override) setBlocked(null);
    const rolls = type === "short" ? Array.from({ length: n }, () => 1 + Math.floor(Math.random() * hd)) : undefined;
    try {
      const r = await api<{ sheet: any; event?: any; text?: string }>(`/api/characters/${ch.id}/rest`, {
        method: "POST",
        body: JSON.stringify({ type, sessionId, hitDiceRolls: rolls, override: override || undefined, reason: override ? reason : undefined }),
      });
      onSheet(r.sheet);
      setMsg(r.text ?? r.event?.payload?.text ?? r.event?.text ?? (type === "short" ? "Short rest done" : "Long rest done"));
      setN(0);
      setBlocked(null);
      setReason("");
    } catch (e: any) {
      setMsg(e.message);
      if (isDm) setBlocked(type);
    }
  };
  return (
    <div className="util-rest" data-testid="rest-panel">
      <div className="util-row">
        <strong>Hit Dice {left}/{level} (d{hd})</strong>
        <button type="button" className="ghost" disabled={n <= 0} onClick={() => setN(n - 1)} aria-label="One fewer">−</button>
        <span>{n}</span>
        <button type="button" className="ghost" disabled={n >= left} onClick={() => setN(n + 1)} aria-label="One more">+</button>
        <button type="button" className="secondary" onClick={() => void rest("short")}>Short rest{n ? ` (spend ${n})` : ""}</button>
        <button type="button" className="secondary" onClick={() => void rest("long")}>Long rest</button>
      </div>
      {msg && <small className="muted">{msg}</small>}
      {isDm && blocked && (
        <div className="dm-ov-retry" data-testid="rest-dm-override">
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" aria-label="Override reason" />
          <button type="button" onClick={() => void rest(blocked, true)} data-testid="rest-dm-override-btn">DM override</button>
        </div>
      )}
    </div>
  );
}

const FINESSE = /dagger|rapier|shortsword|scimitar|whip/i;
const RANGED = /bow|crossbow|dart|sling|blowgun/i;

/** "Defend my numbers" (2014 table lesson): recompute rules math from the sheet, offline. */
function NumbersCheck({ sheet }: { sheet: any }) {
  const rolls = (sheet.levelHistory ?? []).filter((r: any) => r.level > 1).sort((a: any, b: any) => a.level - b.level).map((r: any) => (r.method === "roll" ? r.roll : undefined));
  const r = auditSheet({
    classSlug: sheet.classSlug, level: sheet.level, abilities: sheet.abilities ?? {}, maxHp: sheet.maxHp, hitDie: sheet.hitDie,
    hpRolls: rolls.some((x: any) => x != null) ? rolls : undefined, tough: (sheet.feats ?? []).includes("tough"), proficiencyBonus: sheet.proficiencyBonus,
    weapons: (sheet.inventory ?? []).filter((i: any) => i.category === "weapon").map((i: any) => ({ name: i.name, finesse: FINESSE.test(i.name), ranged: RANGED.test(i.name) })),
    spells: [...(sheet.spellbook?.prepared ?? []), ...(sheet.spellbook?.cantrips ?? [])], subclassSlug: sheet.subclassSlug, options: [sheet.backgroundSlug, sheet.lineageSlug].filter(Boolean),
  });
  return (
    <div className="util-audit" data-testid="numbers-check">
      <ul>
        {r.lines.map((l) => (
          <li key={l.field} className={l.ok ? "" : "error"}>
            <strong>{l.field}: {l.value}</strong> <small className="muted">{l.math} [{l.source}]</small>
            {!l.ok && <div>{l.fix}</div>}
          </li>
        ))}
        {r.notes.map((n, i) => (
          <li key={i} className={n.kind === "warning" ? "error" : "muted"}>{n.kind === "dm-approval" ? "DM's call: " : ""}{n.text}</li>
        ))}
      </ul>
    </div>
  );
}


export function ItemCompareCard(props: { view: ItemCompareView; onConfirm: () => void; onCancel: () => void }) {
  const v = props.view;
  return (
    <aside className="item-compare item-compare--tips" data-testid="item-compare" aria-label="Compare gear">
      <header className="item-compare-head">
        <strong>Swap gear</strong>
        <p className="muted">Replace {v.currentName} with {v.nextName}?</p>
      </header>
      <div className="item-compare-pair">
        <div className="item-compare-tip is-next">
          <span className="item-compare-tag">New</span>
          <strong>{v.nextName}</strong>
        </div>
        <div className="item-compare-tip is-current">
          <span className="item-compare-tag equipped">Equipped</span>
          <strong>{v.currentName}</strong>
        </div>
      </div>
      <table className="item-compare-table">
        <thead>
          <tr>
            <th></th>
            <th>{v.nextName}</th>
            <th>{v.currentName}</th>
          </tr>
        </thead>
        <tbody>
          {v.rows.map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}</th>
              <td>
                {r.next}
                {r.delta != null && r.delta !== 0 && (
                  <small className={r.delta > 0 ? "up" : "down"} data-testid="item-compare-delta"> {formatDelta(r.delta)}</small>
                )}
              </td>
              <td>{r.current}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="util-row">
        <button type="button" data-testid="item-compare-confirm" onClick={props.onConfirm}>
          Wear {v.nextName}
        </button>
        <button type="button" className="secondary" data-testid="item-compare-cancel" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </aside>
  );
}

/** Phase 5.1: sheet PDF, JSON export, equip armor/shield (engine recomputes AC) and Stand up from Prone. */
export function CharacterTools(props: { character: any; sessionId?: string | null; onSheet: (sheet: any) => void; compact?: boolean; isDm?: boolean; catalogItems?: any[] }) {
  const ch = props.character;
  const [ac, setAc] = useState<{ ac: number; parts: string[] } | null>(null);
  const [err, setErr] = useState("");
  const [check, setCheck] = useState(false);
  const [armorSlugs, setArmorSlugs] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<{ slug: string; view: ItemCompareView } | null>(null);
  const inv: any[] = ch?.sheet?.inventory ?? [];
  const lookup = useMemo(() => catalogLookup(props.catalogItems), [props.catalogItems]);
  useEffect(() => {
    if (!ch?.id) return;
    api<{ ac: number; parts: string[] }>(`/api/characters/${ch.id}/ac`).then(setAc).catch(() => {});
  }, [ch?.id, JSON.stringify(inv.map((i) => [i.slug, i.equipped]))]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ch?.catalogId) return;
    const want = inv.filter((i) => i.category === "armor" || /armor|mail|shield|plate|hide|breastplate/i.test(i.name)).map((i) => i.slug);
    setArmorSlugs(new Set(want));
  }, [ch?.id, inv.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ch?.id) return null;
  const prone = (ch.sheet?.conditions ?? []).includes("prone");
  const equip = async (slug: string, on: boolean) => {
    setErr("");
    try {
      const r = await api<{ sheet: any; ac: any }>(`/api/characters/${ch.id}/equip`, { method: "POST", body: JSON.stringify({ slug, equipped: on, sessionId: props.sessionId }) });
      props.onSheet(r.sheet);
      setAc(r.ac);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  const stand = async () => {
    try {
      const r = await api<{ sheet: any }>(`/api/characters/${ch.id}/stand`, { method: "POST", body: JSON.stringify({ sessionId: props.sessionId }) });
      props.onSheet(r.sheet);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  const wearable = inv.filter((i) => armorSlugs.has(i.slug) || ["body", "shield", "weapon"].includes(gearSlot(lookup(i.slug))));
  const requestEquip = (slug: string, on: boolean) => {
    if (!on) {
      setPending(null);
      void equip(slug, false);
      return;
    }
    const view = compareEquip(ch.sheet, slug, lookup, { classProfs: ch.sheet?.proficiencies ?? [] });
    if (view) setPending({ slug, view });
    else void equip(slug, true);
  };
  const safe = ch.name.replace(/[^\w-]+/g, "_");
  return (
    <section className={`${props.compact ? "ps-card" : "panel"} util-tools`} data-testid="char-tools" aria-label="Character tools">
      <div className="util-row">
        <strong>AC {ch.sheet?.ac}</strong>
        {ac && <small className="muted" data-testid="ac-breakdown">{ac.parts.join(" + ")}</small>}
      </div>
      {prone && (
        <button type="button" className="util-stand" data-testid="stand-up" onClick={() => void stand()}>
          Stand up (half your speed)
        </button>
      )}
      {wearable.length > 0 && (
        <div className="util-row util-equip">
          {wearable.map((i) => (
            <button key={i.slug} type="button" className={i.equipped ? "" : "secondary"} aria-pressed={Boolean(i.equipped)} data-testid={`equip-${i.slug}`} onClick={() => requestEquip(i.slug, !i.equipped)}>
              {i.equipped ? "✓ Wearing" : "Wear"} {i.name}
            </button>
          ))}
        </div>
      )}
      {pending && (
        <ItemCompareCard view={pending.view} onConfirm={() => { const slug = pending.slug; setPending(null); void equip(slug, true); }} onCancel={() => setPending(null)} />
      )}
      <div className="util-row">
        <button type="button" className="secondary" data-testid="sheet-pdf" onClick={() => void downloadAuthed(`/api/characters/${ch.id}/sheet.pdf`, `${safe}-sheet.pdf`).catch((e) => setErr(e.message))}>
          ⤓ PDF sheet
        </button>
        <button type="button" className="secondary" onClick={() => void downloadAuthed(`/api/characters/${ch.id}/export`, `${safe}.tfchar.json`).catch((e) => setErr(e.message))}>
          ⤓ Export JSON
        </button>
        {props.sessionId && (
          <button type="button" className="secondary" data-testid="recap-pdf" onClick={() => void downloadAuthed(`/api/sessions/${props.sessionId}/recap.pdf`, `session-recap.pdf`).catch((e) => setErr(e.message))}>
            ⤓ Recap PDF
          </button>
        )}
      </div>
      {!props.compact && <RestPanel ch={ch} sessionId={props.sessionId} onSheet={props.onSheet} isDm={props.isDm} />}
      <CarryBar weightLb={inv.reduce((n, i: any) => n + (Number(i.weightLb ?? i.weight) || 0) * (i.qty || 1), 0)} str={ch.sheet?.abilities?.str ?? 10} />
      <details className="util-reactions">
        <summary>Reaction settings</summary>
        <ReactionPrefs
          prefs={(ch.sheet as any)?.reactionPrefs ?? {}}
          onChange={(p) => {
            props.onSheet({ ...ch.sheet, reactionPrefs: p } as any);
            api<{ prefs: any }>(`/api/characters/${ch.id}/reaction-prefs`, { method: "PUT", body: JSON.stringify({ prefs: p }) }).catch((e) => setErr(String(e?.message ?? e)));
          }}
        />
      </details>
      {editionForCatalog(ch.sheet?.catalogId) === "2014" && (
        <div className="util-row">
          <button type="button" className="secondary" data-testid="numbers-check-toggle" aria-expanded={check} onClick={() => setCheck(!check)}>
            {check ? "Hide the math" : "Check my numbers (2014)"}
          </button>
        </div>
      )}
      {check && ch.sheet && <NumbersCheck sheet={ch.sheet} />}
      {err && <p className="error">{err}</p>}
    </section>
  );
}
