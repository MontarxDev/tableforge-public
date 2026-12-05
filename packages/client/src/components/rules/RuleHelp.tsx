import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { buildLinkEntries, createLinker, glossaryEntry, linkify, type Linker, type TermKind } from "@tableforge/shared";
import { api } from "../../api";
import { SpellText } from "../spellbook/SpellText";
import "./rules.css";

type SourceKind = TermKind | "monster";
type Target = { kind: SourceKind; key: string; label: string };
type TermDoc = { kind: SourceKind; key: string; title: string; text: string; cite: string; short?: string | null; data?: Record<string, any> };

type TipItem = { id: number; kind: TermKind; key: string; label: string; x: number; y: number };
type Ctx = {
  catalogId: string;
  linker: Linker | null;
  newPlayer: boolean;
  setNewPlayer: (v: boolean) => void;
  open: (t: Target) => void;
  /** New-player mode: should this message show the first-time explanation for `termKey`? */
  claimFirst: (termKey: string, ownerId: string) => boolean;
  tips: TipItem[];
  showTip: (t: { kind: TermKind; key: string; label: string }, at: { x: number; y: number }, parentId?: number) => void;
  hideTipsFrom: (id: number) => void;
  hideAllTips: () => void;
};

const RuleCtx = createContext<Ctx | null>(null);
const NEW_KEY = "tf_new_player";
const SEEN_KEY = "tf_seen_terms";

const termCache = new Map<string, Promise<TermDoc>>();
function loadTerm(catalogId: string, t: Target): Promise<TermDoc> {
  const k = `${catalogId}|${t.kind}|${t.key}`;
  if (!termCache.has(k)) {
    const p = api<TermDoc>(`/api/catalogs/${catalogId}/term?kind=${t.kind}&key=${encodeURIComponent(t.key)}`);
    p.catch(() => termCache.delete(k));
    termCache.set(k, p);
  }
  return termCache.get(k)!;
}

/**
 * New-player rule help for a campaign: links rule terms / conditions / spells / items in
 * text to the official SRD text (bottom sheet on phones, floating card on desktop).
 */
export function RuleHelpProvider(props: { catalogId: string; children: ReactNode; linker?: Linker | null }) {
  const [linker, setLinker] = useState<Linker | null>(props.linker ?? null);
  const [target, setTarget] = useState<Target | null>(null);
  const [tips, setTips] = useState<TipItem[]>([]);
  const nextTip = useRef(1);
  const [newPlayer, setNewPlayerState] = useState(() => (typeof localStorage === "undefined" ? false : localStorage.getItem(NEW_KEY) === "1"));
  const seenBefore = useRef<Set<string>>(new Set(JSON.parse((typeof localStorage === "undefined" ? "[]" : localStorage.getItem(SEEN_KEY)) ?? "[]")));
  const owners = useRef(new Map<string, string>());

  useEffect(() => {
    if (props.linker) {
      setLinker(props.linker);
      return;
    }
    let alive = true;
    const q = (type: string) =>
      api<{ entities: { slug: string; name: string }[] }>(`/api/catalogs/${props.catalogId}/entities?entityType=${type}&summary=1`)
        .then((r) => r.entities ?? [])
        .catch(() => []);
    Promise.all([q("condition"), q("spell"), q("item")]).then(([conditions, spells, items]) => {
      if (!alive) return;
      setLinker(createLinker(buildLinkEntries({ conditions, spells, items })));
    });
    return () => {
      alive = false;
    };
  }, [props.catalogId, props.linker]);

  const hideAllTips = useCallback(() => setTips([]), []);
  const hideTipsFrom = useCallback((id: number) => setTips((cur) => {
    const i = cur.findIndex((t) => t.id === id);
    return i < 0 ? cur : cur.slice(0, i);
  }), []);
  const showTip = useCallback((t: { kind: TermKind; key: string; label: string }, at: { x: number; y: number }, parentId?: number) => {
    setTips((cur) => {
      const base = parentId != null ? cur.slice(0, cur.findIndex((x) => x.id === parentId) + 1) : cur;
      const already = base.find((x) => x.kind === t.kind && x.key === t.key);
      if (already && already === base[base.length - 1]) return cur.map((x) => (x.id === already.id ? { ...x, x: at.x, y: at.y } : x));
      const trimmed = already ? base.filter((x) => x.id !== already.id) : base;
      return [...trimmed, { ...t, x: at.x, y: at.y, id: nextTip.current++ }];
    });
  }, []);

  const setNewPlayer = useCallback((v: boolean) => {
    if (typeof localStorage !== "undefined") localStorage.setItem(NEW_KEY, v ? "1" : "0");
    setNewPlayerState(v);
  }, []);

  const claimFirst = useCallback((termKey: string, ownerId: string) => {
    const owner = owners.current.get(termKey);
    if (owner) return owner === ownerId;
    if (seenBefore.current.has(termKey)) return false;
    owners.current.set(termKey, ownerId);
    queueMicrotask(() => {
      const all = new Set([...seenBefore.current, ...owners.current.keys()]);
      if (typeof localStorage !== "undefined") localStorage.setItem(SEEN_KEY, JSON.stringify([...all]));
    });
    return true;
  }, []);

  const open = useCallback((t: Target) => {
    setTips([]);
    setTarget(t);
  }, []);

  const value = useMemo<Ctx>(
    () => ({ catalogId: props.catalogId, linker, newPlayer, setNewPlayer, open, claimFirst, tips, showTip, hideTipsFrom, hideAllTips }),
    [props.catalogId, linker, newPlayer, setNewPlayer, open, claimFirst, tips, showTip, hideTipsFrom, hideAllTips],
  );

  return (
    <RuleCtx.Provider value={value}>
      {props.children}
      {tips.length > 0 && <RuleTipStack />}
      {target && <RuleSheet catalogId={props.catalogId} target={target} onClose={() => setTarget(null)} />}
    </RuleCtx.Provider>
  );
}

