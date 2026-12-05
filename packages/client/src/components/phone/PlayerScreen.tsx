import { RollMomentCard } from "../combat/TacticalCards";
import { CharacterTools } from "../utility/CharacterTools";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePendingRulings } from "../referee/useRulings";
import { diceForRoll, resolvePortraitUrl, ABILITY_NAMES, SKILL_ABILITY, fmtMod, modOf, saveBonus, skillBonus, syncClassResources, type RollMode } from "@tableforge/shared";
import { api } from "../../api";
import { ChatPanel, type ChatItem } from "../ChatPanel";
import { InventoryPanel, type CoinDelta } from "../InventoryPanel";
import { SpellbookPanel } from "../spellbook/SpellbookPanel";
import { hasSpellbook } from "../PlayerTabs";
import { GameSheet } from "../offline/GameSheet";
import { Icon } from "../ui/Icon";
import { inAppWebView } from "../../native-shell";
import { diceBus } from "../../dice3d/bus";
import { NewPlayerToggle, RuleTerm } from "../rules/RuleHelp";
import { StuckBar } from "./StuckBar";
import { SceneBackdrop, type SceneView } from "../cinematic/SceneBackdrop";
import { DiceTray } from "./DiceTray";
import type { View } from "../table/ViewSwitcher";
import { QuickActions } from "../play/QuickActions";
import { PhoneVitals } from "./PhoneVitals";
import "./phone.css";
import "../tutorial/tutorial.css";

export type RollRequest = { kind: "check" | "save" | "skill" | "initiative" | "dice" | "weapon_attack" | "weapon_damage" | "spell_attack" | "spell_damage"; ability?: string; skill?: string; expr?: string; mode?: RollMode; label?: string; weapon?: string; spell?: string; crit?: boolean; audience?: "dm" | "self" };
export type RollResult = { text: string; secret?: boolean; roll?: { total: number; dice: number[]; kept?: number; modifier?: number; mode?: RollMode; nat20?: boolean; nat1?: boolean; expr: string; dc?: number | null; showDc?: boolean; parts?: { label: string; value: number }[]; sources?: { label: string; kind: "adv" | "dis" }[] } };

export type Tab = "story" | "map" | "sheet" | "journal" | "adventure" | "spells" | "bag" | "dice" | "rules";
const ABIL = ["str", "dex", "con", "int", "wis", "cha"] as const;
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/**
 * Phone "Player screen": the character sheet in your hand. HP with quick damage/heal, AC,
 * conditions, tap-to-roll abilities/saves/skills, inventory, spellbook, dice and a compact
 * story/chat with I'm stuck suggestions. Everything updates live over the table stream.
 */
type DmInfo = { name: string; party: { id: string; name: string; sheet: any; ownerUserId?: string | null }[]; onPickCharacter?: (id: string) => void };

