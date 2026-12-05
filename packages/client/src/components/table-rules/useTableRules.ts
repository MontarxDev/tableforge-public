import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../api";
import { tableRulesBus, type RulesTopic } from "./tableRulesBus";
import type { AiPreset } from "@tableforge/shared";

export type Tone = "silly" | "heroic" | "gritty" | "grim";
export type RuleOfCool = "strict" | "balanced" | "generous";
export type TableRulesSettings = { tone: Tone; matureHumor: boolean; ruleOfCool: RuleOfCool; lines: string[]; veils: string[]; aiPreset: AiPreset; [k: string]: unknown };

function useTopic(topics: RulesTopic[], fn: () => void) {
  useEffect(() => tableRulesBus.subscribe((t) => topics.includes(t) && fn()), [fn]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function useSessionZero(campaignId: string) {
  const [settings, setSettings] = useState<TableRulesSettings | null>(null);
  const [xcard, setXcard] = useState(false);
  const [isDm, setIsDm] = useState(false);
  const [presets, setPresets] = useState<{ smart: string } | null>(null);
  const [err, setErr] = useState("");
  const refresh = useCallback(async () => {
    try {
      const r = await api<{ settings: TableRulesSettings; xcard: { active: boolean }; isDm: boolean }>(`/api/campaigns/${campaignId}/session-zero`);
      setSettings(r.settings);
      setXcard(r.xcard.active);
      setIsDm(r.isDm);
    } catch (e: any) {
      setErr(e.message);
    }
  }, [campaignId]);
  useEffect(() => {
    void refresh();
    api<{ presets: { smart: string } }>(`/api/llm/presets`).then((r) => setPresets(r.presets)).catch(() => {});
  }, [refresh]);
  useTopic(["safety"], refresh);
  const save = async (patch: Partial<TableRulesSettings>) => {
    setErr("");
    try {
      const r = await api<{ settings: TableRulesSettings }>(`/api/campaigns/${campaignId}/settings`, { method: "PUT", body: JSON.stringify(patch) });
      setSettings(r.settings);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  const addLimit = async (list: "lines" | "veils", value: string) => {
    setErr("");
    try {
      const r = await api<{ settings: TableRulesSettings }>(`/api/campaigns/${campaignId}/limits`, { method: "POST", body: JSON.stringify({ list, value }) });
      setSettings(r.settings);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  const removeLimit = async (list: "lines" | "veils", value: string) => {
    setErr("");
    try {
      const r = await api<{ settings: TableRulesSettings }>(`/api/campaigns/${campaignId}/limits`, { method: "DELETE", body: JSON.stringify({ list, value }) });
      setSettings(r.settings);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return { settings, xcard, isDm, presets, err, refresh, save, addLimit, removeLimit };
}

export type RepView = { id: string; kind: "faction" | "settlement" | "npc"; name: string; attitude: "hostile" | "indifferent" | "friendly"; wanted: number; wantedLabel: string; bountyGp: number; bountyReason: string; memories: string[]; score?: number; visibility?: "public" | "private"; notes?: string };
export type DeedView = { id: string; text: string; tags: string[]; notoriety: number; createdAt: string; visibility?: string; rumor?: string; witnesses?: string[]; source?: string };
export type ConsequencesView = {
  fame: { total: number; level: number; label: string };
  tags: string[];
  reputation: RepView[];
  deeds: DeedView[];
  rumors: { deedId: string; text: string }[];
  bounties: { id: string; name: string; wanted: number; wantedLabel: string; gp: number; reason: string }[];
};

export function useConsequences(campaignId: string) {
  const [view, setView] = useState<ConsequencesView | null>(null);
  const refresh = useCallback(async () => {
    try {
      setView(await api<ConsequencesView>(`/api/campaigns/${campaignId}/consequences`));
    } catch {
      /* not a member yet */
    }
  }, [campaignId]);
  useEffect(() => void refresh(), [refresh]);
  useTopic(["consequences", "override"], refresh);
  const call = async (path: string, method: string, body?: unknown) => {
    await api(`/api/campaigns/${campaignId}/consequences${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    await refresh();
  };
  return { view, refresh, call };
}

export type AiLogEntry = { id: string; source: string; title: string; summary: string[]; status: "applied" | "reverted" | "overruled"; overrule: string; eventId: string | null; createdAt: string };

export function useAiLog(campaignId: string, enabled: boolean) {
  const [entries, setEntries] = useState<AiLogEntry[]>([]);
  const [msg, setMsg] = useState("");
  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      setEntries((await api<{ entries: AiLogEntry[] }>(`/api/campaigns/${campaignId}/ai-log?limit=40`)).entries);
    } catch {
      /* DM only */
    }
  }, [campaignId, enabled]);
  useEffect(() => void refresh(), [refresh]);
  useTopic(["override"], refresh);
  const byEvent = useMemo(() => new Map(entries.filter((e) => e.eventId).map((e) => [e.eventId as string, e])), [entries]);
  const act = async (id: string, kind: "undo" | "overrule", body: Record<string, unknown> = {}): Promise<{ ok: boolean; conflicts?: number }> => {
    setMsg("");
    try {
      const r = await api<{ conflicts: unknown[] }>(`/api/campaigns/${campaignId}/ai-log/${id}/${kind}`, { method: "POST", body: JSON.stringify(body) });
      await refresh();
      if (r.conflicts?.length) {
        setMsg(`${r.conflicts.length} change(s) were edited since — left as they are.`);
        return { ok: true, conflicts: r.conflicts.length };
      }
      setMsg(kind === "undo" ? "Undone — the table has been told." : "Your ruling is canon now.");
      return { ok: true };
    } catch (e: any) {
      setMsg(e.message);
      return { ok: false };
    }
  };
  return { entries, byEvent, msg, refresh, undo: (id: string, force = false) => act(id, "undo", { force }), overrule: (id: string, text: string, revert = true) => act(id, "overrule", { text, revert }) };
}