export function useRuleHelp() {
  return useContext(RuleCtx);
}

const KIND_LABEL: Record<SourceKind, string> = { rule: "Rule", condition: "Condition", spell: "Spell", item: "Equipment", monster: "Monster" };

function tipAnchor(el: HTMLElement): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.bottom };
}

/** A tappable rules term. Hover (desktop) or a first tap (touch) opens a short, nestable tooltip; click or "Read more" opens the full rule. */
export function RuleTerm(props: { kind: TermKind; termKey: string; children: ReactNode; className?: string; tipParentId?: number }) {
  const ctx = useRuleHelp();
  const ref = useRef<HTMLButtonElement>(null);
  if (!ctx) return <>{props.children}</>;
  const label = typeof props.children === "string" ? props.children : props.termKey;
  const short = props.kind === "rule" || props.kind === "condition" ? glossaryEntry(props.termKey)?.short : null;
  const hoverTimer = useRef<number | null>(null);
  const openTip = () => {
    if (!ref.current) return;
    ctx.showTip({ kind: props.kind, key: props.termKey, label }, tipAnchor(ref.current), props.tipParentId);
  };
  const clearHover = () => {
    if (hoverTimer.current != null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  };
  return (
    <button
      ref={ref}
      type="button"
      className={`rule-term rule-${props.kind}${props.className ? ` ${props.className}` : ""}`}
      data-testid="rule-term"
      data-term={props.termKey}
      aria-label={`Rules help: ${props.termKey}`}
      title={short ?? `Rules help: ${props.termKey}`}
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        clearHover();
        hoverTimer.current = window.setTimeout(openTip, 150);
      }}
      onPointerLeave={clearHover}
      onFocus={() => {
        clearHover();
        openTip();
      }}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        // Touch / coarse pointers: first tap shows the short tooltip (keywords inside it are tappable).
        // A mouse click on a hover-capable device opens the full sheet.
        const hoverFine = typeof window !== "undefined" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
        if (!hoverFine) {
          openTip();
          return;
        }
        ctx.open({ kind: props.kind, key: props.termKey, label });
      }}
    >
      {props.children}
    </button>
  );
}

function RuleTipStack() {
  const ctx = useRuleHelp();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      const last = ctx?.tips[ctx.tips.length - 1];
      if (last) ctx.hideTipsFrom(last.id);
      else ctx?.hideAllTips();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctx, ctx?.tips]);
  if (!ctx || !ctx.tips.length) return null;
  return createPortal(
    <div className="rule-tips" data-testid="rule-tips" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="rule-tips-dismiss" aria-label="Close keyword tips" onClick={ctx.hideAllTips} />
      {ctx.tips.map((t, i) => (
        <RuleTipCard key={t.id} tip={t} depth={i} />
      ))}
    </div>,
    document.body,
  );
}

