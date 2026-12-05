import { turnWait, TURN_WAIT_POLL_MS } from "./turnWait";
import { AdvantageChips } from "../combat/TacticalCards";
import { useEffect, useMemo, useRef, useState } from "react";
import { checkLabel } from "@tableforge/shared";
import { api } from "../../api";
import { diceBus } from "../../dice3d/bus";
import { RichText, useRuleHelp } from "../rules/RuleHelp";
import { explainRuling } from "./rulingHelp";
import { foldState, pendingStore, rulingBus, successChance, TIME_LABEL, useRulings, type RulingView } from "./useRulings";
import "./referee.css";

type Mode = "normal" | "advantage" | "disadvantage";
const norm = (t: string) =>
  t
    .toLowerCase()
    .replace(/^\s*(i|we)\s+(?:will\s+|want to\s+|try to\s+|attempt to\s+)?/, "")
    .replace(/\b(my|your)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
/** The player's own words, unless the summary already says the same thing. */
const showQuote = (action: string, summary: string) => Boolean(action) && norm(action) !== norm(summary);
/** SRD passages worth showing: the topical ones (Climbing, Falling…), not the generic d20-test pages; at most two, short. */
function topicalCites(all?: string[]): string[] {
  const list = (all ?? []).filter(Boolean);
  const topical = list.filter((c) => !/D20 Tests|Difficulty Class|Rules Definitions › Ability Check\b|Ability Checks$/i.test(c));
  return (topical.length ? topical : list.slice(0, 1)).slice(0, 2).map((c) => c.replace(/^SRD [\d.]+ (p\.\d+) — (?:.*›\s*)?/, "SRD $1 · "));
}
const fmt = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const OUTCOME_LABEL: Record<string, string> = { success: "Success", failure: "Failure", fail_by_5: "Failed by 5 or more", auto: "" };

/**
 * The referee's call, shown before the dice: what you're attempting, the check and DC, Advantage /
 * Disadvantage and why, what each outcome means, and one big Roll. The DM can tweak the DC / mode,
 * roll for the player, or cancel. After the roll, the card turns into the result once the 3D dice land.
 */
export function RulingDock(props: { sessionId: string | null; meUserId: string | null; isDm: boolean; variant?: "phone" | "full" }) {
  const { pending, recent, refresh, setPending } = useRulings(props.sessionId);
  const [flash, setFlash] = useState<RulingView[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const mounted = useRef(Date.now());
  const watching = useRef(new Set<string>());

  // Live: refetch on any ruling event; a fresh resolution flashes its result after the dice land.
  useEffect(
    () =>
      rulingBus.on((ev) => {
        const id = ev.payload?.rulingId ?? ev.payload?.id;
        if (ev.kind === "ruling_resolved" && id) watching.current.add(id);
        void refresh();
      }),
    [refresh],
  );
  useEffect(() => {
    const fresh = recent.filter(
      (r) => (r.status === "resolved" || r.status === "applied") && watching.current.has(r.id) && !flash.some((f) => f.id === r.id) && Date.parse(r.createdAt) >= mounted.current - 10 * 60_000,
    );
    if (!fresh.length) return;
    for (const r of fresh) watching.current.delete(r.id);
    diceBus.afterLanding(() => setFlash((f) => [...fresh, ...f].slice(0, 2)));
  }, [recent]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!flash.length) return;
    const t = setTimeout(() => setFlash((f) => f.slice(0, -1)), 14_000);
    return () => clearTimeout(t);
  }, [flash]);

  const live = pending.filter((r) => !hidden.has(r.id));
  // A card waiting for its turn unlocks when initiative gets there: keep it fresh until then.
  const anyWaiting = live.some((r) => r.economy?.waitTurn);
  useEffect(() => {
    if (!anyWaiting) return;
    const t = setInterval(() => void refresh(), TURN_WAIT_POLL_MS);
    return () => clearInterval(t);
  }, [anyWaiting, refresh]);
  // Mine first, then the rest of the table's (the DM sees every one with controls).
  const ordered = [...live].sort((a, b) => Number(b.userId === props.meUserId) - Number(a.userId === props.meUserId));
  const mineCount = live.filter((r) => r.userId === props.meUserId).length;
  useEffect(() => pendingStore.set({ count: live.length, mine: mineCount }), [live.length, mineCount]);
  // Phone: a card can fold to a chip so it never blocks the map or the DM's controls.
  const phone = props.variant === "phone";
  const [, bump] = useState(0);
  const isFolded = (r: RulingView) => phone && foldState.isFolded(r.id, props.isDm && r.userId !== props.meUserId);
  const fold = (r: RulingView, v: boolean) => {
    foldState.set(r.id, v);
    bump((n) => n + 1);
  };
  if (!ordered.length && !flash.length) return null;
  return (
    <div className={`ruling-dock v-${props.variant ?? "full"}`} aria-live="polite">
      {flash.map((r) => (
        <RulingResult key={`r-${r.id}`} r={r} mine={r.userId === props.meUserId} onClose={() => setFlash((f) => f.filter((x) => x.id !== r.id))} />
      ))}
      {ordered.map((r) =>
        isFolded(r) ? (
          <RulingChip key={r.id} r={r} mine={r.userId === props.meUserId} onOpen={() => fold(r, false)} />
        ) : (
        <RulingCard
          key={r.id}
          r={r}
          mine={r.userId === props.meUserId}
          isDm={props.isDm}
          onFold={phone ? () => fold(r, true) : undefined}
          onGone={(next) => {
            setHidden((h) => new Set(h).add(r.id));
            if (next) watching.current.add(next.id);
            setPending((p) => p.filter((x) => x.id !== r.id));
            void refresh();
          }}
          onChanged={(next) => setPending((p) => p.map((x) => (x.id === next.id ? { ...x, ...next } : x)))}
        />
        ),
      )}
    </div>
  );
}