export function PlayerScreen(props: {
  campaign: any;
  character: any | null;
  sessionId: string | null;
  items: ChatItem[];
  busy: boolean;
  onSend: (t: string) => Promise<void>;
  onRetry?: (text: string) => void;
  onRoll: (r: RollRequest) => Promise<RollResult | null>;
  onHp: (amount: number, kind: "damage" | "heal") => Promise<void>;
  catalogItems: any[];
  onGive: (slug: string, qty: number) => void;
  onTake: (slug: string, qty: number) => void;
  onGold: (delta: CoinDelta) => void;
  onTableEvent: (text: string) => void;
  onSheetChanged: () => void;
  recentRolls: { text: string; mine?: boolean }[];
  streamStatus: string;
  view: View;
  onView: (v: View) => void;
  isDm: boolean;
  modeLine?: string;
  scene?: SceneView;
  scenePending?: boolean;
  builder?: ReactNode;
  /** Level-up banner + wizard (shown on every tab). */
  growth?: ReactNode;
  openingLine?: string;
  chips?: string[];
  initialTab?: Tab;
  /** Per-device sound settings (shown in the ⋯ menu). */
  sound?: ReactNode;
  /** One-tap enable for table music, outside the menu. */
  soundButton?: ReactNode;
  /** Push-to-talk control; receives a callback that appends the transcript to the draft. */
  talk?: (onText: (t: string) => void) => ReactNode;
  /** Battle map (adds a Map tab when a map is active). */
  map?: ReactNode;
  /** Bump to jump to the Map tab (e.g. a spell card asked to place an area template). */
  mapFocus?: number;
  /** Journal/codex tab content (quests, people, places, bestiary, items, clues). */
  journal?: ReactNode;
  /**
   * DM on a phone: the header shows the DM and the campaign (not whichever PC the sheet tabs are
   * showing), with the party at a glance; `onPickCharacter` switches the sheet tabs between PCs.
   */
  dm?: DmInfo | null;
  /** DM only: starter-adventure controls (current scene, read-aloud, jump to a scene). */
  adventure?: ReactNode;
  /** Shown at the top of the Story tab (e.g. the "Previously on…" recap card). */
  storyTop?: ReactNode;
  /** Simultaneous combat planner (Phase 3.3): over the Story and Map tabs while a planning round runs. */
  combatHud?: ReactNode;
  /** The referee's ruling card(s): above the composer on Story, floating over the other tabs. */
  rulings?: ReactNode;
  /** Tutorial guide card (shown on every tab except Dice). */
  tutorial?: ReactNode;
  /** The player switched tabs (tutorial UI signals). */
  onTab?: (tab: Tab) => void;
  /** Ask the screen to switch tab (bump n to repeat). */
  tabRequest?: { tab: string; n: number } | null;
  /** Weapon damage buttons roll a critical (the tutorial knows the last attack was a crit). */
  critNext?: boolean;
  /** Quiet X card button in the header (every phone). */
  xcard?: ReactNode;
  /** Session zero + (DM) AI rulings: a "Table" section in More. */
  tableRules?: ReactNode;
  /** Under each AI message in the story (DM: Undo / Overrule). */
  assistantExtra?: (item: Extract<ChatItem, { role: "assistant" }>) => ReactNode;
  /** Desktop / tablet battle uses the Gilded Tome stage (full-bleed map). Phone stays a column. */
  stage?: boolean;
  partyRail?: ReactNode;
  combatLog?: ReactNode;
}) {
  const ch = props.character;
  const sheet = ch?.sheet ?? null;
  const caster = Boolean(ch?.id) && hasSpellbook(sheet);
  const [tab, setTab] = useState<Tab>(props.initialTab ?? "story");
  const sceneKey = props.scene?.url ?? props.scene?.title ?? "";
  const [sceneOpen, setSceneOpen] = useState(() => {
    try { return sceneKey ? sessionStorage.getItem(`tf-scene-seen:${sceneKey}`) !== "1" : true; } catch { return true; }
  });
  useEffect(() => {
    if (!sceneKey) return;
    try {
      if (sessionStorage.getItem(`tf-scene-seen:${sceneKey}`) === "1") setSceneOpen(false);
    } catch { /* ignore */ }
  }, [sceneKey]);

  const [showReconnect, setShowReconnect] = useState(false);
  useEffect(() => {
    if (props.streamStatus === "live") {
      setShowReconnect(false);
      return;
    }
    const t = window.setTimeout(() => setShowReconnect(true), 3000);
    return () => window.clearTimeout(t);
  }, [props.streamStatus]);
  const waiting = usePendingRulings();
  const [moreOpen, setMoreOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [menu, setMenu] = useState(false);
  const [toast, setToast] = useState<RollResult | null>(null);

  useEffect(() => {
    if (props.mapFocus && props.map) setTab("map");
  }, [props.mapFocus]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = props.tabRequest?.tab as Tab | undefined;
    if (!t) return;
    if (t === "map" && !props.map) return;
    setTab(t);
  }, [props.tabRequest?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const onTabRef = useRef(props.onTab);
  onTabRef.current = props.onTab;
  useEffect(() => {
    onTabRef.current?.(tab);
  }, [tab]);
  useEffect(() => {
    if (tab === "map" && !props.map) setTab("story");
    if (tab === "adventure" && !props.adventure) setTab("story");
  }, [tab, props.map, props.adventure]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  async function roll(r: RollRequest) {
    const out = await props.onRoll(r);
    // The 3D dice layer shows its own result card for rolls it can animate.
    if (out?.roll && !(diceBus.active && diceForRoll(out.roll).length)) setToast(out);
  }

  const tabs: { id: Tab; label: string; icon: ReactNode }[] = [
    { id: "story", label: "Story", icon: <Icon name="journal" className="ps-nav-icon" /> },
    ...(props.map ? [{ id: "map" as Tab, label: "Battle", icon: <Icon name="combat" className="ps-nav-icon" /> }] : []),
    { id: "sheet", label: "Sheet", icon: <Icon name="sheet" className="ps-nav-icon" /> },
    ...(props.journal ? [{ id: "journal" as Tab, label: "Journal", icon: <Icon name="book" className="ps-nav-icon" /> }] : []),
    ...(props.adventure ? [{ id: "adventure" as Tab, label: "Adventure", icon: <Icon name="camp" className="ps-nav-icon" /> }] : []),
    ...(caster ? [{ id: "spells" as Tab, label: "Spells", icon: <Icon name="spell" className="ps-nav-icon" /> }] : []),
    { id: "bag", label: "Bag", icon: <Icon name="potion" className="ps-nav-icon" /> },
    { id: "dice", label: "Dice", icon: <Icon name="d20" className="ps-nav-icon" /> },
    ...(props.tableRules ? [{ id: "rules" as Tab, label: "Table", icon: <Icon name="ruler" className="ps-nav-icon" /> }] : []),
  ];
  // Phones fit five thumb targets. Prefer Battle, Story, Sheet, Dice, Journal; the rest go under More.
  const preferred: Tab[] = ["map", "story", "sheet", "dice", "journal"];
  const primaryIds: Tab[] = (tabs.length <= 5 ? tabs.map((t) => t.id) : preferred.filter((id) => tabs.some((t) => t.id === id))).slice(0, 5);
  if (tabs.length > 5 && primaryIds.length < 5) {
    for (const t of tabs) if (!primaryIds.includes(t.id) && primaryIds.length < 5) primaryIds.push(t.id);
  }
  const primary = tabs.filter((t) => primaryIds.includes(t.id));
  const overflow = tabs.filter((t) => !primaryIds.includes(t.id));
  const overflowOn = overflow.find((t) => t.id === tab);

  const stageBattle = Boolean(props.stage && props.map);

  return (
    <div className={`ps-root${stageBattle ? " ps-stage" : ""}${tab !== "story" && tab !== "map" ? " ps-pane-open" : ""}`} data-tab={tab} data-testid="player-shell">
      {stageBattle && props.partyRail && <div className="ps-stage-rail" data-testid="ps-stage-rail">{props.partyRail}</div>}
      {stageBattle && (
        <aside className="ps-stage-log" data-testid="ps-stage-log">
          {!ch && props.builder}
          {props.combatHud && <div className="ps-combat-hud on-stage">{props.combatHud}</div>}
          {props.scene && (
            <div className="ps-stage-scene">
              <SceneBackdrop scene={props.scene} pending={props.scenePending} variant="thumb" />
            </div>
          )}
          <ChatPanel
            compact
            items={props.items}
            onSend={props.onSend}
            busy={props.busy}
            draft={draft}
            onDraftChange={setDraft}
            openingLine={props.openingLine}
            suggestionChips={props.chips}
            dock={props.rulings}
            assistantExtra={props.assistantExtra}
            onRetry={props.onRetry}
            composerLocked={ch ? undefined : "Make your hero first, or pick a ready-made one above. Then tell the DM what you do."}
            toolbar={
              props.sessionId && ch ? (
                <div className="chat-tools">
                  <StuckBar sessionId={props.sessionId} characterId={ch?.id ?? null} onPick={(t) => setDraft(t)} />
                  {props.talk?.((t) => setDraft((d) => (d ? `${d} ${t}` : t)))}
                </div>
              ) : null
            }
          />
          {props.combatLog}
        </aside>
      )}
      <header className={`ps-head${props.dm ? " ps-head-dm" : ""}${props.xcard ? " has-x" : ""}`}>
        {props.dm ? (
          <DmHeader campaignName={props.campaign.name} dm={props.dm} modeLine={props.modeLine} />
        ) : sheet ? (
          <>
            <div className="ps-who">
              <img
                className="ps-portrait"
                src={resolvePortraitUrl({ portraitUrl: sheet.portraitUrl, speciesSlug: sheet.speciesSlug, raceSlug: sheet.raceSlug, classSlug: sheet.classSlug })}
                alt=""
                onError={(e) => ((e.target as HTMLImageElement).style.display = "none")}
              />
              <div className="ps-id">
                <div className="ps-name">{ch.name}</div>
                <div className="ps-sub">
                  {(sheet.classes?.length ?? 0) > 1 ? sheet.classes!.map((c: any) => `${cap(c.slug)} ${c.level}`).join(" / ") : `${cap(sheet.classSlug)} ${sheet.level}`} · {props.campaign.name}
                </div>
              </div>
            </div>
            <div className="ps-stats">
              <div className="ps-ac" aria-label={`Armor Class ${sheet.ac}`}>
                <b>{sheet.ac}</b>
                <RuleTerm kind="rule" termKey="Armor Class">
                  AC
                </RuleTerm>
              </div>
              <HpBlock sheet={sheet} onHp={props.onHp} />
            </div>
          </>
        ) : (
          <div className="ps-id">
            <div className="ps-name">{props.campaign.name}</div>
            <div className="ps-sub">{props.modeLine ? `${props.modeLine} · Create your character to begin` : "Create your character to begin"}</div>
          </div>
        )}
        {props.xcard && <div className="ps-xcard">{props.xcard}</div>}
        {props.soundButton}
        <button type="button" className="ps-menu-btn secondary" aria-label="Screen menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
          <span className={`live-dot ${props.streamStatus}`} aria-hidden />⋯
        </button>
        {menu && (
          <div className="ps-menu" role="menu">
            <div className="ps-menu-label">Screen</div>
            {(["player", "table", ...(props.isDm ? (["full"] as View[]) : [])] as View[]).map((v) => (
              <button key={v} type="button" role="menuitemradio" aria-checked={props.view === v} className={props.view === v ? "" : "secondary"} onClick={() => { setMenu(false); props.onView(v); }}>
                {v === "player" ? "Player screen" : v === "table" ? "Table screen" : "Full table (DM)"}
              </button>
            ))}
            <div className="ps-menu-label">Help</div>
            <NewPlayerToggle />
            {props.sound && (
              <>
                <div className="ps-menu-label">Sound</div>
                {props.sound}
              </>
            )}
            <div className="ps-menu-foot">{props.streamStatus === "live" ? "Live with the table" : "Reconnecting to the table…"}</div>
          </div>
        )}
        {!props.dm && sheet && (sheet.conditions ?? []).length > 0 && (
          <div className="ps-conds" aria-label="Conditions">
            {(sheet.conditions as string[]).map((c) => (
              <span key={c} className="ps-cond">
                <RuleTerm kind="condition" termKey={c}>
                  {cap(c)}
                </RuleTerm>
              </span>
            ))}
            {sheet.spellbook?.concentration && <span className="ps-cond conc">◆ {sheet.spellbook.concentration.name}</span>}
          </div>
        )}
      </header>

      {showReconnect && props.streamStatus !== "live" && (
        <div className="ps-reconnect" role="status" data-testid="reconnect-banner">Reconnecting to the table…</div>
      )}
      {stageBattle && (
        <div className="ps-stage-tabs" role="tablist" aria-label="Player sections">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" data-testid={`stage-tab-${t.id}`} aria-selected={tab === t.id} className={tab === t.id ? "on" : ""} onClick={() => (setTab(t.id), setMoreOpen(false))}>
              {t.label}
            </button>
          ))}
        </div>
      )}
      {stageBattle && props.map && <div className="ps-map">{props.map}</div>}
      <main className={`ps-body tab-${tab}${props.scene ? " has-scene" : ""}`}>
        {!ch && !stageBattle && props.builder}
        {ch && props.growth}
        {ch && tab !== "dice" && props.tutorial}
        {tab === "story" && props.storyTop}
        {props.combatHud && !stageBattle && (tab === "story" || tab === "map") && <div className={`ps-combat-hud on-${tab}`}>{props.combatHud}</div>}
        {tab === "story" && !stageBattle && props.scene && (
          <button
            type="button"
            className={`ps-scene ${sceneOpen ? "open" : "collapsed"}`}
            data-testid="ps-scene"
            aria-expanded={sceneOpen}
            onClick={() => {
              const next = !sceneOpen;
              setSceneOpen(next);
              if (sceneKey) {
                try { sessionStorage.setItem(`tf-scene-seen:${sceneKey}`, "1"); } catch { /* ignore */ }
              }
            }}
          >
            <SceneBackdrop scene={props.scene} pending={props.scenePending} variant="thumb" />
          </button>
        )}
        {tab === "story" && !stageBattle && (
          <ChatPanel
            compact
            items={props.items}
            onSend={props.onSend}
            busy={props.busy}
            draft={draft}
            onDraftChange={setDraft}
            openingLine={props.openingLine}
            suggestionChips={props.chips}
            dock={props.rulings}
            assistantExtra={props.assistantExtra}
            onRetry={props.onRetry}
            composerLocked={ch ? undefined : "Make your hero first, or pick a ready-made one above. Then tell the DM what you do."}
            toolbar={
              props.sessionId && ch ? (
                <div className="chat-tools">
                  <StuckBar sessionId={props.sessionId} characterId={ch?.id ?? null} onPick={(t) => setDraft(t)} />
                  {props.talk?.((t) => setDraft((d) => (d ? `${d} ${t}` : t)))}
                </div>
              ) : null
            }
          />
        )}
        {tab === "map" && !stageBattle && props.map && <div className="ps-map">{props.map}</div>}
        {/* A pending ruling floats only over the Map (it's docked above the composer on Story). Elsewhere it
            stays mounted but hidden, and the Story / Map buttons carry a badge, so it never covers the sheet,
            the dice or the DM's Table tools. */}
        {props.rulings && tab === "map" && <div className="ps-ruling-float">{props.rulings}</div>}
        {props.rulings && tab !== "map" && tab !== "story" && (
          <div hidden className="ps-ruling-parked">
            {props.rulings}
          </div>
        )}
        {props.dm && ch && (tab === "sheet" || tab === "spells" || tab === "bag") && props.dm.party.length > 0 && (
          <label className="ps-dm-pick">
            <span>Viewing</span>
            <select className="tf-select" value={ch.id} onChange={(e) => props.dm?.onPickCharacter?.(e.target.value)}>
              {props.dm.party.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {tab === "sheet" && sheet?.offlineSheet && <GameSheet characterId={ch.id} sheet={sheet} sessionId={props.sessionId} onRoll={props.onRoll} onSheetChanged={props.onSheetChanged} />}
        {tab === "sheet" && sheet && !sheet.offlineSheet && <SheetTab sheet={sheet} characterId={ch.id} sessionId={props.sessionId} catalogId={ch.catalogId ?? sheet.catalogId} onRoll={roll} onSheetChanged={props.onSheetChanged} critNext={props.critNext} />}
        {tab === "sheet" && sheet && ch && !sheet.offlineSheet && <CharacterTools compact isDm={props.isDm} character={ch} sessionId={props.sessionId} catalogItems={props.catalogItems} onSheet={() => props.onSheetChanged()} />}
        {tab === "spells" && caster && (
          <div className="ps-card" data-coach="spells-panel">
            <SpellbookPanel
              key={ch.id}
              characterId={ch.id}
              catalogId={sheet.catalogId ?? ch.catalogId}
              sessionId={props.sessionId}
              onTableEvent={props.onTableEvent}
              onSheetChanged={props.onSheetChanged}
            />
          </div>
        )}
        {tab === "bag" && ch && (
          <InventoryPanel character={ch} catalogItems={props.catalogItems} canEdit onGive={props.onGive} onTake={props.onTake} onGold={props.onGold} campaignId={props.campaign?.id} sessionId={props.sessionId} isDm={props.isDm} />
        )}
        {tab === "dice" && <DiceTray onRoll={roll} recent={props.recentRolls} />}
        {tab === "journal" && props.journal}
        {tab === "rules" && props.tableRules && <div className="ps-rules">{props.tableRules}</div>}
        {tab === "adventure" && props.adventure && <div className="ps-adventure">{props.adventure}</div>}
      </main>

      {toast?.roll && /d20/.test(toast.roll.expr) && (
        <div className="ps-roll-moment" onClick={() => setToast(null)}>
          <RollMomentCard
            label={toast.text.replace(/: \d+.*$/, "")}
            d20s={toast.roll.dice.slice(0, 2)}
            mode={toast.roll.mode === "advantage" || toast.roll.mode === "disadvantage" ? toast.roll.mode : "normal"}
            parts={toast.roll.parts ?? (toast.roll.modifier ? [{ label: "bonus", value: toast.roll.modifier }] : [])}
            dc={toast.roll.dc ?? null}
            showDc={toast.roll.showDc}
            sources={toast.roll.sources}
          />
        </div>
      )}
      {toast?.roll && !/d20/.test(toast.roll.expr) && (
        <div className={`ps-roll-toast${toast.roll.nat20 ? " crit" : toast.roll.nat1 ? " fumble" : ""}`} role="status" onClick={() => setToast(null)}>
          <b>{toast.roll.total}</b>
          <span>{toast.text.replace(/: \d+.*$/, "")}</span>
          <small>
            {toast.roll.dice.length > 1 && toast.roll.mode && toast.roll.mode !== "normal"
              ? `d20s ${toast.roll.dice.join(" · ")} → kept ${toast.roll.kept}`
              : `dice ${toast.roll.dice.join(" + ")}`}
            {toast.roll.modifier ? ` ${fmtMod(toast.roll.modifier)}` : ""}
            {toast.roll.nat20 ? " · natural 20!" : toast.roll.nat1 ? " · natural 1" : ""}
          </small>
        </div>
      )}

      <nav className="ps-nav" aria-label="Player screen sections">
        {primary.map((t) => {
          // Badge: a ruling is waiting and you're not where it shows (Story, or Map when there is one).
          const badge = waiting.count > 0 && tab !== "story" && tab !== "map" && (t.id === "story" || (t.id === "map" && !primary.some((x) => x.id === "story")));
          return (
            <button key={t.id} type="button" data-coach={`nav-${t.id}`} className={tab === t.id ? "on" : ""} aria-current={tab === t.id ? "page" : undefined} onClick={() => (setTab(t.id), setMoreOpen(false))}>
              {t.icon}
              <span>{t.label}</span>
              {badge && (
                <i className={`ps-nav-badge${waiting.mine ? " mine" : ""}`} data-testid="ruling-badge" aria-label={waiting.mine ? "Your roll is waiting" : `${waiting.count} ruling${waiting.count === 1 ? "" : "s"} waiting`}>
                  {waiting.count}
                </i>
              )}
            </button>
          );
        })}
        {overflow.length > 0 && (
          <button
            type="button"
            data-coach={["nav-more", ...overflow.map((t) => `nav-${t.id}`)].join(" ")}
            className={`ps-more-btn${overflowOn ? " on" : ""}${moreOpen ? " open" : ""}`}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-current={overflowOn ? "page" : undefined}
            onClick={() => setMoreOpen((v) => !v)}
          >
            {overflowOn ? overflowOn.icon : <IconMore />}
            <span>{overflowOn ? overflowOn.label : "More"}</span>
          </button>
        )}
      </nav>
      {moreOpen && overflow.length > 0 && <MoreSheet tabs={overflow} active={tab} onPick={(id) => (setTab(id), setMoreOpen(false))} onClose={() => setMoreOpen(false)} />}
    </div>
  );
}

/** DM header: seal + campaign + "Dungeon Master · name", and the party's portraits with an HP ring. */
function DmHeader(props: { campaignName: string; dm: DmInfo; modeLine?: string }) {
  const party = props.dm.party.slice(0, 4);
  return (
    <>
      <div className="ps-who">
        <div className="ps-dm-seal" aria-hidden>
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
            <path d="M12 2.8l8 4.6v9.2l-8 4.6-8-4.6V7.4z" />
            <path d="M12 2.8v6.4M4 7.4l8 1.8 8-1.8M12 9.2l-5 8.6h10z" />
          </svg>
        </div>
        <div className="ps-id">
          <div className="ps-name">{props.campaignName}</div>
          <div className="ps-sub">{props.modeLine ? `${props.modeLine} · ` : ""}Dungeon Master · {props.dm.name}</div>
        </div>
      </div>
      {party.length > 0 && (
        <div className="ps-dm-party" aria-label="Party">
          {party.map((c) => {
            const hp = Number(c.sheet?.currentHp ?? 0),
              max = Number(c.sheet?.maxHp ?? 0) || 1;
            const st = hp <= 0 ? "down" : hp <= max / 2 ? "bloodied" : "healthy";
            return (
              <button
                key={c.id}
                type="button"
                className={`ps-dm-pc ${st}`}
                title={`${c.name}: ${hp}/${max} HP`}
                aria-label={`${c.name}, ${hp} of ${max} hit points — open sheet`}
                onClick={() => props.dm.onPickCharacter?.(c.id)}
              >
                <img src={resolvePortraitUrl({ portraitUrl: c.sheet?.portraitUrl, speciesSlug: c.sheet?.speciesSlug, raceSlug: c.sheet?.raceSlug, classSlug: c.sheet?.classSlug })} alt="" />
              </button>
            );
          })}
          {props.dm.party.length > 4 && <span className="ps-dm-more">+{props.dm.party.length - 4}</span>}
        </div>
      )}
    </>
  );
}

function HpBlock(props: { sheet: any; onHp: (amount: number, kind: "damage" | "heal") => Promise<void> }) {
  const { sheet } = props;
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const pct = sheet.maxHp ? Math.max(0, Math.min(100, (sheet.currentHp / sheet.maxHp) * 100)) : 0;
  const tone = sheet.currentHp <= 0 ? "down" : pct <= 50 ? "bloodied" : "ok";
  async function apply(kind: "damage" | "heal") {
    const n = Math.floor(Number(amount));
    if (!n || n < 1) return;
    setBusy(true);
    try {
      await props.onHp(n, kind);
      setAmount("");
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={`ps-hp ${tone}`}>
      <button type="button" className="ps-hp-main" aria-expanded={open} aria-label={`Hit points ${sheet.currentHp} of ${sheet.maxHp}. Tap to apply damage or healing`} onClick={() => setOpen((o) => !o)}>
        <span className="ps-hp-num">
          <b>{sheet.currentHp}</b>/{sheet.maxHp}
        </span>
        <span className="ps-hp-bar" aria-hidden>
          <i style={{ width: `${pct}%` }} />
        </span>
        <span className="ps-hp-label">HP ±</span>
      </button>
      {open && (
        <div className="ps-hp-pop" role="dialog" aria-label="Damage or heal">
          <div className="ps-hp-pop-title">
            <RuleTerm kind="rule" termKey="Hit Points">
              Hit Points
            </RuleTerm>{" "}
            {sheet.currentHp}/{sheet.maxHp}
          </div>
          <input inputMode="numeric" pattern="[0-9]*" autoFocus placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 3))} aria-label="Amount" />
          <div className="ps-hp-quick">
            {[1, 2, 5, 10].map((n) => (
              <button key={n} type="button" className="secondary" onClick={() => setAmount(String(Number(amount || 0) + n))}>
                +{n}
              </button>
            ))}
          </div>
          <div className="ps-hp-actions">
            <button type="button" className="ps-dmg" disabled={busy || !amount} onClick={() => apply("damage")}>
              Damage
            </button>
            <button type="button" className="ps-heal" disabled={busy || !amount} onClick={() => apply("heal")}>
              Heal
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const classSaves = new Map<string, Promise<string[]>>();
function useClassSaves(catalogId: string, classSlug: string) {
  const [saves, setSaves] = useState<string[]>([]);
  useEffect(() => {
    const k = `${catalogId}|${classSlug}`;
    if (!classSaves.has(k)) classSaves.set(k, api<any>(`/api/catalogs/${catalogId}/entities/class/${classSlug}`).then((e) => e?.data?.savingThrows ?? []).catch(() => []));
    let alive = true;
    classSaves.get(k)!.then((s) => alive && setSaves(s));
    return () => {
      alive = false;
    };
  }, [catalogId, classSlug]);
  return saves;
}

function SheetTab(props: { sheet: any; characterId: string; sessionId: string | null; catalogId: string; onRoll: (r: RollRequest) => Promise<void>; onSheetChanged: () => void; critNext?: boolean }) {
  const { sheet } = props;
  const [mode, setMode] = useState<RollMode>("normal");
  const [rolling, setRolling] = useState<string | null>(null);
  const saves = useClassSaves(props.catalogId, sheet.classSlug);
  const pb = sheet.proficiencyBonus ?? 2 + Math.floor((Math.max(1, sheet.level ?? 1) - 1) / 4);
  const skills = useMemo(() => Object.keys(SKILL_ABILITY).map((name) => ({ name, ...skillBonus(sheet, name) })), [sheet]);
  const passive = 10 + skillBonus(sheet, "Perception").bonus;

  async function go(key: string, r: RollRequest) {
    setRolling(key);
    try {
      await props.onRoll({ ...r, mode });
    } finally {
      setRolling(null);
      setMode("normal");
    }
  }

  return (
    <div className="ps-sheet">
      <div className="ps-sheet-lead">
      <div className="ps-mode" role="radiogroup" aria-label="Next d20 roll">
        {(["normal", "advantage", "disadvantage"] as RollMode[]).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
            {m === "normal" ? "Normal" : m === "advantage" ? "Advantage" : "Disadvantage"}
          </button>
        ))}
      </div>
      <p className="ps-mode-hint">
        {mode === "normal" ? (
          <>
            Tap any score to roll. Got{" "}
            <RuleTerm kind="rule" termKey="Advantage">
              Advantage
            </RuleTerm>{" "}
            or{" "}
            <RuleTerm kind="rule" termKey="Disadvantage">
              Disadvantage
            </RuleTerm>
            ? Pick it first.
          </>
        ) : mode === "advantage" ? (
          "Next roll: two d20s, keep the higher."
        ) : (
          "Next roll: two d20s, keep the lower."
        )}
      </p>

      <section className="ps-abils" aria-label="Abilities">
        {ABIL.map((a) => {
          const m = modOf(sheet.abilities?.[a]);
          const sv = saveBonus(sheet, a, saves);
          return (
            <div key={a} className="ps-abil">
              <button type="button" className="ps-abil-check" disabled={rolling !== null} onClick={() => go(`c-${a}`, { kind: "check", ability: a })} aria-label={`${ABILITY_NAMES[a]} check ${fmtMod(m)}`}>
                <span className="ps-abil-key">{a.toUpperCase()}</span>
                <b>{fmtMod(m)}</b>
                <span className="ps-abil-score">{sheet.abilities?.[a] ?? 10}</span>
              </button>
              <button type="button" className={`ps-abil-save${sv.proficient ? " prof" : ""}`} disabled={rolling !== null} onClick={() => go(`s-${a}`, { kind: "save", ability: a })} aria-label={`${ABILITY_NAMES[a]} saving throw ${fmtMod(sv.bonus)}${sv.proficient ? ", proficient" : ""}`}>
                Save {fmtMod(sv.bonus)}
              </button>
            </div>
          );
        })}
      </section>

      <section className="ps-row-stats">
        <button type="button" className="ps-chipstat" disabled={rolling !== null} onClick={() => go("init", { kind: "initiative" })}>
          <b>{fmtMod(modOf(sheet.abilities?.dex))}</b>
          <span>Initiative</span>
        </button>
        <div className="ps-chipstat">
          <b>+{pb}</b>
          <RuleTerm kind="rule" termKey="Proficiency Bonus">
            Proficiency
          </RuleTerm>
        </div>
        <div className="ps-chipstat">
          <b>{passive}</b>
          <RuleTerm kind="rule" termKey="Passive Perception">
            Passive Perc.
          </RuleTerm>
        </div>
        <div className="ps-chipstat">
          <b>{sheet.speed ?? 30}</b>
          <span>Speed ft</span>
        </div>
      </section>

      <QuickActions sheet={props.sheet} characterId={props.characterId} onRoll={props.onRoll} />
      <AttacksCard characterId={props.characterId} onRoll={props.onRoll} critNext={props.critNext} />
      </div>

      <section className="ps-skills" aria-label="Skills">
        <h4>
          Skills{" "}
          <RuleTerm kind="rule" termKey="Ability Check">
            (ability checks)
          </RuleTerm>
        </h4>
        <ul>
          {skills.map((s) => (
            <li key={s.name}>
              <button type="button" data-coach={s.name === "Athletics" ? "skills" : undefined} disabled={rolling !== null} className={s.proficient ? "prof" : ""} onClick={() => go(`k-${s.name}`, { kind: "skill", skill: s.name })}>
                <span className="ps-dot" aria-hidden />
                <span className="ps-skill-name">{s.name}</span>
                <span className="ps-skill-ab">{s.ability.toUpperCase()}</span>
                <b>{fmtMod(s.bonus)}</b>
              </button>
            </li>
          ))}
        </ul>
        <p className="ps-legend">
          <span className="ps-dot on" aria-hidden /> proficient — adds your{" "}
          <RuleTerm kind="rule" termKey="Proficiency Bonus">
            Proficiency Bonus
          </RuleTerm>
        </p>
      </section>

      <div className="ps-sheet-tail">
      <PhoneVitalsBlock sheet={sheet} characterId={props.characterId} sessionId={props.sessionId} onDone={props.onSheetChanged} />
      <RestCard sheet={sheet} characterId={props.characterId} sessionId={props.sessionId} onDone={props.onSheetChanged} />
      </div>
    </div>
  );
}

type Attack = { slug: string; name: string; ability: string; proficient: boolean; attackBonus: number; damage: string; damageType: string | null; ranged: boolean; range: string };

/** Weapon attacks from the pack: the server computes the bonus and dice from SRD data. */
function AttacksCard(props: { characterId: string; onRoll: (r: RollRequest) => Promise<void>; critNext?: boolean }) {
  const [attacks, setAttacks] = useState<Attack[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api<{ attacks: Attack[] }>(`/api/characters/${props.characterId}/attacks`)
      .then((r) => alive && setAttacks(r.attacks ?? []))
      .catch(() => alive && setAttacks([]));
    return () => {
      alive = false;
    };
  }, [props.characterId]);
  if (!attacks?.length) return null;
  const go = async (key: string, r: RollRequest) => {
    setBusy(key);
    try {
      await props.onRoll(r);
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="ps-attacks" aria-label="Attacks">
      <h4>
        Attacks{" "}
        <RuleTerm kind="rule" termKey="Attack Roll">
          (attack rolls)
        </RuleTerm>
      </h4>
      <ul>
        {attacks.map((a, i) => (
          <li key={a.slug} className="ps-atk" data-coach={i === 0 ? "attacks" : undefined}>
            <span className="ps-atk-name">
              <b>{a.name}</b>
              <small>
                {a.ranged ? "Ranged" : "Melee"} · {a.range} · {a.damage} {a.damageType ?? ""}
                {a.proficient ? "" : " · not proficient"}
              </small>
            </span>
            <button type="button" disabled={busy !== null} onClick={() => go(`a-${a.slug}`, { kind: "weapon_attack", weapon: a.slug })} aria-label={`${a.name} attack ${fmtMod(a.attackBonus)}`}>
              Attack {fmtMod(a.attackBonus)}
            </button>
            <button type="button" className="secondary" disabled={busy !== null} onClick={() => go(`d-${a.slug}`, { kind: "weapon_damage", weapon: a.slug, crit: props.critNext })} aria-label={`${a.name} damage ${a.damage}`}>
              {props.critNext ? "Crit dmg" : "Damage"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Short / long rest straight from the sheet (spellcasters also have it in Spells). */
function RestCard(props: { sheet: any; characterId: string; sessionId: string | null; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [spendDie, setSpendDie] = useState(false);
  const [food, setFood] = useState(true);
  const rest = async (type: "short" | "long") => {
    setBusy(true);
    setMsg("");
    try {
      const hitDie = Number(props.sheet?.hitDie ?? 8);
      const hitDiceRolls = type === "short" && spendDie ? [1 + Math.floor(Math.random() * hitDie)] : undefined;
      await api(`/api/characters/${props.characterId}/rest`, { method: "POST", body: JSON.stringify({ type, sessionId: props.sessionId, hitDiceRolls, food: type === "long" ? food : undefined }) });
      setMsg(type === "short" ? (spendDie ? `Short rest. Hit Die ${hitDiceRolls?.[0]}.` : "Short rest taken.") : food ? "Long rest taken: HP, slots, and one exhaustion if you had any." : "Long rest taken. No food, so exhaustion stays.");
      props.onDone();
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="ps-rest" aria-label="Rest" style={{ background: "#1a1206", color: "#fff8e7", border: "3px solid #ffe14a", padding: 12 }}>
      <h4 style={{ fontSize: 22 }}>
        <RuleTerm kind="rule" termKey="Short Rest">
          Rest
        </RuleTerm>
      </h4>
      <label style={{ display: "flex", gap: 8, alignItems: "center", minHeight: 48, fontSize: 18 }}>
        <input type="checkbox" checked={spendDie} onChange={(e) => setSpendDie(e.target.checked)} /> Spend one Hit Die
      </label>
      <label style={{ display: "flex", gap: 8, alignItems: "center", minHeight: 48, fontSize: 18 }}>
        <input type="checkbox" checked={food} onChange={(e) => setFood(e.target.checked)} /> Ate and drank
      </label>
      <div className="ps-rest-row" data-coach="rest">
        <button type="button" className="secondary" disabled={busy} onClick={() => rest("short")} style={{ minHeight: 48, fontSize: 18 }}>
          Short rest
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => rest("long")} style={{ minHeight: 48, fontSize: 18 }}>
          Long rest
        </button>
      </div>
      {msg && <small role="status">{msg}</small>}
    </section>
  );
}

function PhoneVitalsBlock(props: { sheet: any; characterId: string; sessionId: string | null; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const sheet = { ...props.sheet, resources: syncClassResources(props.sheet) };
  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setNote("");
    try {
      const res = await api<any>(`/api/characters/${props.characterId}/house`, { method: "POST", body: JSON.stringify(body) });
      setNote(res.text ?? "");
      props.onDone();
    } catch (e: any) {
      setNote(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function spendDie() {
    const hitDie = Number(props.sheet?.hitDie ?? 8);
    const face = 1 + Math.floor(Math.random() * hitDie);
    setBusy(true);
    try {
      await api(`/api/characters/${props.characterId}/rest`, { method: "POST", body: JSON.stringify({ type: "short", sessionId: props.sessionId, hitDiceRolls: [face] }) });
      setNote(`Hit Die ${face}.`);
      props.onDone();
    } catch (e: any) {
      setNote(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <PhoneVitals
      sheet={sheet}
      busy={busy}
      note={note}
      onTemp={(amount) => void post({ op: "temp", amount })}
      onDeath={() => void post({ op: "death" })}
      onSpendDie={() => void spendDie()}
      onExhaust={(level) => void post({ op: "exhaust", level })}
      onAttune={(index, on) => void post({ op: "attune", index, on })}
      onResource={(kind, amount) => void post({ op: "resource", kind, amount })}
    />
  );
}

const Svg = (p: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {p.children}
  </svg>
);
const IconStory = () => (
  <Svg>
    <path d="M4 5.5C4 4.7 4.7 4 5.5 4h13c.8 0 1.5.7 1.5 1.5v9c0 .8-.7 1.5-1.5 1.5H10l-4.5 4v-4H5.5C4.7 16 4 15.3 4 14.5z" />
    <path d="M8 8.5h8M8 11.5h5" />
  </Svg>
);
const IconSheet = () => (
  <Svg>
    <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
    <path d="M9 12l2 2 4-4" />
  </Svg>
);
const IconBook = () => (
  <Svg>
    <path d="M5 4.5h9.5A3.5 3.5 0 0118 8v11.5H8.5A3.5 3.5 0 015 16z" />
    <path d="M5 16a3.5 3.5 0 013.5-3.5H18M11.5 7.5l.7 1.4 1.5.2-1.1 1 .3 1.5-1.4-.7-1.4.7.3-1.5-1.1-1 1.5-.2z" />
  </Svg>
);
const IconBag = () => (
  <Svg>
    <path d="M6 8h12l-1 12H7z" />
    <path d="M9 8V6.5a3 3 0 016 0V8M9.5 12h5" />
  </Svg>
);
const IconDie = () => (
  <Svg>
    <path d="M12 2.8l8 4.6v9.2l-8 4.6-8-4.6V7.4z" />
    <path d="M12 2.8v6.4M4 7.4l8 1.8 8-1.8M12 9.2l-5 8.6h10z" />
  </Svg>
);

function IconMap() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z" />
      <path d="M9 4v14M15 6v14" />
    </svg>
  );
}
const IconJournal = () => (
  <Svg>
    <path d="M6 3.5h10.5A1.5 1.5 0 0118 5v15.5H7.5A1.5 1.5 0 016 19z" />
    <path d="M6 17.5h12M9.5 7.5h5M9.5 10.5h5M15 20.5v-3" />
  </Svg>
);

const IconAdventure = () => (
  <Svg>
    <path d="M5 4.5h11l3 3v12H5z" />
    <path d="M8.5 9.5h7M8.5 12.5h7M8.5 15.5h4" />
    <path d="M16 4.5v3h3" />
  </Svg>
);

const IconRules = () => (
  <Svg>
    <path d="M12 3.5l7 3v5c0 4.2-3 7.6-7 9-4-1.4-7-4.8-7-9v-5z" />
    <path d="M9 12l2 2 4-4" />
  </Svg>
);

const IconMore = () => (
  <Svg>
    <rect x="4" y="4" width="6.5" height="6.5" rx="1.6" />
    <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" />
    <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" />
    <circle cx="16.75" cy="16.75" r="3.25" />
  </Svg>
);

const MORE_HINTS: Partial<Record<Tab, string>> = {
  journal: "People, places, quests & clues",
  rules: "Session zero, limits & AI rulings",
  adventure: "Scenes, read-aloud & DM notes",
  spells: "Slots, prepared spells, cast",
  bag: "Inventory, gold & gear",
  sheet: "Abilities, skills & saves",
  map: "Battle map",
  dice: "Roll anything",
  story: "The tale so far",
};

/** "More" bottom sheet: the overflow sections as large tiles above the nav. */
function MoreSheet(props: { tabs: { id: Tab; label: string; icon: ReactNode }[]; active: Tab; onPick: (id: Tab) => void; onClose: () => void }) {
  const first = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className="ps-more-backdrop" onClick={props.onClose} aria-hidden />
      <div className="ps-more-sheet" role="dialog" aria-label="More sections">
        <div className="ps-more-grip" aria-hidden />
        <div className="ps-more-grid">
          {props.tabs.map((t, i) => (
            <button key={t.id} ref={i === 0 ? first : undefined} type="button" data-coach={`nav-${t.id}`} className={`ps-more-tile${props.active === t.id ? " on" : ""}`} aria-current={props.active === t.id ? "page" : undefined} onClick={() => props.onPick(t.id)}>
              <span className="ps-more-ic">{t.icon}</span>
              <b>{t.label}</b>
              {MORE_HINTS[t.id] && <small>{MORE_HINTS[t.id]}</small>}
            </button>
          ))}
          {inAppWebView() && !/^(localhost|127\.0\.0\.1)?$/.test(window.location.hostname) && (
            <button type="button" className="ps-more-tile" data-testid="leave-game" onClick={() => window.location.assign("https://localhost/?home=characters")}>
              <span className="ps-more-ic" aria-hidden>⌂</span>
              <b>Leave game</b>
              <small>Back to Home; your phone sheet catches up</small>
            </button>
          )}
        </div>
      </div>
    </>
  );
}