function RuleTipCard(props: { tip: TipItem; depth: number }) {
  const ctx = useRuleHelp();
  const { tip, depth } = props;
  const short = glossaryEntry(tip.key)?.short ?? glossaryEntry(tip.label)?.short ?? (tip.kind === "spell" || tip.kind === "item" ? `${KIND_LABEL[tip.kind]} — read the full text for details.` : "Tap Read more for the official rule.");
  const pad = 12;
  const width = 360;
  const left = Math.max(pad, Math.min(tip.x - width / 2, (typeof window === "undefined" ? width : window.innerWidth) - width - pad));
  const top = tip.y + 10 + depth * 8;
  return (
    <div
      className="rule-tip"
      data-testid="rule-tip"
      data-term={tip.key}
      role="tooltip"
      style={{ left, top, zIndex: 90 + depth }}
      onPointerEnter={() => { /* keep this tip while the pointer is inside it */ }}
    >
      <div className="rule-tip-kicker">{KIND_LABEL[tip.kind]}</div>
      <strong className="rule-tip-title">{tip.label}</strong>
      <p className="rule-tip-body">
        <RichText text={short} maxPerKey={8} omit={[tip.key]} tipParentId={tip.id} />
      </p>
      <button
        type="button"
        className="rule-tip-more"
        onClick={() => ctx?.open({ kind: tip.kind, key: tip.key, label: tip.label })}
      >
        Read more
      </button>
    </div>
  );
}

/**
 * Text with auto-linked rules terms. In new-player mode, the first time a rule term or
 * condition shows up, a one-line explanation is shown under the message.
 */
const CITE_SPLIT = /(\[[^\]\n]*\bSRD\b[^\]\n]*\])/;

export function RichText(props: { text: string; ownerId?: string; maxPerKey?: number; omit?: string[]; tipParentId?: number }) {
  if (!CITE_SPLIT.test(props.text)) return <RichTextInner {...props} />;
  // "[SRD 5.2.1 p.182 — Grappling]" citations render as quiet citation marks, not body text.
  const parts = props.text.split(CITE_SPLIT);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <cite key={i} className="srd-cite">
            {p.slice(1, -1)}
          </cite>
        ) : p ? (
          <RichTextInner key={i} text={p} maxPerKey={props.maxPerKey} omit={props.omit} tipParentId={props.tipParentId} ownerId={props.ownerId ? `${props.ownerId}-c${i}` : undefined} />
        ) : null,
      )}
    </>
  );
}

function RichTextInner(props: { text: string; ownerId?: string; maxPerKey?: number; omit?: string[]; tipParentId?: number }) {
  const ctx = useRuleHelp();
  const segs = useMemo(() => (ctx?.linker ? linkify(props.text, ctx.linker, props.maxPerKey ?? 1, props.omit ?? []) : [props.text]), [ctx?.linker, props.text, props.maxPerKey, props.omit]);
  if (!ctx) return <>{props.text}</>;
  const explain: { term: string; short: string }[] = [];
  if (ctx.newPlayer && props.ownerId) {
    for (const s of segs) {
      if (typeof s === "string" || (s.kind !== "rule" && s.kind !== "condition")) continue;
      const g = glossaryEntry(s.kind === "rule" ? s.key : s.text);
      if (!g) continue;
      if (ctx.claimFirst(`${s.kind}:${s.key}`, props.ownerId) && !explain.some((x) => x.term === g.term)) explain.push({ term: g.term, short: g.short });
    }
  }
  return (
    <>
      {segs.map((s, i) =>
        typeof s === "string" ? (
          <Fragment key={i}>{s}</Fragment>
        ) : (
          <RuleTerm key={i} kind={s.kind} termKey={s.key} tipParentId={props.tipParentId}>
            {s.text}
          </RuleTerm>
        ),
      )}
      {explain.length > 0 && (
        <span className="rule-explain" role="note">
          {explain.map((x) => (
            <span key={x.term}>
              <b>{x.term}:</b> {x.short}
            </span>
          ))}
        </span>
      )}
    </>
  );
}

