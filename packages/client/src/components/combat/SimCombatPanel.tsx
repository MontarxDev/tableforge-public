import { Icon } from "../ui/Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CombatIntent, IntentKind, ResolveBeat, SimultaneousState } from "@tableforge/shared";
import { ReactionPause } from "./ReactionPause";
import { api } from "../../api";
import { useSpells } from "../spellbook/spellData";
import "./sim-planner.css";

/** The phone's intent picker (Phase 3.3): one tap for the action, one for the target, then Ready. */
const INTENTS: { kind: IntentKind; icon: string; label: string; needs: "foe" | "ally" | "any" | "none"; hint: string }[] = [
  { kind: "attack", icon: "attack", label: "Attack", needs: "foe", hint: "Strike a foe — you close in first if you need to" },
  { kind: "cast", icon: "cast", label: "Spell", needs: "any", hint: "Cast from your spellbook (the slot is spent)" },
  { kind: "move", icon: "move", label: "Move", needs: "any", hint: "Move toward someone, or drag your token on the map" },
  { kind: "item", icon: "potion", label: "Item", needs: "ally", hint: "Drink a potion, or pour it down an ally's throat" },
  { kind: "dash", icon: "dash", label: "Dash", needs: "any", hint: "Double your movement this round" },
  { kind: "dodge", icon: "dodge", label: "Dodge", needs: "none", hint: "Attacks against you have Disadvantage" },
  { kind: "ready", icon: "wait", label: "Ready", needs: "foe", hint: "Hold your attack — it goes off at the end of the round" },
  { kind: "disengage", icon: "run", label: "Disengage", needs: "none", hint: "Step away without Opportunity Attacks" },
];
const HEAL_SPELL = /cure|heal|healing|spare-the-dying|aid/;

type Combatant = { id: string; name: string; isPc?: boolean; hp?: number; maxHp?: number; hpState?: string };

type Props = {
  combatId: string;
  campaignId: string;
  isDm: boolean;
  /** Own combatant id (PC token / character). */
  myCombatantId: string | null;
  myName: string;
  /** Live combat state (combatants for target chips). */
  combat?: { combatants?: Combatant[]; round?: number } | null;
  /** The player's character (spells, potions, weapons). */
  character?: any | null;
  catalogId?: string;
  /** Pushed by the table stream (faster than polling). */
  live?: SimultaneousState | null;
  variant?: "phone" | "full";
  version?: number;
  onState?: (s: SimultaneousState | null) => void;
  /** Seconds before an unanswered reaction is skipped. Default 8. */
  reactionTimeoutSec?: number;
};

const isDown = (c?: Combatant | null) => Boolean(c && ((typeof c.hp === "number" && c.hp <= 0) || c.hpState === "down" || c.hpState === "dead"));

