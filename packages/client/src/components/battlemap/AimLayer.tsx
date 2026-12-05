import { useEffect, useMemo, useRef, useState } from "react";
import { aimPreview, formatAimHarm, helpAimProfile, reachableCells, resolvePortraitUrl, shoveAimProfile, type AimPreview, type AimProfile, type BattleMap, type MapToken, type TurnResources } from "@tableforge/shared";
import { api } from "../../api";
import { HotbarIcon } from "../ui/HotbarIcon";
import { digitHotkeyIndex, isEditableHotkeyTarget } from "../ui/hotkeys";
import { aimBus, type RemoteAim } from "./aimBus";

type View = { s: number; ox: number; oy: number };
export type ActionList = { characterId: string; name: string; tokenId: string | null; weapons: (AimProfile & { attackBonus?: number; damage?: string })[]; spells: (AimProfile & { castable: boolean })[]; features?: AimProfile[]; utilities?: AimProfile[]; edition?: "2014" | "2024"; resources: TurnResources | null; mode: "plan" | "classic" };
export type AimState = { profile: AimProfile; point: { x: number; y: number } | null; moving?: false } | { moving: true; jump?: boolean };

/** SVG overlay: reach cells, range rings, the template, highlighted creatures, summary chip. */
export function AimOverlay(props: { map: BattleMap; actor: MapToken; aim: AimState; view: View; leftFt: number; remote?: boolean; jumpFt?: number }) {
  const { map: m, actor, aim, view: v } = props;
  const px = (x: number) => v.ox + x * v.s;
  const py = (y: number) => v.oy + y * v.s;
  const cx = actor.x + (actor.size || 1) / 2, cy = actor.y + (actor.size || 1) / 2;
  const reach = useMemo(() => (aim.moving ? reachableCells(m, actor, props.leftFt) : null), [m, actor, aim.moving, props.leftFt]);
  const pv: AimPreview | null = useMemo(() => (!aim.moving && aim.point ? aimPreview(m, actor, aim.profile, aim.point) : null), [m, actor, aim]);
  const ring = (ft: number, cls: string) => {
    const r = (ft / 5 + (actor.size || 1) / 2) * v.s;
    return (
      <g className="bm-aim-ring-group">
        <circle className={cls} cx={px(cx)} cy={py(cy)} r={r} />
        <text className="bm-aim-ft" x={px(cx)} y={py(cy) - r - 6} textAnchor="middle">{ft} ft</text>
      </g>
    );
  };
  return (
    <svg className={`bm-aim${props.remote ? " remote" : ""}`} data-testid="aim-overlay" style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "visible" }}>
      {reach &&
        [...reach.entries()].map(([k, ft]) => {
          const [x, y] = k.split(",").map(Number);
          return <rect key={k} className={`bm-aim-reach${ft > props.leftFt - (actor.dashFt ?? 0) && actor.dashFt ? " dash" : ""}`} x={px(x!)} y={py(y!)} width={v.s} height={v.s} />;
        })}
      {aim.moving && aim.jump && props.jumpFt ? ring(Math.min(props.leftFt, props.jumpFt), "bm-aim-ring jump") : null}
      {!aim.moving && aim.profile.rangeFt > 0 && !aim.profile.selfOrigin && ring(aim.profile.rangeFt, "bm-aim-ring")}
      {!aim.moving && aim.profile.longFt && aim.profile.longFt > aim.profile.rangeFt && ring(aim.profile.longFt, "bm-aim-ring long")}
      {pv?.cells.map((c) => <rect key={`${c.x},${c.y}`} className="bm-aim-cell" x={px(c.x)} y={py(c.y)} width={v.s} height={v.s} />)}
      {pv?.affected.map((a) => {
        const t = m.tokens.find((x) => x.id === a.id);
        if (!t) return null;
        return <rect key={a.id} className={`bm-aim-hit${a.ally ? " ally" : ""}`} data-testid="aim-hit" x={px(t.x) + 2} y={py(t.y) + 2} width={(t.size || 1) * v.s - 4} height={(t.size || 1) * v.s - 4} rx={v.s / 2} />;
      })}
      {pv && !pv.template && pv.point && <line className={`bm-aim-line ${pv.band}`} x1={px(cx)} y1={py(cy)} x2={px(pv.point.x)} y2={py(pv.point.y)} />}
      {pv && (
        <g transform={`translate(${px(pv.point.x)},${py(pv.point.y) - v.s * 0.9})`}>
          <foreignObject x={-180} y={-42} width={360} height={48} style={{ overflow: "visible" }}>
            <div className={`bm-aim-chip${pv.ok ? "" : " bad"}${pv.clamped ? " clamped" : ""}`} data-testid="aim-summary">
              {pv.ok ? pv.summary : pv.reason}
            </div>
          </foreignObject>
        </g>
      )}
    </svg>
  );
}

