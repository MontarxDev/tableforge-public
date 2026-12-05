import { useCallback, useEffect, useRef, useState } from "react";
import type { BattleMap } from "@tableforge/shared";
import { api } from "../../api";

export type BattleMapState = { map: BattleMap | null; isDm: boolean; inCombat: boolean; loaded: boolean };

/**
 * Active battle map for a campaign, filtered by the server for this viewer (fog, hidden tokens,
 * exact HP). `version` comes from the live stream's `battlemap` events; each bump refetches.
 */
export function useBattleMap(campaignId: string, version: number, opts: { publicView?: boolean } = {}) {
  const [state, setState] = useState<BattleMapState>({ map: null, isDm: false, inCombat: false, loaded: false });
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const r = await api<{ map: BattleMap | null; isDm: boolean; inCombat: boolean }>(`/api/campaigns/${campaignId}/battlemap${opts.publicView ? "?public=1" : ""}`);
      if (mine === seq.current) setState({ map: r.map, isDm: r.isDm, inCombat: r.inCombat, loaded: true });
    } catch {
      if (mine === seq.current) setState((s) => ({ ...s, loaded: true }));
    }
  }, [campaignId, opts.publicView]);
  useEffect(() => {
    void refresh();
  }, [refresh, version]);
  /** Apply a map returned by a mutation right away (the SSE refetch follows). */
  const apply = useCallback((map: BattleMap | null) => {
    seq.current++;
    setState((s) => ({ ...s, map }));
  }, []);
  return { ...state, refresh, apply };
}