/** A folded card: one tappable line ("⚖ Bram · Athletics DC 12 · Roll") that opens it again. */
export function RulingChip(props: { r: RulingView; mine: boolean; onOpen: () => void }) {
  const { r } = props;
  const c = r.ruling.check;
  const blocked = Boolean(r.economy && !r.economy.ok);
  return (
    <button type="button" className={`ruling-chip${props.mine ? " mine" : ""}`} data-ruling-chip={r.id} onClick={props.onOpen} aria-label={`Open the ruling: ${r.line}`}>
      <span className="rc-seal" aria-hidden>
        ⚖
      </span>
      <span className="rch-text">
        <b>{props.mine ? "Your roll" : r.characterName}</b> · {r.ruling.summary}
        {r.ruling.attack ? ` · ${r.ruling.attack.weapon} attack` : c ? ` · ${checkLabel(c)}${c.dc != null ? ` DC ${c.dc}` : ""}` : ""}
      </span>
      <span className="rch-open">{turnWait(r.economy, { mine: props.mine, name: r.characterName }) ? "Your turn soon" : blocked ? "Needs DM" : props.mine && c ? "Roll" : "Open"}</span>
    </button>
  );
}

export function RulingCard(props: { r: RulingView; mine: boolean; isDm: boolean; onGone: (r?: RulingView) => void; onChanged: (r: RulingView) => void; onFold?: () => void }) {
  const { r, mine, isDm } = props;
  const ru = r.ruling;
  const c = ru.check;
  const [busy, setBusy] = useState<"" | "roll" | "cancel" | "patch">("");
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(false);
  const canRoll = mine || isDm;
  const compact = !canRoll;
  const atk = ru.attack ?? null;
  // The engine's mode: the DM's call combined with the character's conditions (Phase 3.1).
  const mode = (r.math?.mode ?? ru.mode ?? "normal") as Mode;
  const bonus = typeof r.bonus === "number" ? r.bonus : null;
  const acKnown = Boolean(c && c.dc > 0);
  const chance = c && bonus != null && acKnown ? successChance(c.dc, bonus, mode) : null;
  const label = atk ? `${atk.weapon} attack` : c ? checkLabel(c) : "";
  const short = atk ? "attack" : c ? (c.type === "save" ? `${cap(c.ability)} save` : c.skill ?? `${cap(c.ability)} check`) : "";
  const reasons = r.math?.modeReasons?.length ? r.math.modeReasons : ru.modeReason ? [ru.modeReason] : [];
  const cites = topicalCites(r.cites);
  const failBy5 = ru.onFailBy5 && ru.onFailBy5.trim() !== ru.onFailure.trim() ? ru.onFailBy5 : "";

  const beginner = useRuleHelp()?.newPlayer ? explainRuling(r, { mine }) : [];
  // Action economy: no action / bonus action / reaction left → it waits for the DM's "Allow anyway".
  const blocked = Boolean(r.economy && !r.economy.ok);
  const wait = turnWait(r.economy, { mine, name: r.characterName });
  const allow = blocked && isDm;
  async function roll() {
    setBusy("roll");
    setErr("");
    try {
      const out = await api<{ ruling: RulingView }>(`/api/rulings/${r.id}/roll`, { method: "POST", body: JSON.stringify(allow ? { override: true } : {}) });
      props.onGone(out.ruling);
    } catch (e: any) {
      setErr(e.message);
      setBusy("");
    }
  }
  async function cancel() {
    setBusy("cancel");
    try {
      await api(`/api/rulings/${r.id}/cancel`, { method: "POST", body: "{}" });
      props.onGone();
    } catch (e: any) {
      setErr(e.message);
      setBusy("");
    }
  }
  async function patch(body: { dc?: number; mode?: Mode }) {
    setBusy("patch");
    try {
      const out = await api<{ ruling: RulingView }>(`/api/rulings/${r.id}`, { method: "PATCH", body: JSON.stringify(body) });
      props.onChanged(out.ruling);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy("");
    }
  }

  if (compact) {
    return (
      <div className="ruling-card compact" data-ruling={r.id}>
        <span className="rc-seal" aria-hidden>
          ⚖
        </span>
        <div className="rc-compact-body">
          <strong>{r.characterName}</strong> attempts to {ru.summary.replace(/^\w/, (x) => x.toLowerCase())}
          {c && (
            <span className="rc-compact-check">
              {" "}
              · {label}{atk ? ` vs ${atk.targetName}` : c.dc != null ? ` DC ${c.dc}` : ""}
              {mode !== "normal" ? ` · ${mode === "advantage" ? "Advantage" : "Disadvantage"}` : ""}
            </span>
          )}
          <span className="rc-wait"> — {wait ? "waiting for " + (mine ? "your" : `${r.characterName}'s`) + " turn" : blocked ? "waiting on the DM (no " + (r.economy!.slot === "bonus" ? "bonus action" : r.economy!.slot) + " left)" : c ? "waiting for the roll" : "waiting"}</span>
        </div>
        {props.onFold && <FoldButton onFold={props.onFold} />}
      </div>
    );
  }

  return (
    <article className={`ruling-card full mode-${mode}`} data-ruling={r.id} aria-label={`Ruling: ${r.line}`}>
      <header className="rc-head">
        <span className="rc-eyebrow">
          <span className="rc-seal" aria-hidden>
            ⚖
          </span>
          {ru.requestedBy ? (mine ? "The DM asks for a roll" : `The DM asks ${r.characterName} for a roll`) : mine ? "The DM rules" : `The DM rules · ${r.characterName}`}
        </span>
        <span className="rc-head-end">
          <span className="rc-time" title="What it costs you">
            {ru.time?.cost === "minutes" && ru.time.minutes ? `${ru.time.minutes} min` : TIME_LABEL[ru.time?.cost ?? "action"] ?? "Action"}
          </span>
          {props.onFold && <FoldButton onFold={props.onFold} />}
        </span>
      </header>
      <h4 className="rc-title">{cap(ru.summary)}</h4>
      {showQuote(r.action, ru.summary) && <p className="rc-quote">“{r.action}”</p>}
      {ru.reason && <p className="rc-reason">{ru.reason}</p>}

      {beginner.length > 0 && (
        <div className="rc-beginner" role="note" data-testid="ruling-beginner">
          {beginner.map((tip) => (
            <p key={tip.title}><b>{tip.title}.</b> {tip.text}</p>
          ))}
        </div>
      )}

      {c && (
        <div className="rc-stats">
          <div className="rc-stat rc-check">
            <span className="rc-k">{atk ? "Attack roll" : c.type === "save" ? "Saving throw" : c.skill ? "Skill check" : "Ability check"}</span>
            <span className="rc-v">{label}</span>
          </div>
          {atk ? (
            <div className="rc-stat rc-dc">
              <span className="rc-k">Target</span>
              <span className="rc-v">{atk.targetName}</span>
              <span className="rc-sub">{acKnown ? `AC ${c.dc}` : "AC ?"} · {atk.damage} {atk.damageType ?? ""}</span>
            </div>
          ) : (
            <div className="rc-stat rc-dc">
              <span className="rc-k">DC</span>
              <span className="rc-v rc-big" title={c.dc == null ? "The DM keeps the DC hidden" : undefined}>{c.dc ?? "?"}</span>
              {c.dc != null && c.difficulty && <span className="rc-sub">{c.difficulty}</span>}
            </div>
          )}
          {bonus != null && (
            <div className="rc-stat rc-bonus">
              <span className="rc-k">{mine ? "You roll" : `${r.characterName} rolls`}</span>
              <span className="rc-v rc-big">d20{bonus ? fmt(bonus) : ""}</span>
              {r.math?.line && (
                <span className="rc-math" data-testid="ruling-math" title="From your character sheet">
                  {r.math.line}
                </span>
              )}
              {chance != null && (
                <span className="rc-odds" title="Chance to meet the DC">
                  <i style={{ width: `${Math.round(chance * 100)}%` }} />
                  <b>{Math.round(chance * 100)}%</b>
                </span>
              )}
            </div>
          )}
        </div>
      )}
      {(mode !== "normal" || reasons.length > 0) && (
        <p className={`rc-mode ${mode}`} data-testid="ruling-mode">
          <span className="rc-mode-tag">{mode === "advantage" ? "▲ Advantage" : mode === "disadvantage" ? "▼ Disadvantage" : "= Straight roll"}</span>
          {reasons.length > 0 && <span> — {reasons.join("; ")}</span>}
        </p>
      )}
      {reasons.length > 0 && <AdvantageChips sources={reasons.map((label: string) => ({ label, kind: mode === "disadvantage" ? "dis" : "adv" }) as const)} />}
      {r.math?.autoFail && <p className="rc-mode disadvantage">Automatic failure — {r.math.autoFail}</p>}

      <ul className="rc-stakes">
        <li className="ok">
          <span className="rc-k">{atk ? "Hit" : c ? "Success" : "What happens"}</span>
          <span className="rc-stake-text">
            <RichText text={ru.onSuccess} />
          </span>
        </li>
        {c && <li className="bad">
          <span className="rc-k">{atk ? "Miss" : "Failure"}</span>
          <span className="rc-stake-text">
            <RichText text={ru.onFailure} />
          </span>
        </li>}
        {c && !atk && failBy5 && (
          <li className="worse">
            <span className="rc-k">Fail by 5+</span>
            <span className="rc-stake-text">
            <RichText text={failBy5} />
          </span>
          </li>
        )}
      </ul>

      {wait && (
        <p className="rc-economy rc-turn-wait" role="status" data-testid="ruling-turn-wait">
          <span className="rc-economy-tag">{wait.tag}</span>
          <span>
            {wait.line}
            {isDm ? " You can allow it now anyway." : ""}
          </span>
        </p>
      )}
      {blocked && !wait && (
        <p className="rc-economy" role="status" data-testid="ruling-economy">
          <span className="rc-economy-tag">{r.economy!.slot === "bonus" ? "No bonus action left" : r.economy!.slot === "reaction" ? "Reaction used" : "No action left"}</span>
          <span>
            {r.economy!.reason}
            {isDm ? ". You can allow it anyway." : mine ? ". The DM can still allow it." : "."}
          </span>
        </p>
      )}
      {err && <p className="error rc-err">{err}</p>}
      <div className="rc-actions">
        <button type="button" className={`rc-roll${allow ? " allow" : ""}`} onClick={roll} disabled={Boolean(busy) || (blocked && !isDm)} data-testid="ruling-roll">
          <span className="rc-die" aria-hidden>
            <svg viewBox="0 0 24 24" width="22" height="22">
              <path d="M12 2 21 7v10l-9 5-9-5V7z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
              <path d="M12 2v6m9-1-9 1-9-1m9 1 5 9H7zm-5 9-4 0m14 0 4 0M12 22v-5" fill="none" stroke="currentColor" strokeWidth="1.1" opacity=".7" />
            </svg>
          </span>
          {busy === "roll"
            ? c
              ? "Rolling…"
              : "Resolving…"
            : wait && !isDm
              ? wait.button
              : blocked && !isDm
                ? "Waiting on the DM"
              : allow
                ? c
                  ? `Allow anyway · Roll${mine ? ` ${short}` : ` for ${r.characterName}`}`
                  : "Allow anyway"
                : !c
                  ? "Do it"
                  : mine
                    ? `Roll ${short}`
                    : `Roll for ${r.characterName}`}
        </button>
        <button type="button" className="rc-cancel ghost" onClick={cancel} disabled={Boolean(busy)}>
          {mine ? "Never mind" : "Cancel"}
        </button>
      </div>

      {isDm && c && !atk && (
        <div className="rc-dm" aria-label="DM controls">
          <span className="rc-dm-tag">DM</span>
          <span className="rc-stepper" role="group" aria-label="DC">
            <button type="button" onClick={() => patch({ dc: Math.max(5, c.dc - 1) })} disabled={Boolean(busy) || c.dc <= 5} aria-label="Lower DC">
              −
            </button>
            <b>DC {c.dc}</b>
            <button type="button" onClick={() => patch({ dc: Math.min(30, c.dc + 1) })} disabled={Boolean(busy) || c.dc >= 30} aria-label="Raise DC">
              +
            </button>
          </span>
          <span className="rc-seg" role="group" aria-label="Roll mode">
            {(["disadvantage", "normal", "advantage"] as Mode[]).map((m) => (
              <button key={m} type="button" className={m === mode ? "on" : ""} onClick={() => m !== mode && patch({ mode: m })} disabled={Boolean(busy)}>
                {m === "normal" ? "Straight" : m === "advantage" ? "Adv" : "Dis"}
              </button>
            ))}
          </span>
          <button type="button" className="rc-why ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? "Hide" : "World effects"}
          </button>
        </div>
      )}
      {isDm && open && r.dm && <DmDetails r={r} />}
      {cites.length > 0 && (
        <p className="rc-cites" title={r.cites?.join("\n")}>
          {cites.map((s) => (
            <span key={s}>{s}</span>
          ))}
        </p>
      )}
    </article>
  );
}