/** Other screens' live aims (TV + DM). Each screen recomputes the preview on its own (fog-filtered) map. */
export function RemoteAims(props: { map: BattleMap; view: View; skipTokenId?: string | null }) {
  const [aims, setAims] = useState<Record<string, RemoteAim>>({});
  useEffect(
    () =>
      aimBus.on((tokenId, aim) => {
        if (!tokenId) return;
        setAims((a) => {
          const n = { ...a };
          if (aim?.point) n[tokenId] = aim;
          else delete n[tokenId];
          return n;
        });
      }),
    [],
  );
  return (
    <>
      {Object.values(aims).map((a) => {
        const actor = props.map.tokens.find((t) => t.id === a.tokenId);
        if (!actor || actor.id === props.skipTokenId) return null;
        return <AimOverlay key={a.tokenId} remote map={props.map} actor={actor} view={props.view} leftFt={0} aim={{ profile: a.profile, point: a.point }} />;
      })}
    </>
  );
}

const Pips = (p: { label: string; left: number; max: number; cls: string; title?: string }) => (
  <span className={`bm-res ${p.cls}${p.left ? "" : " spent"}`} title={p.title ?? p.label} data-testid={`res-${p.cls}`}>
    <i>{p.label}</i>
    {Array.from({ length: Math.max(1, p.max) }, (_, i) => (
      <b key={i} className={i < p.left ? "on" : ""} />
    ))}
  </span>
);

/**
 * tactical-RPG-style action dock: the turn's resources (movement, action, bonus, reaction, slots, AC) and the
 * weapons / spells you can aim. Confirming sends the choice to the engine, which still rolls everything.
 */
