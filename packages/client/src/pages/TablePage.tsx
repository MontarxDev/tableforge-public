import { CompanionPanel } from "../components/companion/CompanionPanel";
import { PlaytestBar } from "../components/companion/PlaytestBar";
import { CompanionPlayerBar } from "../components/companion/CompanionPlayerBar";
import { aimBus } from "../components/battlemap/aimBus";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { editionForCatalog } from "@tableforge/shared";
import { useFitHeight } from "../components/table/useFitHeight";
import { useStageLayout } from "../components/table/useStageLayout";
import { PartyRail, currentPartyIds } from "../components/hud/PartyRail";
import { DmViewBar } from "../components/hud/DmViewBar";
import { DmBuildView } from "../components/hud/DmBuildView";
import { DmStageBar } from "../components/hud/DmStageBar";
import { DmTriggerBar } from "../components/hud/DmTriggerBar";
import { MapTimerClock } from "../components/hud/DmBuildTimers";
import { dmViewFromHotkey, readDmView, writeDmView, type DmView } from "../components/hud/dmViews";
import { DmEncounterView } from "../components/hud/DmEncounterView";
import { DmPrepView } from "../components/hud/DmPrepView";
import { DmPrepPeople, DmPrepLoot } from "../components/hud/DmPrepCards";
import { DmStoryView } from "../components/hud/DmStoryView";
import { DmPreviewStrip } from "../components/hud/DmPreviewStrip";
import "../components/table/table-fit.css";
import { SessionZeroPanel } from "../components/table-rules/SessionZeroPanel";
import { AiLogPanel, OverrideControls } from "../components/table-rules/AiLogPanel";
import { DmOverridePanel } from "../components/table-rules/DmOverridePanel";
import { XCardButton } from "../components/table-rules/XCardButton";
import { useAiLog } from "../components/table-rules/useTableRules";
import { api } from "../api";
import { markHeroMade } from "../hasHero";
import { LLM_OFFLINE_MESSAGE, looksLikeOfflineLlm, useLlmHealth } from "../llm-health";
import { COPILOT_PENDING_HINT } from "../copilot-copy";
import { lastRollView, momentText } from "../table-feed";
import { ChatPanel, type ChatItem } from "../components/ChatPanel";
import { DM_MODE_LABELS } from "../components/DmModeSelector";
import { DiceOverlay, type RollView } from "../components/DiceOverlay";
import { MapStub } from "../components/MapStub";
import { VoiceControls, type VoiceUiPrefs } from "../components/VoiceControls";
import { AudioDock, AudioPanel, DmQuickSound, PlayerSoundButton } from "../components/audio/AudioPanel";
import { DmBattleTop } from "../components/hud/DmBattleTop";
import { NpcVoicePanel } from "../components/audio/NpcVoicePanel";
import { PushToTalk } from "../components/audio/PushToTalk";
import { useTableAudio } from "../audio/useTableAudio";
import { MediaLibraryHost } from "../components/media/MediaLibrary";
import { CombatPanel } from "../components/CombatPanel";
import { TurnOrderBar } from "../components/combat/TurnOrderBar";
import { CombatLog } from "../components/combat/CombatLog";
import { ReactionPrompt } from "../components/combat/TacticalCards";
import { PlayerTabs } from "../components/PlayerTabs";
import { DmPartyPanel } from "../components/DmPartyPanel";
import { CharacterBuilder } from "../components/CharacterBuilder";
import { LevelUpWizard } from "../components/growth/LevelUpWizard";
import { LevelUpBanner } from "../components/growth/DmGrowthPanel";
import { CharacterSrdPanel } from "../components/CharacterSrdPanel";
import { RulesLookupPanel } from "../components/RulesLookupPanel";
import { useTheme } from "../components/ThemeProvider";
import { RuleHelpProvider, NewPlayerToggle, useRuleHelp } from "../components/rules/RuleHelp";
import { useTutorial } from "../components/tutorial/useTutorial";
import { TutorialCard, PregenPicker, TutorialTv } from "../components/tutorial/TutorialCard";
import { hasSpellbook } from "../components/PlayerTabs";
import { StoryCombatStrip } from "../components/combat/StoryCombatStrip";
import { PlayerScreen, type RollRequest, type RollResult } from "../components/phone/PlayerScreen";
import { StuckBar } from "../components/phone/StuckBar";
import { TableScreen } from "../components/table/TableScreen";
import { JoinCard } from "../components/table/JoinCard";
import { GetStartedCard, shouldShowGetStarted } from "../components/table/GetStartedCard";
import { TableStartCard } from "../components/table/TableStartCard";
import { ViewSwitcher, type View } from "../components/table/ViewSwitcher";
import { OpenTableButton } from "../components/table/DualTableView";
import { TablePlayPanel } from "../components/play/TablePlayPanel";
import { defaultTableView, useTableStream } from "../realtime";
import { SceneBackdrop } from "../components/cinematic/SceneBackdrop";
import { ScenePanel } from "../components/cinematic/ScenePanel";
import { ImageSettingsPanel } from "../components/cinematic/ImageSettingsPanel";
import { AiModelSettingsPanel } from "../components/ai/AiModelSettingsPanel";
import { LookaheadPanel } from "../components/cinematic/LookaheadPanel";
import { ArtLibraryPanel } from "../components/cinematic/ArtLibraryPanel";
import { AdventurePanel, useHasAdventure } from "../components/adventures/AdventurePanel";
import { CinematicOverlay, pushMoment, type Moment } from "../components/cinematic/CinematicOverlay";
import { Dice3DLayer, QuickRollToggle } from "../dice3d/Dice3DLayer";
import { diceBus, throwFromRoll } from "../dice3d/bus";
import { useBattleMap } from "../components/battlemap/useBattleMap";
import { BattleMapView, type TemplateDraft } from "../components/battlemap/BattleMap";
import { BattleMapPanel } from "../components/battlemap/BattleMapPanel";
import { JournalProvider, useJournal } from "../components/journal/useJournal";
import { JournalPanel } from "../components/journal/JournalPanel";
import { RecapCard, RecapOverlay, type RecapView } from "../components/journal/RecapOverlay";
import { RulingDock } from "../components/referee/RulingCard";
import { AskForRoll, SpotlightMeter } from "../components/referee/DmTableTools";
import { fxBus } from "../components/combat/fxBus";
import { FxTicker } from "../components/combat/FxLayer";
import { SimCombatPanel } from "../components/combat/SimCombatPanel";
import { rulingBus } from "../components/referee/useRulings";


import "../table-modes.css";
import { EconomyHub } from "../components/economy/EconomyHub";
import { economyBus } from "../components/economy/economyBus";
import { HandoutReveal } from "../components/handouts/HandoutReveal";
import { handoutBus } from "../components/handouts/handoutBus";
import type { CoinDelta } from "../components/InventoryPanel";
import { CharacterImport } from "../components/utility/CharacterImport";
import { CharacterTools } from "../components/utility/CharacterTools";
import { DmPrepKit } from "../components/utility/DmPrepKit";
import { CopilotQueue } from "../components/utility/CopilotQueue";
import "../components/utility/utility.css";

function chipsFromDocs(outline?: string, bible?: string, continuing = false): string[] {
  // A later session opens after the "Previously on…" recap: offer ways back in, not openers.
  if (continuing) return ["Pick up where we left off", "Ask what's changed since last time", "Check on the rest of the party"];
  const chips: string[] = [];
  const src = `${outline ?? ""}\n${bible ?? ""}`;
  if (/mayor|town|village/i.test(src)) chips.push("Ask around town about the mayor");
  if (/relic|artifact|mine/i.test(src)) chips.push("Seek the relic's trail");
  if (/doppelganger|secret/i.test(src)) chips.push("Watch for who seems off");
  if (/crypt|dungeon|cave/i.test(src)) chips.push("Descend into the dark");
  if (chips.length < 3) {
    chips.push("Survey the immediate surroundings", "Speak to the nearest figure", "Listen before acting");
  }
  return chips.slice(0, 4);
}

function dedupeById<T extends { id: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const r of rows) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r);
  }
  return out;
}

const TABLE_KINDS = new Set(["spell_cast", "rest", "roll", "hp_change", "level_up", "level_ready", "xp_award", "shop_open", "shop_close", "shop_buy", "shop_sell", "loot_found", "loot_split", "handout", "dm_handout", "dm_perceived", "deed", "ai_undone", "ai_overruled", "safety", "action_held", "action_released", "copilot_pending", "copilot_offline", "scene_travel", "dm_scene_suggest", "disposition"]);

type Ev = { id: string; kind: string; payload: any; seq?: number };


type DmSidebarTab = "play" | "prep" | "art" | "settings";
const DM_SIDEBAR_TABS: { id: DmSidebarTab; label: string }[] = [
  { id: "play", label: "Play" },
  { id: "prep", label: "Prep" },
  { id: "art", label: "Art & sound" },
  { id: "settings", label: "Settings" },
];
const SIDEBAR_TAB_KEY = "tf-dm-sidebar";
function readSidebarTab(): DmSidebarTab | null {
  try {
    const v = sessionStorage.getItem(SIDEBAR_TAB_KEY);
    if (v === "play" || v === "prep" || v === "art" || v === "settings") return v;
  } catch { /* ignore */ }
  return null;
}

export function TablePage(props: { campaign: any; joinCode?: string; initialView?: View }) {

  return (
    <RuleHelpProvider catalogId={props.campaign.catalogId}>
      <JournalProvider campaignId={props.campaign.id}>
        <TableInner {...props} />
      </JournalProvider>
    </RuleHelpProvider>
  );
}