/** Planning HUD: intent picker, target chips, ready-up, live plans, resolve feed + DM controls. */
export function SimCombatPanel(props: Props) {
  const [state, setState] = useState<SimultaneousState | null>(null);
  const [mode, setMode] = useState<"classic" | "simultaneous">("classic");
  const [kind, setKind] = useState<IntentKind | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [spellSlug, setSpellSlug] = useState("");
  const [itemName, setItemName] = useState("");
  const [weapon, setWeapon] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const phone = props.variant === "phone";
  const { spells } = useSpells(props.catalogId ?? props.character?.catalogId);
  const [castable, setCastable] = useState<string[]>([]);

  const load = async () => {
    try {
      const r = await api<{ state: SimultaneousState | null; combatMode?: string }>(`/api/combat/${props.combatId}/sim`);
      setState(r.state);
      if (r.combatMode === "simultaneous" || r.combatMode === "classic") setMode(r.combatMode);
      props.onState?.(r.state);
    } catch {
      /* ignore */
    }
  };
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 2500);
    return () => clearInterval(t);
  }, [props.combatId, props.version]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (props.live && props.live.combatId === props.combatId) setState(props.live);
  }, [props.live, props.combatId]);
  useEffect(() => {
    if (!props.character?.id) return;
    api<{ castable: { slug: string }[] }>(`/api/characters/${props.character.id}/spellbook`)
      .then((v) => setCastable((v.castable ?? []).map((c) => c.slug)))
      .catch(() => setCastable([]));
  }, [props.character?.id]);

  const phase = state?.phase ?? "idle";
  const combatants: Combatant[] = props.combat?.combatants ?? [];
  const me = combatants.find((c) => c.id === props.myCombatantId) ?? null;
  const myIntent = state?.intents.find((i) => i.combatantId === props.myCombatantId) ?? null;
  const foes = combatants.filter((c) => !c.isPc && !isDown(c));
  const allies = combatants.filter((c) => c.isPc && !isDown(c));
  const pcs = state?.intents.filter((i) => i.isPc) ?? [];
  const partyPcs = combatants.filter((c) => c.isPc);
  const readyCount = pcs.filter((i) => i.locked).length;

  // Sync the picker with what's already on the server (another device, the map drag).
  const synced = useRef<string | null>(null);
  useEffect(() => {
    if (!myIntent || synced.current === myIntent.updatedAt) return;
    synced.current = myIntent.updatedAt;
    setKind(myIntent.kind);
    setTargetId(myIntent.targetId ?? null);
    if (myIntent.spellSlug) setSpellSlug(myIntent.spellSlug);
    if (myIntent.itemName) setItemName(myIntent.itemName);
  }, [myIntent?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (phase !== "planning") synced.current = null;
  }, [phase]);

  const inv: any[] = props.character?.sheet?.inventory ?? [];
  const potions = inv.filter((i) => /potion/.test(String(i.slug)) && (i.qty ?? 1) > 0);
  const weapons = inv.filter((i) => /weapon/i.test(String(i.category ?? "")) || /sword|axe|bow|dagger|mace|spear|staff|hammer|crossbow|club|rapier|scimitar|sling|javelin|flail|halberd|glaive|pike|trident|whip|maul|sickle|dart/.test(String(i.slug)));
  const spellList = useMemo(() => {
    const byslug = new Map((spells ?? []).map((s: any) => [s.slug, s]));
    return castable.map((slug) => ({ slug, name: (byslug.get(slug) as any)?.name ?? slug.replace(/-/g, " "), level: Number((byslug.get(slug) as any)?.data?.level ?? 0) })).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  }, [castable, spells]);
  const spec = INTENTS.find((i) => i.kind === kind) ?? null;
  const healing = kind === "cast" && HEAL_SPELL.test(spellSlug);
  const targets = !spec ? [] : spec.needs === "foe" ? foes : spec.needs === "ally" ? allies : kind === "cast" ? (healing ? allies : foes) : [...foes, ...allies.filter((a) => a.id !== props.myCombatantId)];
  const available = INTENTS.filter((i) => (i.kind === "cast" ? spellList.length > 0 : i.kind === "item" ? potions.length > 0 : true));

  function labelFor(k: IntentKind, tgt: Combatant | null): string {
    const t = tgt?.name;
    switch (k) {
      case "attack":
        return `${weapon ? weapon : "Attack"}${t ? ` → ${t}` : ""}`;
      case "cast":
        return `${spellList.find((s) => s.slug === spellSlug)?.name ?? "Spell"}${t ? ` → ${t}` : ""}`;
      case "item":
        return `${itemName || "Potion"}${t && tgt?.id !== props.myCombatantId ? ` → ${t}` : ""}`;
      case "move":
      case "dash":
        return `${k === "dash" ? "Dash" : "Move"}${t ? ` toward ${t}` : ""}`;
      case "ready":
        return `Ready${t ? ` vs ${t}` : ""}`;
      default:
        return INTENTS.find((i) => i.kind === k)?.label ?? k;
    }
  }

  async function send(patch: { kind?: IntentKind; targetId?: string | null; spellSlug?: string; itemName?: string; weapon?: string; locked?: boolean }) {
    if (!props.myCombatantId) return setMsg("No combatant linked");
    const k = patch.kind ?? kind;
    if (!k) return;
    const tId = patch.targetId !== undefined ? patch.targetId : targetId;
    const tgt = combatants.find((c) => c.id === tId) ?? null;
    const sp = patch.spellSlug ?? spellSlug;
    const it = patch.itemName ?? itemName;
    const wp = patch.weapon ?? weapon;
    setBusy(true);
    setMsg("");
    try {
      const keepPath = myIntent?.path?.length && (k === "move" || k === "dash" || k === "attack") && !tId ? myIntent.path : [];
      const out = await api<{ state: SimultaneousState }>(`/api/combat/${props.combatId}/sim/intent`, {
        method: "PUT",
        body: JSON.stringify({
          combatantId: props.myCombatantId,
          name: props.myName,
          isPc: true,
          kind: k,
          label: labelFor(k, tgt),
          targetId: tId,
          targetName: tgt?.name ?? null,
          spellSlug: k === "cast" ? sp || undefined : undefined,
          itemName: k === "item" ? it || undefined : k === "attack" || k === "ready" ? wp || undefined : undefined,
          path: keepPath,
          stealth: false,
          locked: patch.locked ?? false,
        }),
      });
      if (out?.state) setState(out.state);
    } catch (e: any) {
      setMsg(e.message ?? "Failed");
    } finally {
      setBusy(false);
    }
  }

  function pickKind(k: IntentKind) {
    setKind(k);
    const s = INTENTS.find((i) => i.kind === k)!;
    // Keep a still-valid target; otherwise the only foe is picked for you.
    let t = targetId && (s.needs === "foe" ? foes : s.needs === "ally" ? allies : [...foes, ...allies]).some((c) => c.id === targetId) ? targetId : null;
    if (!t && s.needs === "foe" && foes.length === 1) t = foes[0]!.id;
    if (!t && k === "item") t = props.myCombatantId;
    if (s.needs === "none") t = null;
    let sp = spellSlug;
    if (k === "cast" && !sp && spellList.length) sp = spellList.find((x) => x.level > 0)?.slug ?? spellList[0]!.slug;
    let it = itemName;
    if (k === "item" && !it && potions.length) it = potions[0].name ?? potions[0].slug;
    setTargetId(t);
    setSpellSlug(sp);
    setItemName(it);
    void send({ kind: k, targetId: t, spellSlug: sp, itemName: it });
  }

  async function ready(locked: boolean) {
    if (!props.myCombatantId) return;
    if (!myIntent && kind) await send({ locked });
    setBusy(true);
    try {
      await api(`/api/combat/${props.combatId}/sim/ready`, { method: "POST", body: JSON.stringify({ combatantId: props.myCombatantId, locked }) });
      await load();
    } catch (e: any) {
      setMsg(e.message ?? "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function react(reactionId: string, decision: "taken" | "skipped" | "dm_override") {
    setBusy(true);
    try {
      await api(`/api/combat/${props.combatId}/sim/reaction`, { method: "POST", body: JSON.stringify({ reactionId, decision }) });
      await load();
    } catch (e: any) {
      setMsg(e.message ?? "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function dm(path: string, body: Record<string, unknown> = {}) {
    setBusy(true);
    try {
      await api(`/api/combat/${props.combatId}/sim/${path}`, { method: "POST", body: JSON.stringify(body) });
      await load();
    } catch (e: any) {
      setMsg(e.message ?? "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function setCampaignMode(next: "classic" | "simultaneous") {
    setBusy(true);
    try {
      await api(`/api/campaigns/${props.campaignId}/settings`, { method: "PUT", body: JSON.stringify({ combatMode: next }) });
      setMode(next);
      setMsg(next === "simultaneous" ? "New fights open a planning window" : "New fights use classic turns");
    } catch (e: any) {
      setMsg(e.message ?? "Failed");
    } finally {
      setBusy(false);
    }
  }

  const timerPct = state ? Math.max(0, Math.min(100, (state.timerSec / Math.max(1, state.timerMax)) * 100)) : 0;
  const iAmDown = isDown(me);
  const canPlan = Boolean(props.myCombatantId && me && !iAmDown);

  return (
    <section className={`tf-card sim-combat-panel sim-planner v-${phone ? "phone" : "full"} phase-${phase}`} data-testid="sim-combat-panel" aria-label="Simultaneous combat">
      <header className="sp-head">
        <h3>
          {phase === "planning" ? `Round ${state?.round ?? props.combat?.round ?? 1} · Plan your move` : phase === "reactions" ? "Reactions" : phase === "resolving" ? "Resolving…" : phase === "done" ? "Round resolved" : "Simultaneous combat"}
        </h3>
        {phase === "planning" && state && (
          <span className={`sp-timer${state.timerSec <= 5 ? " low" : ""}`} data-testid="sim-timer" aria-label={`${state.timerSec} seconds left`}>
            {state.timerSec}s
          </span>
        )}
      </header>
      {phase === "planning" && state && (
        <>
          <div className="sp-timebar" aria-hidden>
            <i style={{ width: `${timerPct}%` }} />
          </div>
          <ul className="sp-ready" aria-label={`Ready ${readyCount} of ${Math.max(partyPcs.length, pcs.length)}`} data-testid="sim-ready-count">
            {(partyPcs.length ? partyPcs : pcs.map((p) => ({ id: p.combatantId, name: p.name, isPc: true }))).map((p) => {
              const it = pcs.find((i) => i.combatantId === p.id);
              return (
                <li key={p.id} className={it?.locked ? "on" : it ? "planning" : isDown(p) ? "down" : ""} title={it?.locked ? "Ready" : it ? "Planning" : "Thinking…"}>
                  {it?.locked ? "✓" : isDown(p) ? "✝" : it ? "…" : "·"} {p.name.split(" ")[0]}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {props.isDm && (phase === "idle" || phase === "done") && (
        <div className="sp-row sim-mode-row">
          <span className="muted">New fights</span>
          <button type="button" className={`tf-btn ghost${mode === "classic" ? " on" : ""}`} disabled={busy} onClick={() => void setCampaignMode("classic")}>
            Classic turns
          </button>
          <button type="button" className={`tf-btn ghost${mode === "simultaneous" ? " on" : ""}`} disabled={busy} onClick={() => void setCampaignMode("simultaneous")}>
            Simultaneous plan
          </button>
        </div>
      )}
      {props.isDm && (phase === "idle" || phase === "done") && (
        <button type="button" className="tf-btn" disabled={busy} onClick={() => void dm("begin")} data-testid="sim-begin">
          Open planning window
        </button>
      )}

      {phase === "planning" && state && canPlan && (
        <div className="sp-plan" data-testid="sim-planner">
          <div className="sp-intents" role="group" aria-label="What do you do?">
            {available.map((i) => (
              <button key={i.kind} type="button" className={`sp-intent${kind === i.kind ? " on" : ""}`} onClick={() => pickKind(i.kind)} disabled={busy || Boolean(myIntent?.locked)} title={i.hint} data-intent={i.kind} aria-pressed={kind === i.kind}>
                <span className="sp-ic" aria-hidden>
                  <Icon name={i.icon} title={i.label} />
                </span>
                {i.label}
              </button>
            ))}
          </div>
          {spec && <p className="sp-hint">{spec.hint}</p>}
          {kind === "cast" && (
            <div className="sp-chips" role="group" aria-label="Spell">
              {spellList.map((s) => (
                <button key={s.slug} type="button" className={`sp-chip${spellSlug === s.slug ? " on" : ""}`} disabled={busy || Boolean(myIntent?.locked)} onClick={() => (setSpellSlug(s.slug), void send({ spellSlug: s.slug }))}>
                  {s.name}
                  <small>{s.level ? `L${s.level}` : "cantrip"}</small>
                </button>
              ))}
            </div>
          )}
          {kind === "item" && potions.length > 1 && (
            <div className="sp-chips" role="group" aria-label="Item">
              {potions.map((p) => (
                <button key={p.slug} type="button" className={`sp-chip${itemName === (p.name ?? p.slug) ? " on" : ""}`} disabled={busy || Boolean(myIntent?.locked)} onClick={() => (setItemName(p.name ?? p.slug), void send({ itemName: p.name ?? p.slug }))}>
                  {p.name ?? p.slug} ×{p.qty ?? 1}
                </button>
              ))}
            </div>
          )}
          {(kind === "attack" || kind === "ready") && weapons.length > 1 && (
            <div className="sp-chips" role="group" aria-label="Weapon">
              {weapons.map((w) => (
                <button key={w.slug} type="button" className={`sp-chip${weapon === (w.name ?? w.slug) ? " on" : ""}`} disabled={busy || Boolean(myIntent?.locked)} onClick={() => (setWeapon(w.name ?? w.slug), void send({ weapon: w.name ?? w.slug }))}>
                  {w.name ?? w.slug}
                </button>
              ))}
            </div>
          )}
          {spec && spec.needs !== "none" && (
            <div className="sp-chips sp-targets" role="group" aria-label="Target" data-testid="sim-targets">
              {targets.map((t) => (
                <button key={t.id} type="button" className={`sp-chip tgt${t.isPc ? " ally" : " foe"}${targetId === t.id ? " on" : ""}`} disabled={busy || Boolean(myIntent?.locked)} onClick={() => (setTargetId(t.id), void send({ targetId: t.id }))} data-target={t.name}>
                  {t.isPc ? <Icon name="shield" title="Ally" /> : <Icon name="combat" title="Foe" />} {t.id === props.myCombatantId ? "Me" : t.name}
                  {t.hpState === "bloodied" || (typeof t.hp === "number" && t.maxHp && t.hp <= t.maxHp / 2) ? <small>bloodied</small> : null}
                </button>
              ))}
              {!targets.length && <span className="muted">{spec.needs === "foe" ? "No foes standing" : "No one to target"}</span>}
            </div>
          )}
          {myIntent && (
            <p className="sp-mine" style={{ borderColor: myIntent.color }} data-testid="sim-my-intent">
              <b>Your plan:</b> {myIntent.label}
            </p>
          )}
          <button
            type="button"
            className={`sp-ready-btn${myIntent?.locked ? " locked" : ""}`}
            disabled={busy || !kind || (spec?.needs === "foe" && !targetId && kind !== "ready")}
            onClick={() => void ready(!myIntent?.locked)}
            data-testid="sim-ready"
          >
            {myIntent?.locked ? "✓ Locked in — tap to change" : kind ? "I'm ready" : "Pick an action"}
          </button>
        </div>
      )}
      {phase === "planning" && iAmDown && <p className="sp-down">You're down — an ally can heal you (potion or spell). Death saves come in classic turns.</p>}

      {phase === "planning" && state && (
        <ul className="sp-plans" aria-label="The table's plans">
          {state.intents
            .filter((i) => i.combatantId !== props.myCombatantId || !canPlan)
            .map((it) => (
              <IntentRow key={it.id} it={it} />
            ))}
          {!state.intents.length && <li className="muted">Waiting for plans…</li>}
        </ul>
      )}
      {phase === "planning" && props.isDm && (
        <div className="sp-row">
          <button type="button" className="tf-btn ghost" disabled={busy} onClick={() => void dm("extend", { seconds: 15 })}>
            +15s
          </button>
          <button type="button" className="tf-btn ghost" disabled={busy} onClick={() => void dm("fill-monsters")}>
            Monsters plan
          </button>
          <button type="button" className="tf-btn" disabled={busy} onClick={() => void dm("force", { phase: "reactions" })} data-testid="sim-force">
            Resolve now
          </button>
        </div>
      )}

      {state && phase === "reactions" && (
        <div className="sim-reactions" data-testid="sim-reactions">
          {(state.reactions ?? [])
            .filter((r) => r.status === "pending" && (r.reactorId === props.myCombatantId || props.isDm))
            .map((r) => (
              <ReactionPause
                key={r.id}
                kind={r.kind}
                summary={r.summary}
                reactorName={r.reactorName}
                mine={r.reactorId === props.myCombatantId}
                timeoutSec={props.reactionTimeoutSec}
                onUse={() => void react(r.id, "taken")}
                onSkip={() => void react(r.id, "skipped")}
              />
            ))}
          <ul className="sp-plans">
            {(state.reactions ?? []).map((r) => (
              <li key={r.id}>
                <strong>{r.reactorName}</strong>: {r.summary} <span className="muted">[{r.status}]</span>
              </li>
            ))}
            {!(state.reactions ?? []).length && <li className="muted">No reactions — resolving…</li>}
          </ul>
          {props.isDm && (
            <button type="button" className="tf-btn" disabled={busy} onClick={() => void dm("resolve", {})}>
              Continue to resolve
            </button>
          )}
        </div>
      )}

      {state && (phase === "resolving" || phase === "done") && state.beats.length > 0 && (
        <ol className="sp-beats" data-testid="sim-beats" aria-live="polite">
          {state.beats.map((b, i) => (
            <BeatRow key={b.intentId} b={b} now={phase === "resolving" && i === state.playback.beatIndex} played={phase === "done" || i < state.playback.beatIndex} />
          ))}
        </ol>
      )}
      {state && phase === "resolving" && props.isDm && (
        <div className="sp-row sim-resolve" data-testid="sim-resolve">
          <button type="button" className="tf-btn ghost" disabled={busy} onClick={() => void dm("playback", { advance: true })}>
            Next beat (manual)
          </button>
        </div>
      )}
      {msg && <p className="muted sp-msg">{msg}</p>}
    </section>
  );
}

function IntentRow({ it }: { it: CombatIntent }) {
  return (
    <li style={{ borderLeftColor: it.color }} className={it.locked ? "locked" : ""}>
      <strong>{it.name}</strong> — {it.label}
      <span className="muted">{it.locked ? " ✓" : ""}</span>
    </li>
  );
}

function BeatRow({ b, now, played }: { b: ResolveBeat; now: boolean; played: boolean }) {
  const icon = !played && !now ? "·" : b.crit ? "💥" : b.outcome === "miss" || b.outcome === "save" ? "✗" : b.outcome === "skip" ? "–" : b.heal ? "✚" : b.damage ? "✓" : "•";
  return (
    <li className={`${now ? "now" : ""}${played ? " played" : ""} o-${b.outcome ?? "pending"}${b.crit ? " crit" : ""}`}>
      <span className="sp-bi" aria-hidden>
        {icon}
      </span>
      <span className="sp-bt">
        {played || now ? b.dmSummary ?? b.summary : <>
          <b>{b.name}</b> — {b.label}
        </>}
      </span>
      {(played || now) && b.damage ? <span className="sp-num dmg">−{b.damage}</span> : null}
      {(played || now) && b.heal ? <span className="sp-num heal">+{b.heal}</span> : null}
    </li>
  );
}