export function ActionDock(props: {
  map: BattleMap;
  token: MapToken;
  actions: ActionList | null;
  aim: AimState | null;
  setAim: (a: AimState | null) => void;
  planning: boolean;
  onConfirm: (extra?: { choice?: "push" | "prone" | "str" | "dex"; targets?: string[]; slotLevel?: number }) => void;
  onDash: () => void;
  busy: boolean;
  compact?: boolean;
}) {
  const r = props.actions?.resources;
  const [tab, setTab] = useState<"weapons" | "spells" | "features">("weapons");
  const [shoveChoice, setShoveChoice] = useState<"push" | "prone">("push");
  const [wrathSave, setWrathSave] = useState<"str" | "dex">("str");
  const [picked, setPicked] = useState<string[]>([]);
  const [slotBump, setSlotBump] = useState(0);
  const dockRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditableHotkeyTarget(e.target)) return;
      if (document.querySelector("[data-chat-choices]")) return;
      const idx = digitHotkeyIndex(e);
      if (idx == null) return;
      const slots = dockRef.current?.querySelectorAll<HTMLButtonElement>("[data-hotbar-slot]");
      const btn = slots?.[idx];
      if (!btn || btn.disabled) return;
      e.preventDefault();
      btn.click();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const leftFt = r?.leftFt ?? Math.max(0, (props.token.speedFt ?? 30) + (props.token.dashFt ?? 0) - (props.token.movedFt ?? 0));
  const pv = props.aim && !props.aim.moving && props.aim.point ? aimPreview(props.map, props.token, props.aim.profile, props.aim.point) : null;
  const spells = props.actions?.spells ?? [];
  const pick = (p: AimProfile) => {
    setPicked([]);
    setSlotBump(0);
    props.setAim(props.aim && !props.aim.moving && props.aim.profile.label === p.label ? null : { profile: p, point: null });
  };
  const aimed = props.aim && !props.aim.moving ? props.aim.profile : null;
  const chooseN = Boolean(aimed && aimed.pickLimit != null && !aimed.selfOnly && aimed.kind !== "area");
  const cap = aimed ? (aimed.volley ?? (aimed.pickLimit ?? 0) + (aimed.pickExtra ?? 0) * slotBump) : 0;
  const creatures = props.map.tokens.filter((t) => t.kind !== "object" && (t.hp == null || t.hp > 0));
  const togglePick = (id: string) => {
    setPicked((cur) => {
      if (aimed?.volley) {
        if (cur.length >= cap) return cur.filter((x) => x !== id);
        return [...cur, id];
      }
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      if (cur.length >= cap) return cur;
      return [...cur, id];
    });
  };
  return (
    <div ref={dockRef} className={`bm-dock tf-hotbar${props.compact ? " compact" : ""}`} data-testid="action-dock" onPointerDown={(e) => e.stopPropagation()}>
      {!props.compact && (
        <div className="bm-dock-port" data-testid="dock-portrait">
          <img
            src={resolvePortraitUrl({ portraitUrl: (props.token as any).artUrl ?? (props.token as any).portraitUrl, speciesSlug: (props.token as any).speciesSlug, raceSlug: (props.token as any).raceSlug, classSlug: (props.token as any).classSlug })}
            alt=""
          />
          <span className="bm-dock-port-ac">{r?.ac != null ? r.ac : ""}</span>
        </div>
      )}
      <div className="bm-res-bar" data-testid="resource-bar">
        <span className="bm-res move" data-testid="res-move" title="Movement left this turn">
          <i>Move</i>
          <em>{leftFt} ft</em>
          <span className="bm-res-track"><span style={{ width: `${Math.min(100, (leftFt / Math.max(1, (r?.speedFt ?? 30) + (r?.dashFt ?? 0))) * 100)}%` }} /></span>
        </span>
        {r && <Pips label="Action" cls="action" left={r.action.left} max={r.action.max} />}
        {r && <Pips label="Bonus" cls="bonus" left={r.bonus.left} max={r.bonus.max} />}
        {r && <Pips label="Reaction" cls="reaction" left={r.reaction.left} max={r.reaction.max} />}
        {r?.slots.map((s) => <Pips key={s.level} label={`L${s.level}`} cls={`slot slot-${s.level}`} left={s.left} max={s.max} title={`Level ${s.level} spell slots`} />)}
        {r?.ac != null && (
          <span className="bm-res ac" data-testid="res-ac" title="Armor Class">
            <i>AC</i>
            <em>{r.ac}</em>
          </span>
        )}
      </div>
      <div className="bm-dock-slots">
      <div className="bm-dock-row">
        <button type="button" className={`tf-hotbar-slot secondary${props.aim?.moving && !props.aim.jump ? " on" : ""}`} onClick={() => props.setAim(props.aim?.moving && !props.aim.jump ? null : { moving: true })} data-testid="dock-move" data-hotbar-slot data-hotbar-key="1">
          <HotbarIcon id="move" label="Move" />
          <kbd className="tf-hotbar-key">1</kbd>
          <span className="tf-hotbar-label">Move</span>
        </button>
        <button type="button" className="tf-hotbar-slot secondary" disabled={props.busy || props.planning || !r?.action.left} onClick={props.onDash} data-testid="dock-dash" data-hotbar-slot data-hotbar-key="2" title="Dash: spend your action for another move's worth of feet">
          <HotbarIcon id="dash" label="Dash" />
          <kbd className="tf-hotbar-key">2</kbd>
          <span className="tf-hotbar-label">Dash</span>
        </button>
        <button type="button" className={`tf-hotbar-slot secondary${props.aim?.moving && props.aim.jump ? " on" : ""}`} onClick={() => props.setAim(props.aim?.moving && props.aim.jump ? null : { moving: true, jump: true })} data-testid="dock-jump" data-hotbar-slot data-hotbar-key="3">
          <HotbarIcon id="jump" label="Jump" />
          <kbd className="tf-hotbar-key">3</kbd>
          <span className="tf-hotbar-label">Jump</span>
        </button>
        <button type="button" className={`tf-hotbar-slot secondary${!props.aim?.moving && props.aim?.profile.special === "shove" ? " on" : ""}`} disabled={props.busy || (!props.planning && !r?.action.left)} onClick={() => pick((props.actions?.utilities ?? []).find((u) => u.special === "shove") ?? shoveAimProfile({ edition: props.actions?.edition }))} data-testid="dock-shove" data-hotbar-slot data-hotbar-key="4" title={(props.actions?.utilities ?? []).find((u) => u.special === "shove")?.note ?? "Shove: push 5 ft or knock prone"}>
          <HotbarIcon id="shove" label="Shove" />
          <kbd className="tf-hotbar-key">4</kbd>
          <span className="tf-hotbar-label">Shove</span>
        </button>
        <button type="button" className={`tf-hotbar-slot secondary${!props.aim?.moving && props.aim?.profile.special === "help" ? " on" : ""}`} disabled={props.busy || (!props.planning && !r?.action.left)} onClick={() => pick((props.actions?.utilities ?? []).find((u) => u.special === "help") ?? helpAimProfile())} data-testid="dock-help" data-hotbar-slot data-hotbar-key="5" title={(props.actions?.utilities ?? []).find((u) => u.special === "help")?.note ?? "Help"}>
          <HotbarIcon id="help" label="Help" />
          <kbd className="tf-hotbar-key">5</kbd>
          <span className="tf-hotbar-label">Help</span>
        </button>
        <span className="bm-dock-tabs">
          <button type="button" className={tab === "weapons" ? "on" : "secondary"} onClick={() => setTab("weapons")}>
            Attacks
          </button>
          {spells.length > 0 && (
            <button type="button" className={tab === "spells" ? "on" : "secondary"} onClick={() => setTab("spells")}>
              Spells
            </button>
          )}
          {(props.actions?.features?.length ?? 0) > 0 && (
            <button type="button" className={tab === "features" ? "on" : "secondary"} onClick={() => setTab("features")}>
              Features
            </button>
          )}
        </span>
      </div>
      <div className="bm-dock-acts">
        {(tab === "weapons" ? props.actions?.weapons ?? [] : tab === "features" ? props.actions?.features ?? [] : spells).map((p, i) => {
          const off = "castable" in p && !(p as any).castable;
          const on = props.aim && !props.aim.moving && props.aim.profile.label === p.label;
          const used = p.cost === "bonus" ? !r?.bonus.left : p.cost === "reaction" ? !r?.reaction.left : !r?.action.left;
          const keyN = i + 6;
          const keyLabel = keyN === 10 ? "0" : keyN <= 9 ? String(keyN) : "";
          return (
            <button key={p.label} type="button" className={`tf-hotbar-slot${on ? " on" : " secondary"}`} disabled={off || (!props.planning && used)} onClick={() => pick(p)} data-testid="dock-act" data-hotbar-slot={keyLabel ? true : undefined} data-hotbar-key={keyLabel || undefined} title={`${p.label}${p.rangeFt ? ` · ${p.rangeFt}${p.longFt && p.longFt > p.rangeFt ? `/${p.longFt}` : ""} ft` : ""}${formatAimHarm(p) ? ` · ${formatAimHarm(p)}` : ""}`}>
              <HotbarIcon id={p.label} label={p.label} />
              {keyLabel && <kbd className="tf-hotbar-key">{keyLabel}</kbd>}
              <span className="tf-hotbar-label">{p.label}</span>
              <small>{p.shape ? `${p.sizeFt} ft ${p.shape}` : p.kind === "melee" ? `reach ${p.rangeFt}` : p.rangeFt ? `${p.rangeFt}${p.longFt && p.longFt > p.rangeFt ? `/${p.longFt}` : ""} ft` : "self"}{formatAimHarm(p) ? ` · ${formatAimHarm(p)}` : ""}{p.cost === "bonus" ? " · bonus" : ""}</small>
            </button>
          );
        })}
      </div>
      </div>
      {props.aim?.moving && props.aim.jump && r?.jump && (
        <div className="bm-dock-note" data-testid="jump-note">
          Long jump {r.jump.runLongFt} ft running ({r.jump.standLongFt} standing) · high jump {r.jump.runHighFt} ft ({r.jump.standHighFt} standing) — each foot costs a foot of movement ({leftFt} ft left)
        </div>
      )}
      {props.aim?.moving && !props.aim.jump && <div className="bm-dock-note">Drag your token: blue squares are in reach{props.token.dashFt ? " (gold = Dash)" : ""}; the path shows its cost.</div>}
      {!props.aim?.moving && props.aim?.profile.special === "shove" && (
        <div className="bm-dock-note" data-testid="shove-note">
          {props.aim.profile.note}. On a success:{" "}
          <button type="button" className={shoveChoice === "push" ? "on" : "secondary"} onClick={() => setShoveChoice("push")} data-testid="shove-push">Push 5 ft</button>
          {" "}
          <button type="button" className={shoveChoice === "prone" ? "on" : "secondary"} onClick={() => setShoveChoice("prone")} data-testid="shove-prone">Knock prone</button>
        </div>
      )}
      {!props.aim?.moving && props.aim?.profile.slug === "natures-wrath" && (
        <div className="bm-dock-note" data-testid="wrath-note">
          The creature picks the save:{" "}
          <button type="button" className={wrathSave === "str" ? "on" : "secondary"} onClick={() => setWrathSave("str")} data-testid="wrath-str">Strength</button>
          {" "}
          <button type="button" className={wrathSave === "dex" ? "on" : "secondary"} onClick={() => setWrathSave("dex")} data-testid="wrath-dex">Dexterity</button>
        </div>
      )}
      {!props.aim?.moving && props.aim?.profile.special === "help" && (
        <div className="bm-dock-note" data-testid="help-note">{props.aim.profile.note}. Tap a creature within 5 feet.</div>
      )}
      {chooseN && aimed && (
        <div className="bm-pick" data-testid="target-picker">
          <div className="bm-pick-count">{picked.length}/{cap}{aimed.volley ? ` ${aimed.label} shots` : " creatures"}{aimed.pickExtra ? ` · slot +${slotBump}` : ""}</div>
          {aimed.pickExtra ? <button type="button" className="bm-pick-slot" onClick={() => { setSlotBump((n) => n + 1); }} data-testid="pick-upcast">Upcast</button> : null}
          <div className="bm-pick-list">
            {creatures.map((t) => {
              const n = picked.filter((id) => id === t.id).length;
              const mine = t.id === props.token.id;
              return (
                <button key={t.id} type="button" className={n ? "on" : ""} onClick={() => togglePick(t.id)} data-testid="pick-token">
                  {t.name}{mine ? " (you)" : ""}{t.side === "ally" || t.kind === "pc" ? "" : ""}{n > 1 ? ` ×${n}` : ""}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {props.aim && !props.aim.moving && (
        <div className="bm-dock-row confirm">
          <span className={`bm-dock-sum${pv && !pv.ok ? " bad" : ""}`} data-testid="dock-summary">{chooseN ? `Chosen ${picked.length}/${cap}${pv?.template ? ` · ${pv.summary}` : ""}` : pv ? (pv.ok ? pv.summary : pv.reason) : props.aim.profile.kind === "area" || props.aim.profile.kind === "self" ? "Drag on the map to place it" : "Tap a creature"}</span>
          <button type="button" disabled={(chooseN ? picked.length === 0 : !pv?.ok) || props.busy} onClick={() => props.onConfirm({ ...(props.aim && !props.aim.moving && props.aim.profile.special === "shove" ? { choice: shoveChoice } : {}), ...(props.aim && !props.aim.moving && props.aim.profile.slug === "natures-wrath" ? { choice: wrathSave } : {}), ...(chooseN ? { targets: picked, slotLevel: (aimed?.level ?? 0) + slotBump } : {}) })} data-testid="aim-confirm">
            {props.planning ? "Plan it" : "Confirm"}
          </button>
          <button type="button" className="secondary" onClick={() => props.setAim(null)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

/** Fetch the actor's actions + resources; refresh on every combat / map change. */
export function useActions(campaignId: string, enabled: boolean, poke: unknown) {
  const [a, setA] = useState<ActionList | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (!enabled) return setA(null);
    const n = ++seq.current;
    api<ActionList>(`/api/campaigns/${campaignId}/combat/actions`)
      .then((x) => n === seq.current && setA(x))
      .catch(() => n === seq.current && setA(null));
  }, [campaignId, enabled, poke]);
  return a;
}

/** Throttled aim broadcast so the TV mirrors what the player is lining up. */
export function useAimBroadcast(campaignId: string, tokenId: string | null, aim: AimState | null) {
  const t = useRef<any>(null);
  const last = useRef("");
  useEffect(() => {
    if (!tokenId) return;
    const body = aim && !aim.moving && aim.point ? { tokenId, profile: aim.profile, point: aim.point } : { tokenId, profile: null };
    const k = JSON.stringify(body);
    if (k === last.current) return;
    clearTimeout(t.current);
    t.current = setTimeout(() => {
      last.current = k;
      void api(`/api/campaigns/${campaignId}/combat/aim`, { method: "PUT", body: k }).catch(() => null);
    }, 120);
  }, [campaignId, tokenId, aim]);
}