function TableInner({ campaign, joinCode, initialView }: { campaign: any; joinCode?: string; initialView?: View }) {
  const { setThemeId } = useTheme();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sceneSummary, setSceneSummary] = useState("");
  const [needsCharacter, setNeedsCharacter] = useState(false);
  const [getStartedDismissed, setGetStartedDismissed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarTab, setSidebarTabState] = useState<DmSidebarTab>(() => readSidebarTab() ?? "play");
  const sidebarTouched = useRef(Boolean(readSidebarTab()));
  const setSidebarTab = useCallback((t: DmSidebarTab) => {
    sidebarTouched.current = true;
    setSidebarTabState(t);
    try { sessionStorage.setItem(SIDEBAR_TAB_KEY, t); } catch { /* ignore */ }
  }, []);
  const [mapOpen, setMapOpen] = useState(() => {
    try {
      const v = localStorage.getItem("tf-map-open");
      if (v === "1") return true;
      if (v === "0") return false;
    } catch { /* ignore */ }
    return false;
  });

  const [items, setItems] = useState<ChatItem[]>([]);
  const [rolls, setRolls] = useState<RollView[]>([]);
  const [recentRolls, setRecentRolls] = useState<{ text: string; mine?: boolean }[]>([]);
  const [character, setCharacter] = useState<any>(null);
  const [levelUpOpen, setLevelUpOpen] = useState(false);
  const [party, setParty] = useState<any[]>([]);
  const [partyVersion, setPartyVersion] = useState(0);
  const [events, setEvents] = useState<any[]>([]);
  const [combat, setCombat] = useState<any | null>(null);
  const [reactionAsk, setReactionAsk] = useState<{ id: string; reaction: string; text: string; expiresAt: number } | null>(null);
  const answerReaction = async (use: boolean, always = false) => {
    const r = reactionAsk;
    setReactionAsk(null);
    if (r) await api(`/api/reactions/${r.id}/answer`, { method: "POST", body: JSON.stringify({ use, always }) }).catch(() => {});
  };
  useEffect(() => {
    if (!reactionAsk) return;
    const ms = reactionAsk.expiresAt - Date.now();
    const t = window.setTimeout(() => {
      setReactionAsk((cur) => {
        if (cur && cur.id === reactionAsk.id) {
          void api(`/api/reactions/${cur.id}/answer`, { method: "POST", body: JSON.stringify({ use: false }) }).catch(() => {});
          return null;
        }
        return cur;
      });
    }, Math.max(0, ms));
    return () => window.clearTimeout(t);
  }, [reactionAsk]);
  const [simIntents, setSimIntents] = useState<any[]>([]);
  const [simPhase, setSimPhase] = useState<string>("idle");
  const [simCombatId, setSimCombatId] = useState<string | null>(null);
  const [simState, setSimState] = useState<any | null>(null);

  const onPlanPath = async (info: { tokenId: string; combatantId: string | null; name: string; path: { x: number; y: number }[]; targetTokenId?: string | null; targetName?: string | null }) => {
    const cid = simCombatId || combat?.id;
    if (!cid) return;
    const kind = info.targetTokenId ? "attack" : "move";
    try {
      await api(`/api/combat/${cid}/sim/intent`, {
        method: "PUT",
        body: JSON.stringify({
          // The DM may drag an NPC: the server maps a token id to its combatant.
          combatantId: info.combatantId || (isDmRef.current ? info.tokenId : character?.id),
          name: info.name,
          isPc: true,
          kind,
          label: info.targetName ? `Attack ${info.targetName}` : "Move",
          path: info.path,
          targetId: info.targetTokenId,
          targetName: info.targetName,
        }),
      });
    } catch {
      /* map flash already */
    }
  };
  const [catalogItems, setCatalogItems] = useState<any[]>([]);
  const [catalogConditions, setCatalogConditions] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { llmOk, refresh: refreshLlm } = useLlmHealth();
  const [me, setMe] = useState<{ id: string; displayName: string } | null>(null);
  const [isDm, setIsDm] = useState(false);
  const [barCode, setBarCode] = useState<string | null>(joinCode ?? null);
  useEffect(() => { if (joinCode) setBarCode(joinCode); }, [joinCode]);
  useEffect(() => {
    if (!isDm || barCode) return;
    let stop = false;
    api<{ code: string }>(`/api/campaigns/${campaign.id}/join-code/current`, { method: "POST" })
      .then((r) => { if (!stop && r.code) setBarCode(r.code); })
      .catch(() => {});
    return () => { stop = true; };
  }, [isDm, barCode, campaign.id]);
  useEffect(() => {
    if (!sidebarTouched.current && isDm && needsCharacter) setSidebarTabState("prep");
  }, [isDm, needsCharacter]);
  const isDmRef = useRef(false);
  const mainRef = useRef<HTMLDivElement>(null);
  isDmRef.current = isDm;
  const [view, setViewState] = useState<View>(() => initialView ?? defaultTableView());
  useFitHeight(mainRef, view);
  const stage = useStageLayout(view !== "table");
  const [dmView, setDmView] = useState<DmView>(readDmView);
  const [previewSend, setPreviewSend] = useState(true);
  useEffect(() => {
    if (isDm) writeDmView(dmView);
  }, [isDm, dmView]);
  useEffect(() => {
    if (dmView === "encounter" || dmView === "prep" || dmView === "story" || dmView === "build") setDrawerOpen(false);
  }, [dmView]);
  useEffect(() => {
    if (!isDm || !stage) return;
    const onKey = (e: KeyboardEvent) => {
      const next = dmViewFromHotkey(e);
      if (!next) return;
      e.preventDefault();
      setDmView(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isDm, stage]);
  const mapShown = stage || mapOpen;
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [draft, setDraft] = useState("");
  const [voicePrefs, setVoicePrefs] = useState<VoiceUiPrefs>({ reducedMotion: false });
  const bootLock = useRef(false);
  const seenIds = useRef(new Set<string>());
  const pending = useRef(false);
  const sseAssistant = useRef<string[]>([]);
  const httpAssistant = useRef<string[]>([]);
  /** Streams whose final reply already landed: late deltas are ignored. */
  const finishedStreams = useRef(new Set<string>());
  const meRef = useRef<string | null>(null);
  const partyRef = useRef<any[]>([]);
  partyRef.current = party;
  const characterRef = useRef<any>(null);
  // Living scene art + cinematic moments (arrive over the live stream).
  const [scene, setScene] = useState<any | null>(null);
  const [scenePending, setScenePending] = useState(false);
  const [sceneVersion, setSceneVersion] = useState(0);
  const hasAdventure = useHasAdventure(campaign.id, isDm);
  const [moments, setMoments] = useState<Moment[]>([]);
  const [handoutQueue, setHandoutQueue] = useState<string[]>([]);
  // Guided first session ("Try a tutorial"): state refreshes whenever the table moves.
  const [tablePoke, setTablePoke] = useState(0);
  const tut = useTutorial(campaign.id, tablePoke);
  const tutRef = useRef(false);
  tutRef.current = tut.isTutorial;
  const [tabRequest, setTabRequest] = useState<{ tab: string; n: number } | null>(null);
  const navTo = useCallback((tab: string) => setTabRequest((r) => ({ tab, n: (r?.n ?? 0) + 1 })), []);
  const ruleHelp = useRuleHelp();
  useEffect(() => {
    if (tut.isTutorial && ruleHelp && !ruleHelp.newPlayer) ruleHelp.setNewPlayer(true);
  }, [tut.isTutorial]); // eslint-disable-line react-hooks/exhaustive-deps
  const tutStep = tut.view?.state.step;
  useEffect(() => {
    if (tutStep === "fight") navTo("map");
    else if (tutStep === "talk") navTo("story");
  }, [tutStep, navTo]);
  useEffect(() => {
    if (tut.isTutorial && needsCharacter) setViewState("player");
  }, [tut.isTutorial, needsCharacter]);
  useEffect(() => {
    if (combat?.status === "active") setMapOpen(true);
  }, [combat?.status]);
  function toggleMap() {
    setMapOpen((o) => {
      const n = !o;
      try { localStorage.setItem("tf-map-open", n ? "1" : "0"); } catch { /* ignore */ }
      return n;
    });
  }
  const dropHandout = (id: string) => setHandoutQueue((q) => q.filter((x) => x !== id));
  useEffect(() => {
    api<{ current: any; generating: boolean }>(`/api/campaigns/${campaign.id}/scene`)
      .then((r) => {
        setScene(r.current);
        setScenePending(r.generating);
      })
      .catch(() => {});
  }, [campaign.id]);
  const dropMoment = useCallback((id: string) => setMoments((prev) => prev.filter((m) => m.id !== id)), []);
  characterRef.current = character;
  // Battle map (5-ft grid, tokens, fog); refetched whenever the host broadcasts a change.
  const [mapVersion, setMapVersion] = useState(0);
  const bm = useBattleMap(campaign.id, mapVersion, { publicView: view === "table" });
  const [templateReq, setTemplateReq] = useState<TemplateDraft | null>(null);
  const [mapFocus, setMapFocus] = useState(0);
  useEffect(() => {
    const f = (e: Event) => {
      const d = (e as CustomEvent).detail ?? {};
      if (!d.shape || !d.sizeFt) return;
      setTemplateReq({ shape: d.shape, sizeFt: d.sizeFt, widthFt: d.widthFt, label: d.label, spellSlug: d.slug ?? null });
      setMapFocus((n) => n + 1);
    };
    window.addEventListener("tf:spell-template", f);
    return () => window.removeEventListener("tf:spell-template", f);
  }, []);
  // Journal/codex (shared provider) + "Previously on…" recap for the current session.
  const journal = useJournal();
  const [recap, setRecap] = useState<RecapView | null>(null);
  const [recapOpen, setRecapOpen] = useState(false);
  const recapSeenKey = (sid: string) => `tf-recap-seen:${sid}`;
  const playRecap = useCallback((r: RecapView | null, force = false) => {
    if (!r) return;
    if (!force && localStorage.getItem(recapSeenKey(r.sessionId))) return;
    setRecapOpen(true);
  }, []);
  const closeRecap = useCallback(() => {
    setRecapOpen(false);
    if (recap) localStorage.setItem(recapSeenKey(recap.sessionId), "1");
  }, [recap]);
  useEffect(() => {
    if (!sessionId) return;
    setRecap(null);
    api<{ recap: RecapView | null }>(`/api/sessions/${sessionId}/recap`)
      .then((r) => {
        setRecap(r.recap);
        // A DM's unreviewed draft never autoplays; it waits in the journal for "Play on table".
        if (r.recap && r.recap.status !== "draft" && view !== "player") playRecap(r.recap);
      })
      .catch(() => {});
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  const setView = useCallback(
    (v: View) => {
      setViewState(v);
      const u = new URL(window.location.href);
      u.searchParams.set("c", campaign.id);
      u.searchParams.set("view", v);
      window.history.replaceState(null, "", `${u.pathname}${u.search}`);
    },
    [campaign.id],
  );

  useEffect(() => {
    document.documentElement.dataset.view = view;
    return () => {
      delete document.documentElement.dataset.view;
    };
  }, [view]);

  useEffect(() => {
    if (campaign?.themeId) setThemeId(campaign.themeId);
  }, [campaign?.themeId, setThemeId]);

  // Voices, ambience and SFX: the table screen plays them by default; other devices opt in.
  const ta = useTableAudio({ campaignId: campaign.id, view, isDm, sessionId });
  useEffect(() => fxBus.setReducedMotion(voicePrefs.reducedMotion), [voicePrefs.reducedMotion]);
  const taRef = useRef(ta);
  taRef.current = ta;
  // "Read aloud" (recaps) goes through the table's narrator voice when a TTS provider is live;
  // otherwise readAloud() falls back to the browser's own speech.
  useEffect(() => {
    const onNarrate = (ev: Event) => {
      const t = taRef.current;
      const text = String((ev as CustomEvent).detail?.text ?? "").trim();
      const active = t.status?.tts.active;
      if (!text || !active || active === "off") return;
      ev.preventDefault();
      void t.preview(t.audio.narratorVoice, text);
    };
    window.addEventListener("tf:narrate", onNarrate);
    return () => window.removeEventListener("tf:narrate", onNarrate);
  }, []);
  const npcVoices = useMemo(
    () => ({ book: ta.audio.npcVoices, set: ta.setNpcVoice, preview: ta.preview }),
    [ta.audio.npcVoices, ta.setNpcVoice, ta.preview],
  );

  useEffect(() => {
    (async () => {
      try {
        const [itemsRes, condRes] = await Promise.all([
          api<{ entities: any[] }>(`/api/catalogs/${campaign.catalogId}/entities?entityType=item`),
          api<{ entities: any[] }>(`/api/catalogs/${campaign.catalogId}/entities?entityType=condition`),
        ]);
        setCatalogItems(itemsRes.entities ?? []);
        setCatalogConditions(condRes.entities ?? []);
      } catch {
        /* catalog optional for UI */
      }
    })();
  }, [campaign.catalogId]);

  const refreshParty = useCallback(async () => {
    const chars = await api<{ characters: any[] }>(`/api/campaigns/${campaign.id}/characters`);
    const unique = dedupeById(chars.characters ?? []);
    // Level-up fanfare when any PC's level goes up.
    const before = new Map(partyRef.current.map((c) => [c.id, Number(c.sheet?.level ?? 0)]));
    if (before.size && unique.some((c) => before.has(c.id) && Number(c.sheet?.level ?? 0) > (before.get(c.id) ?? 0))) taRef.current?.playSfx("levelup");
    setParty(unique);
    partyRef.current = unique;
    setPartyVersion((v) => v + 1);
    return unique;
  }, [campaign.id]);

  const whoFor = (userId?: string) => partyRef.current.find((c) => c.ownerUserId === userId)?.name ?? "Player";

  const toItem = useCallback((ev: Ev): ChatItem | null => {
    if (ev.kind === "player_message") {
      const mine = !ev.payload?.userId || ev.payload.userId === meRef.current;
      return { role: "player", text: ev.payload.text, mine, who: mine ? undefined : whoFor(ev.payload.userId), id: ev.id };
    }
    if (ev.kind === "assistant_message") return { role: "assistant", text: ev.payload.text, id: ev.id, segments: ev.payload.segments, sources: ev.payload.sources };
    if (TABLE_KINDS.has(ev.kind) && ev.payload?.text) return { role: "table", text: ev.payload.text, id: ev.id };
    // Name cards / cinematic moments stay in the story as small cards (history only, never replayed).
    if (ev.kind === "moment" && ev.payload?.title) return momentItem(ev.payload, ev.id);
    return null;
  }, []);

  const loadTranscript = useCallback(
    async (sid: string) => {
      const bundle = await api(`/api/sessions/${sid}`);
      setSceneSummary(bundle.session?.sceneSummary ?? "");
      const evs: Ev[] = bundle.events ?? [];
      const restored: ChatItem[] = [];
      const rr: { text: string; mine?: boolean }[] = [];
      for (const ev of evs) {
        seenIds.current.add(ev.id);
        const it = toItem(ev);
        if (it) restored.push(it);
        if (ev.kind === "roll") rr.push({ text: ev.payload.text, mine: ev.payload.userId === meRef.current });
      }
      setItems(restored);
      setRecentRolls(rr.slice(-12));
      // The dice bar shows the last roll after a reload too (it said "No rolls yet").
      const last = lastRollView(evs);
      if (last) setRolls((cur) => (cur.length ? cur : [last]));
    },
    [toItem],
  );

  const refreshEvents = useCallback(async (sid: string) => {
    try {
      const res = await api<{ events: any[] }>(`/api/sessions/${sid}/events`);
      setEvents(res.events ?? []);
    } catch {
      /* ignore */
    }
  }, []);

  async function quickStartHero() {
    try {
      const ch = await api(`/api/campaigns/${campaign.id}/characters`, {
        method: "POST",
        body: JSON.stringify({
          // Use the player's own name so a quick-start fighter isn't one of several "Hero"s at the table.
          name: me?.displayName?.trim().slice(0, 60) || "Hero",
          classSlug: "fighter",
          level: 1,
          maxHp: 12,
          currentHp: 12,
          ac: 16,
          abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 11, cha: 8 },
        }),
      });
      setNeedsCharacter(false);
      setCharacter(ch);
      markHeroMade();
      await refreshParty();
    } catch (e: any) {
      setError(e.message);
    }
  }

  useEffect(() => {
    if (bootLock.current) return;
    bootLock.current = true;
    (async () => {
      try {
        const [meRes, session] = await Promise.all([
          api<{ id: string; displayName: string }>("/api/me").catch(() => null),
          api(`/api/campaigns/${campaign.id}/sessions/current`, { method: "POST" }),
        ]);
        meRef.current = meRes?.id ?? null;
        setMe(meRes);
        setIsDm(!!session.isDm);
        const chars = await refreshParty();
        // Your own PC first; the DM falls back to the first PC (as before). No PC yet: show the SRD builder.
        const mine = chars.find((c: any) => c.ownerUserId === meRes?.id) ?? (session.isDm ? chars[0] : null);
        if (mine) setCharacter(mine);
        else setNeedsCharacter(true);
        setSessionId(session.id);
        // A fight already in progress (the map's token cards and turn banner need it).
        api<{ combat: any }>(`/api/campaigns/${campaign.id}/table-state`)
          .then((r) => r.combat && setCombat((c: any) => c ?? r.combat))
          .catch(() => {});
        await loadTranscript(session.id);
        await refreshEvents(session.id);
      } catch (e: any) {
        setError(e.message);
      }
    })();
  }, [campaign.id, refreshParty, refreshEvents, loadTranscript]);

  const syncMine = useCallback(async () => {
    const chars = await refreshParty();
    const cur = characterRef.current;
    const mine = (cur && chars.find((c: any) => c.id === cur.id)) ?? chars.find((c: any) => c.ownerUserId === meRef.current) ?? null;
    if (mine) {
      setCharacter(mine);
      setNeedsCharacter(false);
    }
  }, [refreshParty]);

  const streamStatus = useTableStream(sessionId ? campaign.id : null, {
    onEvent: (ev) => {
      if (ev.sessionId !== sessionId || seenIds.current.has(ev.id)) return;
      seenIds.current.add(ev.id);
      if (tutRef.current) setTablePoke((n) => n + 1);
      setEvents((prev) => [...prev, ev]);
      // 3D dice first, so crit SFX / cinematic cards can wait for the dice to land.
      // Ability-score rolls are thrown one by one by the builder itself.
      if (ev.kind === "roll" && (view !== "player" || ev.payload?.userId === meRef.current) && !(ev.payload?.kind === "ability_score" && ev.payload?.userId === meRef.current)) {
        const t = throwFromRoll(ev.id, ev.payload);
        if (t) diceBus.throw(t);
      }
      if (ev.kind === "tool_result" && ev.payload?.name === "roll_dice" && ev.payload?.result?.ok && view !== "player") {
        const d = ev.payload.result.data ?? {};
        const t = throwFromRoll(ev.id, { ...d, label: `DM rolls ${d.expr ?? ""}`.trim(), nat20: /^1d20/i.test(d.expr ?? "") && d.rolls?.[0] === 20, nat1: /^1d20/i.test(d.expr ?? "") && d.rolls?.[0] === 1 });
        if (t) diceBus.throw(t);
      }
      taRef.current.handleEvent(ev);
      if (ev.kind === "ruling" || ev.kind === "ruling_resolved" || ev.kind === "ruling_cancelled") rulingBus.emit(ev);
      // Phase 2.2: travel chips, scene moves and pending-roll holds refresh the DM's adventure panel.
      if (/^(ruling|ruling_resolved|ruling_cancelled|scene_travel|dm_scene_suggest|action_held|action_released)$/.test(ev.kind)) setSceneVersion((v) => v + 1);
      if (/^(shop_|loot_)/.test(ev.kind)) economyBus.poke();
      if (ev.kind === "handout" || ev.kind === "dm_handout") {
        handoutBus.poke();
        // Table screen: only what the DM shows to the table. Phones/desktop: what reached me (the host filters private ones).
        const show = view === "table" ? ev.payload?.show || ev.kind === "handout" : !isDmRef.current || tutRef.current;
        if (show && ev.payload?.handoutId) setHandoutQueue((q) => (q.includes(ev.payload.handoutId) ? q : [...q, ev.payload.handoutId]));
      }
      if (ev.kind === "roll") {
        setRolls([{ expr: ev.payload.label ?? ev.payload.expr, rolls: ev.payload.dice ?? ev.payload.rolls ?? [], total: ev.payload.total }]);
        setRecentRolls((r) => [...r, { text: ev.payload.text, mine: ev.payload.userId === meRef.current }].slice(-12));
      }
      if (ev.kind === "player_message" && ev.payload?.userId === meRef.current) return; // shown optimistically
      if (ev.kind === "assistant_message") {
        const sid = ev.payload?.streamId as string | undefined;
        if (sid) finishedStreams.current.add(sid);
        const i = httpAssistant.current.indexOf(ev.payload.text);
        if (i >= 0) {
          httpAssistant.current.splice(i, 1);
          return;
        }
        if (pending.current) sseAssistant.current.push(ev.payload.text);
        const it = toItem(ev);
        // The finished reply takes the live (typing) bubble's place.
        if (it) setItems((prev) => replaceStream(prev, sid, it));
        return;
      }
      const it = toItem(ev);
      if (it) setItems((prev) => appendItem(prev, it));
    },
    onStream: (m) => {
      if (m.sessionId !== sessionId || finishedStreams.current.has(m.streamId)) return;
      taRef.current.handleStream(m);
      const id = `stream:${m.streamId}`;
      if (m.phase === "delta" || m.phase === "status") {
        setItems((prev) => {
          const i = prev.findIndex((x) => x.id === id);
          // A status line ("The DM is rolling…") shows until narration arrives; text replaces it.
          const it: ChatItem = m.phase === "status" ? { role: "assistant", text: "", id, streaming: true, status: m.text } : { role: "assistant", text: m.text, id, streaming: true };
          if (i < 0) return [...prev, it];
          const next = prev.slice();
          next[i] = it;
          return next;
        });
      } else {
        // reset (a tool round) or done without a final reply (error): drop the live bubble.
        setItems((prev) => prev.filter((x) => x.id !== id));
        if (m.phase === "done") finishedStreams.current.add(m.streamId);
      }
    },
    onCharacter: () => {
      void syncMine();
      economyBus.poke();
    },
    onReaction: (msg) => {
      if (msg?.prompt) {
        if (!msg.prompt.userId || msg.prompt.userId === meRef.current) setReactionAsk(msg.prompt);
      } else setReactionAsk((r) => (r && r.id === msg?.closedId ? null : r));
    },
    onAim: (msg) => aimBus.emit(msg?.tokenId ?? msg?.aim?.tokenId ?? null, msg?.aim ?? null),
    onFx: (msg) => {
      const fx = Array.isArray(msg?.fx) ? msg.fx : [];
      fxBus.emit(fx);
      taRef.current.handleFx(fx);
    },
    onSimultaneous: (msg) => {
      setSimState(msg?.state ?? null);
      setSimIntents(msg?.state?.intents ?? []);
      setSimPhase(msg?.state?.phase ?? "idle");
      if (msg?.state?.combatId) setSimCombatId(msg.state.combatId);
    },
    onCombat: (state) => {
      setCombat(state);
      rulingBus.emit({ kind: "combat", payload: {} }); // a pending card's "action left?" can change with the turn
      if (tutRef.current) setTablePoke((n) => n + 1);
    },
    onBattlemap: () => setMapVersion((v) => v + 1),
    onScene: ({ scene: s, pending: p }) => {
      setScene(s);
      setScenePending(Boolean(p));
      setSceneVersion((v) => v + 1);
    },
    onMoment: (m) => {
      // Phones only show cards about their own character (plus NPC name cards); the table and full view show all.
      if (view === "player" && m.kind !== "npc-intro" && m.characterId !== characterRef.current?.id) return;
      if (m.kind === "crit" || m.kind === "fumble") diceBus.afterLanding(() => setMoments((prev) => pushMoment(prev, m)));
      else setMoments((prev) => pushMoment(prev, m));
    },
    onCodex: () => journal.poke(),
    onRecap: ({ sessionId: sid, recap: r, draft, play, edited }) => {
      if (sid !== sessionId) return;
      if (draft) {
        // Draft ready for review: only the DM can fetch it; players see nothing yet.
        if (isDm) api<{ recap: RecapView | null }>(`/api/sessions/${sid}/recap`).then((x) => x.recap && setRecap(x.recap)).catch(() => {});
        return;
      }
      if (!r) return;
      setRecap(r);
      if (view !== "player" && (play || !edited)) playRecap(r, true);
    },
    onSession: ({ sessionId: sid }) => {
      if (!sid || sid === sessionId) return;
      seenIds.current = new Set();
      setItems([]);
      setRecentRolls([]);
      setEvents([]);
      setSessionId(sid);
      void loadTranscript(sid);
      void refreshEvents(sid);
    },
    onResync: () => {
      void journal.refresh();
      if (!sessionId) return;
      void loadTranscript(sessionId);
      void refreshEvents(sessionId);
      void syncMine();
      setMapVersion((v) => v + 1);
    },
  });
  const live = streamStatus === "live";
  // DM override: AI turns that changed the world, keyed by their story message.
  const aiLog = useAiLog(campaign.id, isDm);
  const assistantExtra = isDm
    ? (item: { id?: string }) =>
        item.id ? <OverrideControls entry={aiLog.byEvent.get(item.id)} onUndo={(id) => void aiLog.undo(id)} onOverrule={(id, t) => void aiLog.overrule(id, t)} /> : null
    : undefined;

  const openingLine = useMemo(() => {
    if (isDm && campaign?.dmMode === "human_copilot") {
      return "Narrate to the table… What the players see next is up to you.";
    }
    const theme = campaign?.themeId ?? "parchment-candles";
    if (theme === "futuristic-space") {
      return "Hull lights hum. The airlock seals with a soft click — your first move writes the log.";
    }
    if (theme === "cosmic-horror") {
      return "The stars feel too close. Something waits beyond the lantern’s edge.";
    }
    return "Candle-smoke curls above the map. The room leans in for your opening move.";
  }, [campaign?.themeId, campaign?.dmMode, isDm]);

  const chips = useMemo(
    () =>
      chipsFromDocs(
        campaign?.dmDocs?.outlineMarkdown ?? campaign?.outlineMarkdown,
        campaign?.dmDocs?.bibleMarkdown ?? campaign?.bibleMarkdown,
        Boolean(recap),
      ),
    [campaign, recap],
  );

  function onPortraitUploaded(sheet: any) {
    setCharacter((ch: any) => (ch ? { ...ch, sheet } : ch));
    setParty((prev) => prev.map((p) => (character && p.id === character.id ? { ...p, sheet } : p)));
  }

  // Casts/rests are logged server-side and arrive over the live stream; only mirror locally when offline.
  function onTableEvent(text: string) {
    if (!live) setItems((prev) => appendItem(prev, { role: "table", text }));
    if (sessionId && !live) refreshEvents(sessionId);
  }
  async function onSheetChanged() {
    await syncMine();
  }

  async function onSend(text: string, opts?: { retry?: boolean }) {
    if (!sessionId) return;
    setBusy(true);
    setError("");
    pending.current = true;
    sseAssistant.current = [];
    if (opts?.retry) {
      setItems((prev) => prev.map((it) => (it.role === "player" && it.undelivered && it.text === text ? { ...it, undelivered: false } : it)));
    } else {
      setItems((prev) => appendItem(prev, { role: "player", text, mine: true }));
    }
    try {
      const out = await api<{ assistantText: string; toolTraces: any[]; segments?: any[]; sources?: any[]; eventId?: string; streamId?: string; held?: boolean; proposed?: boolean; waitingOn?: { characterName: string }[] }>(`/api/sessions/${sessionId}/chat`, {
        method: "POST",
        body: JSON.stringify({ message: text }),
      });
      if (out.held) {
        // Phase 2.2: someone's roll is pending — the action plays right after it resolves.
        if (!live) setItems((prev) => appendItem(prev, { role: "table", text: `Waiting on ${[...new Set((out.waitingOn ?? []).map((w) => w.characterName))].join(" and ") || "a pending roll"} — your action plays as soon as it resolves.` }));
        return;
      }
      if ((out as any).proposed) {
        if (!live) setItems((prev) => appendItem(prev, { role: "table", text: COPILOT_PENDING_HINT }));
        return;
      }
      const i = sseAssistant.current.indexOf(out.assistantText);
      if (i >= 0) sseAssistant.current.splice(i, 1);
      else if (!out.assistantText) {
        // Scripted replies (tutorial) arrive over the live stream as their own events.
      } else {
        if (live) httpAssistant.current.push(out.assistantText);
        if (out.streamId) finishedStreams.current.add(out.streamId);
        const it: ChatItem = { role: "assistant", text: out.assistantText, segments: out.segments, sources: out.sources, ...(out.eventId ? { id: out.eventId } : {}) };
        setItems((prev) => replaceStream(prev, out.streamId, it));
        if (!live) ta.handleEvent({ kind: "assistant_message", payload: { text: out.assistantText, segments: out.segments } });
      }
      const nextRolls: RollView[] = [];
      for (const t of out.toolTraces ?? []) {
        if (t.name === "roll_dice" && t.result?.ok) nextRolls.push(t.result.data);
      }
      if (nextRolls.length) setRolls(nextRolls);
      await syncMine();
      if (!live) await refreshEvents(sessionId);
    } catch (e: any) {
      setItems((prev) => {
        const next = prev.slice();
        for (let i = next.length - 1; i >= 0; i--) {
          const it = next[i];
          if (it.role === "player" && it.mine !== false && it.text === text) {
            next[i] = { ...it, undelivered: true };
            break;
          }
        }
        return next;
      });
      const offline = looksLikeOfflineLlm(e) || llmOk === false;
      setError(offline ? LLM_OFFLINE_MESSAGE : (e.message || "Could not send that action."));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function retryOffline() {
    const ok = await refreshLlm();
    if (!ok) {
      setError(LLM_OFFLINE_MESSAGE);
      return;
    }
    setError("");
    const failed = [...items].reverse().find((it) => it.role === "player" && it.undelivered);
    if (failed && failed.role === "player") await onSend(failed.text, { retry: true });
  }

  async function onRoll(r: RollRequest): Promise<RollResult | null> {
    if (!sessionId) return null;
    try {
      const out = await api<RollResult>(`/api/sessions/${sessionId}/roll`, {
        method: "POST",
        body: JSON.stringify({ ...r, characterId: r.kind === "dice" ? characterRef.current?.id : characterRef.current?.id }),
      });
      if (out.secret && !out.roll) {
        if (!live) setItems((prev) => appendItem(prev, { role: "table", text: out.text }));
        return out;
      }
      if (!out.roll) return out;
      setRolls([{ expr: out.roll.expr, rolls: out.roll.dice, total: out.roll.total }]);
      if (!live) {
        const t = throwFromRoll((out as any).event?.id ?? `local-${Date.now()}`, { ...out.roll, label: (out as any).event?.payload?.label });
        if (t) diceBus.throw(t);
        setItems((prev) => appendItem(prev, { role: "table", text: out.text }));
        setRecentRolls((x) => [...x, { text: out.text, mine: true }].slice(-12));
        ta.handleEvent({ kind: "roll", payload: out.roll });
      }
      return out;
    } catch (e: any) {
      setError(e.message);
      return null;
    }
  }

  async function onHp(amount: number, kind: "damage" | "heal") {
    if (!character) return;
    const out = await api<{ sheet: any; text: string }>(`/api/characters/${character.id}/hp-adjust`, {
      method: "POST",
      body: JSON.stringify({ amount, kind, sessionId }),
    });
    setCharacter({ ...character, sheet: out.sheet });
    if (!live) setItems((prev) => appendItem(prev, { role: "table", text: out.text }));
  }

  async function onDamage(delta: number) {
    if (!character) return;
    await onHp(Math.abs(delta), delta < 0 ? "damage" : "heal");
    await refreshParty();
  }

  async function onGive(slug: string, qty: number) {
    if (!character) return;
    const sheet = await api(`/api/characters/${character.id}/inventory`, {
      method: "POST",
      body: JSON.stringify({ action: "give", slug, qty, sessionId }),
    });
    setCharacter({ ...character, sheet });
    if (sessionId) await refreshEvents(sessionId);
  }

  async function onTake(slug: string, qty: number) {
    if (!character) return;
    const sheet = await api(`/api/characters/${character.id}/inventory`, {
      method: "POST",
      body: JSON.stringify({ action: "take", slug, qty, sessionId }),
    });
    setCharacter({ ...character, sheet });
    if (sessionId) await refreshEvents(sessionId);
  }

  async function onGold(delta: CoinDelta) {
    if (!character) return;
    const sheet = await api(`/api/characters/${character.id}/gold`, {
      method: "POST",
      body: JSON.stringify(typeof delta === "number" ? { delta, sessionId } : { coins: delta, sessionId }),
    });
    setCharacter({ ...character, sheet });
    if (sessionId) await refreshEvents(sessionId);
  }

  async function startNextSession() {
    if (!window.confirm("Wrap up this session and start the next one? Everyone's screens switch, and a 'Previously on…' recap is prepared.")) return;
    try {
      const next = await api<{ id: string }>(`/api/campaigns/${campaign.id}/sessions/next`, { method: "POST", body: "{}" });
      if (next.id !== sessionId) {
        seenIds.current = new Set();
        setItems([]);
        setEvents([]);
        setSessionId(next.id);
        await loadTranscript(next.id);
      }
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function dmRefresh() {
    await syncMine();
    if (sessionId) await refreshEvents(sessionId);
  }

  const canLevel = Boolean(character && !needsCharacter && (character.ownerUserId === me?.id || isDm));
  const pendingLevels = canLevel ? Number(character?.sheet?.pendingLevels ?? 0) : 0;
  const levelBanner = pendingLevels > 0 ? <LevelUpBanner pending={pendingLevels} level={Number(character.sheet.level ?? 1)} onOpen={() => setLevelUpOpen(true)} /> : null;
  const economyBanner =
    character && !needsCharacter && sessionId ? (
      <EconomyHub variant="banner" campaignId={campaign.id} character={character} sessionId={sessionId} isDm={false} />
    ) : null;
  const growthBanner =
    levelBanner || economyBanner ? (
      <>
        {levelBanner}
        {economyBanner}
      </>
    ) : null;
  const levelUpWizard =
    canLevel && character ? (
      <LevelUpWizard
        open={levelUpOpen}
        onClose={() => setLevelUpOpen(false)}
        characterId={character.id}
        catalogId={campaign.catalogId}
        sessionId={sessionId}
        onDone={() => void syncMine()}
      />
    ) : null;

  const onPicked = async (ch: any) => {
    setNeedsCharacter(false);
    setCharacter(ch);
    await refreshParty();
  };
  const caster = Boolean(character?.id) && hasSpellbook(character?.sheet);
  const tutorialCard = (variant: "phone" | "full") =>
    tut.isTutorial && character && !needsCharacter ? <TutorialCard tut={tut} variant={variant} caster={caster} userId={me?.id ?? null} onNav={variant === "phone" ? navTo : undefined} /> : null;
  const builder = needsCharacter && tut.isTutorial ? (
    <div className="tutorial-hero-pick" data-testid="tutorial-hero-pick">
      <PregenPicker tut={tut} onPicked={onPicked} />
    </div>
  ) : needsCharacter ? (
    <div className="stack-gap" id="create-your-character">
      <CharacterBuilder
        campaignId={campaign.id}
        catalogId={campaign.catalogId}
        sessionId={sessionId}
        isDm={isDm}
        onCreated={async (ch) => {
          setNeedsCharacter(false);
          setCharacter(ch);
          await refreshParty();
        }}
      />
      <button type="button" className="secondary" onClick={quickStartHero}>
        Quick start: level 1 Fighter
      </button>
      <CharacterImport
        campaignId={campaign.id}
        onCreated={async (ch) => {
          setNeedsCharacter(false);
          setCharacter(ch);
          await refreshParty();
        }}
      />
    </div>
  ) : null;

  if (view === "player") {
    return (
      <>
        <PlaytestBar sessionId={sessionId} isDm={isDm} surface="player" />
        {(llmOk === false || error === LLM_OFFLINE_MESSAGE) && (
          <div className="tf-status-seal llm-offline-banner ps-error" role="status" data-testid="llm-offline-banner">
            <p>{LLM_OFFLINE_MESSAGE}</p>
            <button type="button" className="btn-ghost" onClick={() => void retryOffline()}>Retry</button>
          </div>
        )}
        {error && error !== LLM_OFFLINE_MESSAGE && <p className="error ps-error">{error}</p>}
        {reactionAsk && <div className="tactical-react-dock"><ReactionPrompt reaction={reactionAsk.reaction} trigger={reactionAsk.text} secondsLeft={Math.max(0, Math.round((reactionAsk.expiresAt - Date.now()) / 1000))} onUse={() => answerReaction(true)} onSkip={() => answerReaction(false)} onAlways={() => answerReaction(true, true)} /></div>}
        <PlayerScreen
          campaign={campaign}
          character={needsCharacter ? null : character}
          dm={
            isDm && (!character || character.ownerUserId !== me?.id)
              ? {
                  name: me?.displayName ?? "DM",
                  party: party.filter((c: any) => c.ownerUserId !== me?.id || c.id === character?.id),
                  onPickCharacter: (id: string) => {
                    const c = party.find((x: any) => x.id === id);
                    if (c) {
                      setCharacter(c);
                      setNeedsCharacter(false);
                    }
                  },
                }
              : null
          }
          sessionId={sessionId}
          items={items}
          busy={busy}
          onSend={onSend}
          onRetry={(t) => void onSend(t, { retry: true })}
          onRoll={onRoll}
          onHp={onHp}
          catalogItems={catalogItems}
          onGive={onGive}
          onTake={onTake}
          onGold={onGold}
          onTableEvent={onTableEvent}
          onSheetChanged={onSheetChanged}
          recentRolls={recentRolls}
          streamStatus={streamStatus}
          view={view}
          onView={setView}
          isDm={isDm}
          modeLine={tut.isTutorial ? (tut.view?.state.narrator === "ai" ? "Guided tutorial (AI narrator) · uses 2024 rules" : "Guided tutorial (scripted) · uses 2024 rules") : undefined}
          builder={builder}
          growth={
            <>
              {growthBanner}
              {levelUpWizard}
            </>
          }
          openingLine={openingLine}
          chips={chips}
          scene={scene}
          scenePending={scenePending}
          sound={<AudioPanel ta={ta} variant="phone" />}
          soundButton={<PlayerSoundButton ta={ta} />}
          talk={(onText) => <PushToTalk compact sttActive={ta.status?.stt.active ?? null} onText={onText} />}
          mapFocus={mapFocus}
          stage={stage}
          partyRail={stage ? <PartyRail party={party} myId={character?.id ?? null} currentIds={currentPartyIds(party, combat)} /> : null}
          combatLog={stage ? <CombatLog events={events} isDm={isDm} /> : null}
          map={
            bm.map ? (
              <BattleMapView
                map={bm.map}
                isDm={bm.isDm}
                meUserId={me?.id ?? null}
                variant={stage ? "full" : "phone"}
                inCombat={Boolean(combat && combat.status === "active") || bm.inCombat}
                combat={combat}
                intents={simIntents}
              planningMode={simPhase === "planning"}
              combatId={simCombatId || combat?.id}
              onPlanPath={onPlanPath}
                catalogId={campaign.catalogId}
                onMap={bm.apply}
                templateRequest={templateReq}
                onTemplateConsumed={() => setTemplateReq(null)}
              />
            ) : null
          }
          journal={<JournalPanel campaignId={campaign.id} sessionId={sessionId} variant="phone" recap={recap} onRecapChange={setRecap} canonVersion={events.length} />}
          xcard={<XCardButton campaignId={campaign.id} />}
          tableRules={
            <div className="stack-gap">
              <CombatLog events={events} isDm={isDm} variant="phone" />
              {campaign.dmMode === "human_copilot" ? (isDm ? <CompanionPanel sessionId={sessionId} /> : <CompanionPlayerBar sessionId={sessionId} />) : null}
              {isDm && <AskForRoll sessionId={sessionId} party={party.map((p: any) => ({ id: p.id, name: p.name }))} compact />}
              {isDm && <SpotlightMeter sessionId={sessionId} version={events.length >> 2} />}
              {isDm && <AiLogPanel campaignId={campaign.id} variant="phone" />}
              {isDm && <DmOverridePanel campaignId={campaign.id} sessionId={sessionId} characters={party.map((p: any) => ({ id: p.id, name: p.name }))} variant="phone" />}
              <SessionZeroPanel campaignId={campaign.id} variant="phone" />
            </div>
          }
          assistantExtra={assistantExtra}
          adventure={isDm && hasAdventure ? <AdventurePanel campaignId={campaign.id} sessionId={sessionId} version={sceneVersion} variant="phone" /> : undefined}
          rulings={sessionId ? <RulingDock sessionId={sessionId} meUserId={me?.id ?? null} isDm={isDm} variant="phone" /> : null}
          combatHud={
            simCombatId && simPhase !== "idle" && combat?.status === "active" && combat?.id === simCombatId ? (
              <SimCombatPanel
                variant="phone"
                combatId={simCombatId}
                campaignId={campaign.id}
                isDm={isDm}
                myCombatantId={character && character.ownerUserId === me?.id ? character.id : isDm ? null : character?.id ?? null}
                myName={character?.name ?? "Hero"}
                combat={combat}
                character={character}
                catalogId={campaign.catalogId}
                live={simState}
              />
            ) : combat?.status === "active" ? (
              <>
                <TurnOrderBar combat={combat} isDm={isDm} myId={character?.id ?? null} compact onChange={setCombat} />
                <StoryCombatStrip combat={combat} myId={character?.id ?? null} onMap={() => setTabRequest((r: any) => ({ tab: "map", n: (r?.n ?? 0) + 1 }))} />
              </>
            ) : null
          }
          storyTop={recap && recap.status !== "draft" && items.length < 3 ? <RecapCard recap={recap} compact /> : null}
          tutorial={tutorialCard("phone")}
          tabRequest={tabRequest}
          onTab={(t) => {
            if (t === "sheet" && tut.view?.state.step === "sheet") void tut.signal("sheet_opened");
          }}
          critNext={Boolean(tut.view?.state.step === "fight" && tut.view.state.fight?.awaiting === "damage" && tut.view.state.fight?.crit)}
        />
        <Dice3DLayer variant="phone" />
        <CinematicOverlay moments={moments} onDone={dropMoment} variant="phone" />
        <HandoutReveal campaignId={campaign.id} queue={handoutQueue} onDone={dropHandout} variant="phone" />
        <MediaLibraryHost
          campaignId={campaign.id}
          isDm={isDm}
          userId={me?.id ?? null}
          characters={party.map((p: any) => ({ id: p.id, name: p.name, ownerUserId: p.ownerUserId ?? null }))}
          onPortrait={onPortraitUploaded}
          onLibraryAudio={() => void ta.reloadLibraryBeds()}
          onMood={(mood) => void ta.setMood(mood as any)}
        />
      </>
    );
  }

  if (view === "table") {
    return (
      <>
        <PlaytestBar sessionId={sessionId} isDm={isDm} surface="table" />
        <TableScreen
          campaign={campaign}
          items={items}
          combat={combat}
          isDm={isDm}
          joinCode={joinCode ?? null}
          partyVersion={partyVersion}
          streamStatus={streamStatus}
          sceneSummary={sceneSummary}
          scene={scene}
          scenePending={scenePending}
          map={bm.map ? <BattleMapView map={bm.map} isDm={false} meUserId={null} variant="tv" onMap={bm.apply} inCombat={Boolean(combat && combat.status === "active") || bm.inCombat} combat={combat} intents={simIntents} /> : null}
          tutorial={tut.isTutorial ? <TutorialTv tut={tut} userId={me?.id ?? null} /> : null}
        />
        <Dice3DLayer variant="tv" />
        {!bm.map && <FxTicker variant="tv" />}
        {recapOpen && recap && <RecapOverlay recap={recap} onClose={closeRecap} variant="tv" />}
        <CinematicOverlay moments={moments} onDone={dropMoment} variant="tv" />
        <HandoutReveal campaignId={campaign.id} queue={handoutQueue} onDone={dropHandout} variant="table" markSeen={false} />
        <AudioDock ta={ta} />
        <button type="button" className="tv-exit secondary" onClick={() => setView(defaultTableView())}>
          Exit table screen
        </button>
      </>
    );
  }

  return (
    <div className={`layout table-layout${stage ? " table-stage" : ""}${settingsOpen ? " settings-open" : ""}`} data-layout={stage ? "stage" : "column"} data-dm-view={isDm && stage ? dmView : undefined} data-sidebar={sidebarTab} data-testid="table-shell">
      {isDm && stage && (
        <DmViewBar
          campaignName={campaign.name}
          subtitle={
            combat?.status === "active"
              ? `Round ${combat.round}${bm.map?.name ? ` · ${bm.map.name}` : ""}`
              : bm.map?.name ?? (scene as any)?.name ?? "The table"
          }
          view={dmView}
          onView={(v) => { setSettingsOpen(false); setDmView(v); }}
          joinCode={barCode}
          extra={
            <>
              {(dmView === "encounter" || dmView === "prep" || dmView === "story") && (
                <button
                  type="button"
                  className="dm-viewbar-tools"
                  data-testid="dm-view-tools"
                  aria-expanded={drawerOpen}
                  aria-controls="stage-drawer"
                  onClick={() => setDrawerOpen((o) => !o)}
                >
                  {drawerOpen ? "Hide tools" : "Tools"}
                </button>
              )}
              <button
                type="button"
                className="dm-viewbar-tools"
                data-testid="dm-open-settings"
                aria-pressed={settingsOpen}
                onClick={() => {
                  setSettingsOpen((o) => !o);
                  setSidebarTab("settings");
                  setDrawerOpen(true);
                }}
              >
                Settings
              </button>
              {isDm && <OpenTableButton campaignId={campaign.id} />}
            </>
          }
        />
      )}
      {isDm && stage && dmView === "battle" && (
        <DmBattleTop
          strips={
            <>
              {(bm.map?.timers ?? []).length > 0 && <MapTimerClock map={bm.map!} />}
              {(bm.map?.stages?.length ?? 0) > 0 && <DmStageBar map={bm.map!} onMap={bm.apply} />}
              <DmQuickSound ta={ta} />
              {bm.map && ((bm.map.triggers ?? []).some((tr) => tr.enabled !== false && (tr.when.type === "dm-button" || tr.when.type === "trap")) || (bm.map.triggerLog ?? []).length > 0) && (
                <DmTriggerBar map={bm.map} onMap={bm.apply} />
              )}
            </>
          }
          turnOrder={combat?.status === "active" ? <TurnOrderBar combat={combat} isDm={isDm} myId={character?.id ?? null} compact onChange={setCombat} /> : null}
        />
      )}
      {/* DM: the clock lives in the Battle header (and Preview); Build has its own Timers panel. */}
      {stage && (!isDm || dmView === "preview") && (bm.map?.timers ?? []).length > 0 && (isDm || (bm.map?.timers ?? []).some((t) => t.visible !== false)) && (
        <MapTimerClock map={bm.map!} />
      )}
      {isDm && stage && dmView === "preview" && (
        <DmPreviewStrip
          sending={previewSend}
          onSending={setPreviewSend}
          playerCount={new Set((bm.map?.tokens ?? []).filter((tok: any) => tok.kind === "pc" && tok.ownerUserId).map((tok: any) => tok.ownerUserId)).size}
          viewerLabel={previewSend ? "table screen" : undefined}
        />
      )}
      {isDm && stage && dmView === "encounter" && (
        <DmEncounterView
          campaignId={campaign.id}
          sessionId={sessionId}
          combat={combat}
          onCombat={setCombat}
          party={party}
        />
      )}
      {isDm && stage && dmView === "prep" && (
        <DmPrepView
          notes={<DmPrepKit campaignId={campaign.id} sessionId={sessionId} />}
          people={<DmPrepPeople campaignId={campaign.id} />}
          loot={<DmPrepLoot campaignId={campaign.id} />}
          extra={hasAdventure ? <AdventurePanel campaignId={campaign.id} sessionId={sessionId} version={sceneVersion} /> : <ScenePanel campaignId={campaign.id} sessionId={sessionId} scene={scene} pending={scenePending} version={sceneVersion} />}
        />
      )}
      {isDm && stage && dmView === "build" && (
        <DmBuildView
          campaignId={campaign.id}
          activeMap={bm.map}
          onActiveMap={bm.apply}
          sceneUrl={scene?.url ?? null}
          meUserId={me?.id ?? null}
        />
      )}
      {isDm && stage && dmView === "story" && (
        <DmStoryView
          narration={
            <ChatPanel
              items={items}
              onSend={onSend}
              onRetry={(txt) => void onSend(txt, { retry: true })}
              busy={busy}
              openingLine={openingLine}
              suggestionChips={chips}
              draft={draft}
              onDraftChange={setDraft}
              dock={sessionId ? <RulingDock sessionId={sessionId} meUserId={me?.id ?? null} isDm={isDm} /> : null}
              assistantExtra={assistantExtra}
              composerLocked={needsCharacter ? "Make your hero first, then the table can start." : undefined}
            />
          }
          journal={
            <JournalPanel
              campaignId={campaign.id}
              sessionId={sessionId}
              recap={recap}
              onRecapChange={setRecap}
              canonVersion={events.length}
              voices={npcVoices}
              onReplayRecap={recap ? () => playRecap(recap, true) : undefined}
              onNewSession={startNextSession}
            />
          }
          compose={
            <>
              <VoiceControls ta={ta} prefs={voicePrefs} onChange={setVoicePrefs} />
              <PushToTalk compact sttActive={ta.status?.stt.active ?? null} onText={(txt) => setDraft((d) => (d ? `${d} ${txt}` : txt))} />
            </>
          }
        />
      )}
      {stage && isDm && dmView === "battle" && !bm.map && !settingsOpen && (
        <TableStartCard
          campaignId={campaign.id}
          joinCode={barCode}
          needsCharacter={needsCharacter}
          onCreateHero={() => {
            setSettingsOpen(false);
            setSidebarTab("prep");
            setDrawerOpen(true);
            requestAnimationFrame(() => document.getElementById("create-your-character")?.scrollIntoView({ behavior: "smooth", block: "start" }));
          }}
          onMap={bm.apply}
        />
      )}
      {stage && bm.map && mapShown && (
        <div className="bm-panel-shell stage-map" data-testid="stage-map">
          <BattleMapPanel
              intents={simIntents}
              planningMode={simPhase === "planning"}
              combatId={simCombatId || combat?.id}
              onPlanPath={onPlanPath}
              campaignId={campaign.id}
              catalogId={campaign.catalogId}
              map={bm.map}
              isDm={isDm}
              meUserId={me?.id ?? null}
              inCombat={Boolean(combat && combat.status === "active") || bm.inCombat}
              combat={combat}
              sceneUrl={scene?.url ?? null}
              onMap={bm.apply}
              templateRequest={templateReq}
              onTemplateConsumed={() => setTemplateReq(null)}
              forcedPreview={isDm && stage && dmView === "preview" ? "table" : undefined}
              hideHead={isDm && stage && (dmView === "battle" || dmView === "preview")}
            />
        </div>
      )}
      {stage && combat?.status === "active" && !(isDm && dmView === "battle") && (
        <div className="stage-init" data-testid="stage-init">
          <TurnOrderBar combat={combat} isDm={isDm} myId={character?.id ?? null} onChange={setCombat} />
        </div>
      )}
      {stage && (
        <button
          type="button"
          className="stage-drawer-toggle"
          data-testid="stage-drawer-toggle"
          aria-expanded={drawerOpen}
          aria-controls="stage-drawer"
          onClick={() => setDrawerOpen((o) => !o)}
        >
          {drawerOpen ? "Hide tools" : "Tools"}
        </button>
      )}
      <div className="stage-top">
      <PlaytestBar sessionId={sessionId} isDm={isDm} surface="full" />
      {reactionAsk && <div className="tactical-react-dock"><ReactionPrompt reaction={reactionAsk.reaction} trigger={reactionAsk.text} secondsLeft={Math.max(0, Math.round((reactionAsk.expiresAt - Date.now()) / 1000))} onUse={() => answerReaction(true)} onSkip={() => answerReaction(false)} onAlways={() => answerReaction(true, true)} /></div>}
      <div className="table-title-row">
        <div>
          <h1>{campaign.name}</h1>
          <p className="muted">
            {editionForCatalog(campaign.catalogId) === "2014" ? "D&D 2014 rules" : "D&D 2024 rules"}
            {" · "}
            {tut.isTutorial
              ? (tut.view?.state.narrator === "ai" ? "Guided tutorial (AI narrator) · uses 2024 rules" : "Guided tutorial (scripted) · uses 2024 rules")
              : (DM_MODE_LABELS[(campaign.dmMode as keyof typeof DM_MODE_LABELS)] ?? "AI DM")}
            {joinCode ? ` · Join code ${joinCode}` : ""}
            <span className={`live-dot ${streamStatus}`} title={live ? "Live: other screens update instantly" : "Reconnecting…"}>
              {live ? "Live" : "Reconnecting…"}
            </span>
          </p>
        </div>
        <ViewSwitcher view={view} onView={setView} isDm={isDm} />
        {isDm && <OpenTableButton campaignId={campaign.id} />}
        {(llmOk === false || error === LLM_OFFLINE_MESSAGE) && (
          <div className="tf-status-seal llm-offline-banner" role="status" data-testid="llm-offline-banner">
            <p>{LLM_OFFLINE_MESSAGE}</p>
            <button type="button" className="btn-ghost" onClick={() => void retryOffline()}>Retry</button>
          </div>
        )}
      </div>
      {error && error !== LLM_OFFLINE_MESSAGE && <p className="error">{error}</p>}
      </div>
      <div className="stage-rail" aria-hidden={!stage} data-testid="stage-rail">
        {stage && (
          <PartyRail
            party={party}
            myId={character?.id ?? null}
            currentIds={currentPartyIds(party, combat)}
          />
        )}
      </div>

      <div className="dice-strip stage-hotbar" aria-label="Dice tray">
        <span className="label">Dice</span>
        {[
          ["1d20", "d20"],
          ["2d6", "2d6"],
          ["1d20+5", "d20+5"],
          ["1d8+3", "1d8+3"],
        ].map(([expr, label]) => (
          <button key={expr} type="button" className="secondary" onClick={() => onRoll({ kind: "dice", expr })} title={`Roll ${expr}`}>
            {label}
          </button>
        ))}
        <DiceOverlay rolls={rolls} />
        <QuickRollToggle compact />
      </div>

      <div className={`row table-main${stage ? " stage-drawer" : ""}${stage && !drawerOpen ? " is-collapsed" : ""}`} id="stage-drawer" ref={mainRef}>
        <div className={`col table-chat-col${scene ? " has-scene" : ""}${bm.map ? " has-map" : ""}${bm.map && !mapOpen ? " map-collapsed" : ""}${combat?.status === "active" ? " in-combat" : ""}`} style={{ flex: 2 }}>
          {!stage && combat?.status === "active" && <TurnOrderBar combat={combat} isDm={isDm} myId={character?.id ?? null} onChange={setCombat} />}
          {scene && !bm.map && <SceneBackdrop scene={scene} pending={scenePending} variant="full" caption />}
          {!stage && bm.map && (
            <div className="bm-panel-shell">
              <div className="bm-collapse-row">
                <button type="button" className="secondary" onClick={toggleMap} aria-expanded={mapShown} data-testid="toggle-map">
                  {mapShown ? "Hide map" : `Show map${bm.map.name ? ` · ${bm.map.name}` : ""}`}
                </button>
              </div>
              {mapShown && (
            <BattleMapPanel
              intents={simIntents}
              planningMode={simPhase === "planning"}
              combatId={simCombatId || combat?.id}
              onPlanPath={onPlanPath}
              campaignId={campaign.id}
              catalogId={campaign.catalogId}
              map={bm.map}
              isDm={isDm}
              meUserId={me?.id ?? null}
              inCombat={Boolean(combat && combat.status === "active") || bm.inCombat}
              combat={combat}
              sceneUrl={scene?.url ?? null}
              onMap={bm.apply}
              templateRequest={templateReq}
              onTemplateConsumed={() => setTemplateReq(null)}
              forcedPreview={isDm && stage && dmView === "preview" ? "table" : undefined}
              hideHead={isDm && stage && (dmView === "battle" || dmView === "preview")}
            />
              )}
            </div>
          )}
          {tut.isTutorial && needsCharacter && builder}
          <ChatPanel
            items={items}
            onSend={onSend}
            onRetry={(t) => void onSend(t, { retry: true })}
            busy={busy}
            openingLine={openingLine}
            suggestionChips={chips}
            draft={draft}
            onDraftChange={setDraft}
            dock={sessionId ? <RulingDock sessionId={sessionId} meUserId={me?.id ?? null} isDm={isDm} /> : null}
            assistantExtra={assistantExtra}
            composerLocked={needsCharacter ? (tut.isTutorial ? "Make your hero first, or pick a ready-made one above. Then the table can start." : "Make your hero first, or pick a ready-made one in the sidebar. Then tell the table what you do.") : undefined}
            toolbar={
              sessionId && !needsCharacter ? (
                <div className="chat-tools">
                  <StuckBar sessionId={sessionId} characterId={character?.id ?? null} onPick={setDraft} />
                  <PushToTalk compact sttActive={ta.status?.stt.active ?? null} onText={(t) => setDraft((d) => (d ? `${d} ${t}` : t))} />
                  <NewPlayerToggle compact />
                </div>
              ) : null
            }
          />
        </div>
        <div className="col stack-gap dm-war-table">
          {isDm && shouldShowGetStarted({ needsCharacter, hasGuests: party.some((p: any) => p.ownerUserId && p.ownerUserId !== me?.id), dismissed: getStartedDismissed }) && (
            <GetStartedCard
              joinCode={joinCode ?? null}
              needsCharacter={needsCharacter}
              hasGuests={party.some((p: any) => p.ownerUserId && p.ownerUserId !== me?.id)}
              onDismiss={() => setGetStartedDismissed(true)}
              onCreateHero={() => {
                setSidebarTab("prep");
                requestAnimationFrame(() => document.getElementById("create-your-character")?.scrollIntoView({ behavior: "smooth", block: "start" }));
              }}
            />
          )}
          {combat?.status === "active" && (
            <div className="sidebar-combat" data-testid="sidebar-combat">
              <CombatPanel sessionId={sessionId} character={character} live={combat} isDm={isDm} movement={movementOf(bm.map)} campaignId={campaign.id} catalogId={campaign.catalogId} simState={simState} />
              <CombatLog events={events} isDm={isDm} />
            </div>
          )}
          {isDm && (
            <div className="dm-sidebar-tabs" role="tablist" aria-label="Dungeon Master tools" data-testid="dm-sidebar-tabs">
              {DM_SIDEBAR_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={sidebarTab === t.id}
                  data-testid={`dm-tab-${t.id}`}
                  onClick={() => setSidebarTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
          {(!isDm || sidebarTab === "play") && (
            <div className="dm-tab-panel" role={isDm ? "tabpanel" : undefined} data-testid="dm-panel-play">
              {tutorialCard("full")}
              {isDm && campaign.dmMode === "human_copilot" && <CopilotQueue sessionId={sessionId} />}
              {isDm && campaign.dmMode === "human_copilot" && <CompanionPanel sessionId={sessionId} />}
              {!isDm && campaign.dmMode === "human_copilot" && <CompanionPlayerBar sessionId={sessionId} />}
              {isDm && <JoinCard campaignId={campaign.id} isDm={isDm} joinCode={joinCode} />}
              {character && !needsCharacter && <CharacterTools isDm={isDm} character={character} sessionId={sessionId} catalogItems={catalogItems} onSheet={(sheet) => setCharacter((c: any) => (c ? { ...c, sheet } : c))} />}
              {isDm && <AskForRoll sessionId={sessionId} party={party.map((p: any) => ({ id: p.id, name: p.name }))} />}
              {isDm && <SpotlightMeter sessionId={sessionId} version={events.length >> 2} />}
              <PlayerTabs
                character={character}
                events={events}
                catalogItems={catalogItems}
                onDamage={onDamage}
                onGive={onGive}
                onTake={onTake}
                onGold={onGold}
                campaignId={campaign.id}
                isDm={isDm}
                onPortraitUploaded={onPortraitUploaded}
                sessionId={sessionId}
                onTableEvent={onTableEvent}
                onSheetChanged={onSheetChanged}
              />
              {isDm && (
                <DmPartyPanel
                  isDm={isDm}
                  campaignId={campaign.id}
                  sessionId={sessionId}
                  characters={party}
                  catalogItems={catalogItems}
                  catalogConditions={catalogConditions}
                  onRefresh={dmRefresh}
                  onRoll={(roll) => setRolls([roll])}
                />
              )}
              {combat?.status !== "active" && <CombatPanel sessionId={sessionId} character={character} live={combat} isDm={isDm} movement={movementOf(bm.map)} campaignId={campaign.id} catalogId={campaign.catalogId} simState={simState} />}
              {combat?.status !== "active" && <CombatLog events={events} isDm={isDm} />}
            </div>
          )}
          {(!isDm || sidebarTab === "prep") && (
            <div className="dm-tab-panel" role={isDm ? "tabpanel" : undefined} data-testid="dm-panel-prep">
              {isDm && <DmPrepKit campaignId={campaign.id} sessionId={sessionId} />}
              {isDm && <AdventurePanel campaignId={campaign.id} sessionId={sessionId} version={sceneVersion} />}
              <JournalPanel campaignId={campaign.id} sessionId={sessionId} recap={recap} onRecapChange={setRecap} canonVersion={events.length} voices={isDm ? npcVoices : undefined} onReplayRecap={recap ? () => playRecap(recap, true) : undefined} onNewSession={isDm ? startNextSession : undefined} />
              {!(tut.isTutorial && needsCharacter) && builder}
              {growthBanner}
              {levelUpWizard}
              <CharacterSrdPanel character={character} />
            </div>
          )}
          {(!isDm || sidebarTab === "art") && (
            <div className="dm-tab-panel" role={isDm ? "tabpanel" : undefined} data-testid="dm-panel-art">
              {isDm && <ScenePanel campaignId={campaign.id} sessionId={sessionId} scene={scene} pending={scenePending} version={sceneVersion} />}
              {isDm && <ImageSettingsPanel campaignId={campaign.id} />}
              {isDm && <LookaheadPanel campaignId={campaign.id} />}
              {isDm && <ArtLibraryPanel campaignId={campaign.id} sessionId={sessionId} />}
              {isDm && <TablePlayPanel campaignId={campaign.id} />}
              <AudioPanel ta={ta} variant="full" />
              {isDm && <NpcVoicePanel ta={ta} />}
              <VoiceControls ta={ta} prefs={voicePrefs} onChange={setVoicePrefs} />
              {!bm.map && (
                <BattleMapPanel
              intents={simIntents}
              planningMode={simPhase === "planning"}
              combatId={simCombatId || combat?.id}
              onPlanPath={onPlanPath}
              campaignId={campaign.id}
              catalogId={campaign.catalogId}
              map={bm.map}
              isDm={isDm}
              meUserId={me?.id ?? null}
              inCombat={Boolean(combat && combat.status === "active") || bm.inCombat}
              combat={combat}
              sceneUrl={scene?.url ?? null}
              onMap={bm.apply}
              templateRequest={templateReq}
              onTemplateConsumed={() => setTemplateReq(null)}
              forcedPreview={isDm && stage && dmView === "preview" ? "table" : undefined}
              hideHead={isDm && stage && (dmView === "battle" || dmView === "preview")}
              fallback={<MapStub mapMode={campaign.mapMode ?? "theater"} />}
            />
              )}
            </div>
          )}
          {(!isDm || sidebarTab === "settings") && (
            <div className="dm-tab-panel" role={isDm ? "tabpanel" : undefined} data-testid="dm-panel-settings">
              {isDm && <AiModelSettingsPanel />}
              {isDm && <AiLogPanel campaignId={campaign.id} />}
              {isDm && <DmOverridePanel campaignId={campaign.id} sessionId={sessionId} characters={party.map((p: any) => ({ id: p.id, name: p.name }))} />}
              <SessionZeroPanel campaignId={campaign.id} />
              <RulesLookupPanel catalogId={campaign.catalogId} />
            </div>
          )}
        </div>
      </div>
      {me && !isDm && <p className="muted" style={{ fontSize: "0.8rem" }}>Signed in as {me.displayName}</p>}
      <Dice3DLayer variant="full" />
      {recapOpen && recap && <RecapOverlay recap={recap} onClose={closeRecap} variant="full" />}
      <CinematicOverlay moments={moments} onDone={dropMoment} variant="full" />
      <HandoutReveal campaignId={campaign.id} queue={handoutQueue} onDone={dropHandout} variant="full" />
      <MediaLibraryHost
        campaignId={campaign.id}
        isDm={isDm}
        userId={me?.id ?? null}
        characters={party.map((p: any) => ({ id: p.id, name: p.name, ownerUserId: p.ownerUserId ?? null }))}
        onPortrait={onPortraitUploaded}
        onLibraryAudio={() => void ta.reloadLibraryBeds()}
        onMood={(mood) => void ta.setMood(mood as any)}
      />
    </div>
  );
}

function momentItem(m: { kind?: string; title?: string; line?: string; artUrl?: string; entryId?: string }, id: string): ChatItem {
  return { role: "table", text: momentText(m), id, art: m.artUrl, moment: m.kind ?? "moment", entryId: m.entryId };
}

/** Feet moved / speed per combatant, from the battle map's tokens (the tracker shows movement left). */
function movementOf(map: { tokens: { combatantId?: string | null; movedFt?: number; speedFt?: number }[] } | null | undefined): Record<string, { movedFt: number; speedFt: number }> | undefined {
  if (!map) return undefined;
  const out: Record<string, { movedFt: number; speedFt: number }> = {};
  for (const t of map.tokens) if (t.combatantId && t.speedFt) out[t.combatantId] = { movedFt: t.movedFt ?? 0, speedFt: t.speedFt };
  return out;
}

/** Swap the live streaming bubble for the finished reply (in place), or append when nothing streamed. */
/** New log lines go above the live DM bubble (status or typing), which stays at the bottom until it finishes. */
function appendItem(items: ChatItem[], it: ChatItem): ChatItem[] {
  const live = items.findIndex((x) => x.role === "assistant" && x.streaming);
  if (live < 0) return [...items, it];
  return [...items.slice(0, live), it, ...items.slice(live)];
}

function replaceStream(items: ChatItem[], streamId: string | undefined, it: ChatItem): ChatItem[] {
  const i = streamId ? items.findIndex((x) => x.id === `stream:${streamId}`) : -1;
  if (i < 0) return [...items, it];
  const next = items.slice();
  next[i] = it;
  return next;
}