function RuleSheet(props: { catalogId: string; target: Target; onClose: () => void }) {
  const [doc, setDoc] = useState<TermDoc | null>(null);
  const [err, setErr] = useState("");
  const { target, onClose } = props;
  useEffect(() => {
    setDoc(null);
    setErr("");
    loadTerm(props.catalogId, target)
      .then(setDoc)
      .catch((e) => setErr(e.message));
  }, [props.catalogId, target]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const short = doc?.short ?? glossaryEntry(target.label)?.short ?? null;
  const text = (doc?.text ?? "")
    .replace(/^\[[^\]\n]+\]\s*$/m, "")
    .replace(/\s+•\s+/g, "\n- ")
    .trim();
  return createPortal(
    <div className="rule-overlay" onClick={onClose}>
      <div className="rule-sheet" role="dialog" aria-modal="true" aria-label={`${doc?.title ?? target.label} — SRD text`} onClick={(e) => e.stopPropagation()}>
        <div className="rule-grip" aria-hidden />
        <div className="rule-kicker">{KIND_LABEL[target.kind]}</div>
        <h3 className="rule-title">{doc?.title ?? target.label}</h3>
        <button type="button" className="rule-close secondary" onClick={onClose} aria-label="Close">
          ✕
        </button>
        {short && (
          <p className="rule-short">
            <span>In short</span>
            <RichText text={short} maxPerKey={8} omit={[target.key, target.label]} />
          </p>
        )}
        {doc?.kind === "spell" && doc.data && (
          <p className="rule-meta">
            {doc.data.level === 0 ? "Cantrip" : `Level ${doc.data.level}`} {doc.data.school} · {doc.data.castingTime} · {doc.data.range}
            {doc.data.concentration ? " · Concentration" : ""}
            {doc.data.ritual ? " · Ritual" : ""}
          </p>
        )}
        {doc?.kind === "monster" && doc.data && (
          <p className="rule-meta">
            {[doc.data.ac != null && `AC ${doc.data.ac}`, doc.data.hp != null && `HP ${doc.data.hp}`, doc.data.cr != null && `CR ${doc.data.cr}`].filter(Boolean).join(" · ")}
          </p>
        )}
        {doc?.kind === "item" && doc.data && (
          <p className="rule-meta">
            {[doc.data.category, doc.data.damage && `${doc.data.damage} ${doc.data.damageType ?? ""}`, doc.data.baseAc && `AC ${doc.data.baseAc}`, doc.data.cost, doc.data.weight]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        <div className="rule-body">
          {!doc && !err && <p className="muted">Opening the rules…</p>}
          {err && <p className="muted">No SRD entry found for this term.</p>}
          {doc && <SpellText markdown={text} renderPlain={(s) => <RichText text={s} maxPerKey={8} omit={[target.key, target.label]} />} />}
        </div>
        {doc?.cite && <div className="rule-cite">{doc.cite}</div>}
      </div>
    </div>,
    document.body,
  );
}

export type ReplySource = { kind: SourceKind; key: string; title: string; cite: string };

const pageOf = (cite: string) => /\bp\.(\d+)/.exec(cite)?.[1];

/**
 * The SRD passages the app retrieved and checked this reply against. Shown under the DM's reply so
 * every ruling is traceable; tap one for the official text.
 */
export function RulesSources(props: { sources?: ReplySource[] | null }) {
  const ctx = useRuleHelp();
  const list = props.sources ?? [];
  if (!list.length) return null;
  const edition = /SRD\s*([\d.]+)/.exec(list[0].cite)?.[1];
  return (
    <span className="rules-sources" role="group" aria-label="Rules sources">
      <span className="rules-sources-label" title="Ruled from the official System Reference Document">
        <svg viewBox="0 0 16 16" aria-hidden width="12" height="12">
          <path d="M2 3.2C2 2.5 2.5 2 3.2 2H7c.6 0 1 .4 1 1v10.5c-.3-.6-.9-1-1.6-1H2V3.2Zm12 0c0-.7-.5-1.2-1.2-1.2H9c-.6 0-1 .4-1 1v10.5c.3-.6.9-1 1.6-1H14V3.2Z" fill="currentColor" />
        </svg>
        SRD{edition ? ` ${edition}` : ""}
      </span>
      {list.map((s) => (
        <button
          key={`${s.kind}:${s.key}`}
          type="button"
          className={`rules-source k-${s.kind}`}
          title={s.cite}
          disabled={!ctx}
          onClick={(e) => {
            e.stopPropagation();
            ctx?.open({ kind: s.kind, key: s.key, label: s.title });
          }}
        >
          {s.title}
          {pageOf(s.cite) && <small>p.{pageOf(s.cite)}</small>}
        </button>
      ))}
    </span>
  );
}

/** "New to D&D?" switch that turns on first-time explanations. */
export function NewPlayerToggle(props: { compact?: boolean }) {
  const ctx = useRuleHelp();
  if (!ctx) return null;
  return (
    <label className={`new-player-toggle${props.compact ? " compact" : ""}`}>
      <input type="checkbox" checked={ctx.newPlayer} onChange={(e) => ctx.setNewPlayer(e.target.checked)} />
      <span className="np-switch" aria-hidden />
      <span>New player tips</span>
    </label>
  );
}