function FoldButton(props: { onFold: () => void }) {
  return (
    <button type="button" className="rc-fold ghost" onClick={props.onFold} aria-label="Fold the ruling to a chip" title="Fold to a chip (it stays waiting)">
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
        <path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

function DmDetails({ r }: { r: RulingView }) {
  const rows = useMemo(() => Object.entries(r.dm?.effects ?? {}).filter(([, v]) => v?.length), [r.dm]);
  return (
    <div className="rc-dm-details">
      <p className="muted">
        Source: <b>{r.dm?.source}</b>
        {r.dm?.meta?.attempts ? ` · ${r.dm.meta.attempts} model attempt${r.dm.meta.attempts === 1 ? "" : "s"}` : ""}
      </p>
      {rows.length ? (
        <dl>
          {rows.map(([branch, list]) => (
            <div key={branch}>
              <dt>{branch === "failBy5" ? "fail by 5" : branch}</dt>
              <dd>{list.map((e) => describeEffect(e)).join(" · ")}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="muted">No world changes.</p>
      )}
      {Boolean(r.dm?.meta?.fixes?.length) && <p className="muted rc-fixes">Fixed: {r.dm!.meta.fixes.slice(0, 4).join("; ")}</p>}
    </div>
  );
}

type Tgt = { token?: string; prop?: string; x?: number; y?: number; self?: boolean } | undefined;
const who = (t: Tgt) => (!t ? "" : t.self ? "actor" : t.token ?? t.prop ?? (t.x != null ? `(${t.x},${t.y})` : ""));

function describeEffect(e: { [k: string]: any }): string {
  switch (e.type) {
    case "elevation":
      return `${who(e.target)} → ${e.heightFt} ft${e.surface ? ` (${e.surface})` : ""}`;
    case "fall":
      return `${who(e.target)} falls ${e.heightFt} ft`;
    case "damage":
      return `${e.dice} ${e.damageType ?? ""} → ${who(e.target)}`.replace(/\s+/g, " ");
    case "condition":
      return `${who(e.target)} ${e.condition}`;
    case "prop":
      return `${e.prop} ${e.state}`;
    case "ignite":
      return `fire at ${who(e.at)}`;
    case "hazard":
      return `${e.kind}${e.radiusFt ? ` ${e.radiusFt} ft` : ""} at ${who(e.at)}`;
    case "stimulus":
      return `${e.loudness ? `${e.loudness.replace("_", " ")} ` : ""}${e.kind}${e.trickDc ? ` (trick DC ${e.trickDc})` : ""}`;
    case "attitude":
      return `${who(e.target)} → ${e.attitude}`;
    case "move":
      return `${who(e.target)} → ${who(e.to)}`;
    case "note":
      return String(e.text ?? "note");
    default:
      return String(e.type ?? "effect");
  }
}

export function RulingResult(props: { r: RulingView; mine: boolean; onClose: () => void }) {
  const { r } = props;
  const res = r.result;
  if (!res) return null;
  const beginner = useRuleHelp()?.newPlayer ? explainRuling(r, { mine: props.mine }) : [];
  const auto = res.outcome === "auto";
  const impossible = r.ruling.verdict === "impossible";
  const tone = auto ? (impossible ? "bad" : "ok") : res.outcome === "success" ? "ok" : res.outcome === "fail_by_5" ? "worse" : "bad";
  return (
    <article className={`ruling-card result ${tone}`} data-ruling-result={r.id}>
      <header className="rc-head">
        <span className="rc-eyebrow">
          <span className="rc-seal" aria-hidden>
            ⚖
          </span>
          {props.mine ? "You" : r.characterName} · {cap(r.ruling.summary)}
        </span>
        <button type="button" className="rc-x ghost" onClick={props.onClose} aria-label="Dismiss">
          ×
        </button>
      </header>
      {!auto && res.total != null ? (
        <div className="rc-verdict">
          <span className="rc-total">{res.total}</span>
          {r.ruling.attack ? <span className="rc-vs">vs {r.ruling.attack.targetName}</span> : res.dc != null && <span className="rc-vs">vs DC {res.dc}</span>}
          <span className="rc-out">{r.ruling.attack ? (res.outcome === "success" ? (res.kept === 20 ? "Critical hit!" : "Hit!") : "Miss") : OUTCOME_LABEL[res.outcome]}</span>
        </div>
      ) : (
        <div className="rc-verdict">
          <span className="rc-out">{impossible ? "Not possible" : "It works"}</span>
        </div>
      )}
      {(r.math?.modeReasons?.length ?? 0) > 0 && (
        <AdvantageChips sources={(r.math!.modeReasons as string[]).map((label) => ({ label, kind: (r as any).mode === "disadvantage" || r.ruling.mode === "disadvantage" ? "dis" : "adv" }) as const)} />
      )}
      <p className="rc-result-text">
        <RichText text={res.text} />
      </p>
      {beginner.length > 0 && (
        <div className="rc-beginner" role="note" data-testid="ruling-beginner">
          {beginner.map((tip) => (
            <p key={tip.title}><b>{tip.title}.</b> {tip.text}</p>
          ))}
        </div>
      )}
    </article>
  );
}
