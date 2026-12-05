import { useCallback, useEffect, useState } from "react";
import type { BattleMap, TableDisplay } from "@tableforge/shared";
import { api, getToken } from "../api";
import { ThemeProvider } from "../components/ThemeProvider";
import { BattleMapView } from "../components/battlemap/BattleMap";
import { DualTableView } from "../components/table/DualTableView";
import { useJukebox } from "../components/play/TablePlayPanel";
import { useTableStream } from "../realtime";

/** /table/:campaignId — the TV window. It only renders the server whitelist. */
export function DualTablePage(props: { campaignId: string }) {
  useJukebox();
  const [snap, setSnap] = useState<TableDisplay | null>(null);
  const [map, setMap] = useState<BattleMap | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    const [display, bm] = await Promise.all([
      api<TableDisplay>(`/api/campaigns/${props.campaignId}/table-display`),
      api<{ map: BattleMap | null }>(`/api/campaigns/${props.campaignId}/battlemap?public=1`),
    ]);
    setSnap(display);
    setMap(bm.map ?? null);
  }, [props.campaignId]);
  useEffect(() => {
    if (!getToken()) {
      setErr("Sign in on this host, then open the table screen again.");
      return;
    }
    void load().catch((e: any) => setErr(e?.message ?? "Couldn't open the table"));
  }, [load]);
  const live = useTableStream(getToken() ? props.campaignId : null, {
    onCombat: () => void load().catch(() => {}),
    onBattlemap: () => void load().catch(() => {}),
    onCharacter: () => void load().catch(() => {}),
    onReveal: () => void load().catch(() => {}),
  }, { display: true });
  if (err) return <div className="dual-root"><p className="dual-empty">{err}</p></div>;
  if (!snap) return <div className="dual-root"><p className="dual-empty">Opening the table…</p></div>;
  return (
    <ThemeProvider initialThemeId="parchment-candles">
      <DualTableView
        campaignName={snap.campaign.name}
        live={live === "live"}
        party={snap.party}
        combat={snap.combat}
        reveal={snap.reveal}
        cards={snap.tableCards}
        map={map ? <BattleMapView map={map} isDm={false} meUserId={null} variant="tv" allowPing onMap={setMap} height="100%" /> : <p className="dual-empty">The map will appear here.</p>}
      />
    </ThemeProvider>
  );
}
