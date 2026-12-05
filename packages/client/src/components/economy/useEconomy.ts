import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { economyBus } from "./economyBus";

export type ShopView = {
  /** Reputation with the keeper / settlement moves prices (or they refuse to trade). */
  reputation?: { note: string | null; refuse: boolean; mult: number } | null;
  settlement?: string | null;
  id: string;
  name: string;
  type: string;
  typeLabel: string;
  keeper: string;
  description: string;
  status: "open" | "closed";
  sellRate: number;
  priceMod: number;
  rarityMax: string | null;
  haggleDc?: number;
  haggled: { total: number; success: boolean } | null;
  stock: Array<{ slug: string; name: string; category: string; priceCp: number; listCp: number; qty: number | null; rarity?: string | null; service?: boolean; note?: string }>;
  offers: Array<{ slug: string; name: string; qty: number; offerCp: number | null; reason?: string }>;
};
export type LootView = {
  id: string;
  source: string;
  table: string;
  coins: Record<string, number>;
  status: "open" | "done";
  coinsSplit: boolean;
  createdAt: string;
  valueCp: number;
  recipients: string[];
  recipientsDetail: Array<{ id: string; name: string }>;
  items: Array<{ id: string; slug: string; name: string; category: string; qty: number; rarity?: string | null; valueCp?: number | null; magic?: boolean; artUrl: string; claims: string[]; claimNames: string[]; awardedTo: string | null; awardedName: string | null }>;
};

/** Open shops + loot piles for a campaign, refreshed on table events. */
export function useEconomy(campaignId: string | null | undefined, characterId: string | null | undefined, opts: { all?: boolean } = {}) {
  const [shops, setShops] = useState<ShopView[]>([]);
  const [loot, setLoot] = useState<LootView[]>([]);
  const alive = useRef(true);
  const reload = useCallback(async () => {
    if (!campaignId) return;
    const q = new URLSearchParams();
    if (characterId) q.set("characterId", characterId);
    if (opts.all) q.set("all", "1");
    try {
      const [s, l] = await Promise.all([
        api<{ shops: ShopView[] }>(`/api/campaigns/${campaignId}/shops?${q}`),
        api<{ loot: LootView[] }>(`/api/campaigns/${campaignId}/loot${opts.all ? "?all=1" : ""}`),
      ]);
      if (!alive.current) return;
      setShops(s.shops);
      setLoot(l.loot);
    } catch {
      /* offline: keep the last view */
    }
  }, [campaignId, characterId, opts.all]);
  useEffect(() => {
    alive.current = true;
    void reload();
    const off = economyBus.subscribe(() => void reload());
    return () => {
      alive.current = false;
      off();
    };
  }, [reload]);
  return { shops, loot, reload, setShops, setLoot };
}
