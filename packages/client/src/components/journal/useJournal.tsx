import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CodexEntry, JournalNote, NpcFace } from "@tableforge/shared";
import { api } from "../../api";

export type JournalState = {
  entries: CodexEntry[];
  notes: JournalNote[];
  isDm: boolean;
  imageGen: boolean;
  settings?: { npcPortraits: boolean; maxNpcPortraitsPerSession: number };
  loaded: boolean;
  refresh: () => Promise<void>;
  /** Debounced refresh (SSE "codex changed"). */
  poke: () => void;
  faces: NpcFace[];
};

const EMPTY: JournalState = { entries: [], notes: [], isDm: false, imageGen: false, loaded: false, refresh: async () => {}, poke: () => {}, faces: [] };
const JournalContext = createContext<JournalState>(EMPTY);

/** Loads the campaign journal (players get the redacted view from the server). */
export function useJournalLoader(campaignId: string | null | undefined): JournalState {
  const [data, setData] = useState<Omit<JournalState, "refresh" | "poke" | "faces">>({ entries: [], notes: [], isDm: false, imageGen: false, loaded: false });
  const refresh = useCallback(async () => {
    if (!campaignId) return;
    try {
      const r = await api<any>(`/api/campaigns/${campaignId}/codex`);
      setData({ entries: r.entries ?? [], notes: r.notes ?? [], isDm: Boolean(r.isDm), imageGen: Boolean(r.imageGen), settings: r.settings, loaded: true });
    } catch {
      setData((d) => ({ ...d, loaded: true }));
    }
  }, [campaignId]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const timer = useRef<number | undefined>(undefined);
  const poke = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void refresh(), 200);
  }, [refresh]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const faces = useMemo<NpcFace[]>(
    () => data.entries.filter((e) => e.kind === "npc" && e.artUrl && !e.hidden).map((e) => ({ npcId: e.npc?.npcId ?? e.key, title: e.title, artUrl: e.artUrl, aliases: e.npc?.aliases })),
    [data.entries],
  );
  return { ...data, refresh, poke, faces };
}

export function JournalProvider(props: { campaignId: string; children: ReactNode }) {
  const state = useJournalLoader(props.campaignId);
  return <JournalContext.Provider value={state}>{props.children}</JournalContext.Provider>;
}

export function useJournal(): JournalState {
  return useContext(JournalContext);
}

/** Test helper: feed a prepared journal without hitting the host. */
export function JournalFixture(props: { value?: Partial<JournalState>; children: ReactNode }) {
  const value: JournalState = { ...EMPTY, loaded: true, ...props.value };
  return <JournalContext.Provider value={value}>{props.children}</JournalContext.Provider>;
}
