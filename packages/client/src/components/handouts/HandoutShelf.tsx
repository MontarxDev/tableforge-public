import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { HandoutCard } from "./HandoutCard";
import { HandoutReveal } from "./HandoutReveal";
import { handoutBus } from "./handoutBus";
import type { HandoutView } from "./types";
import "./handouts.css";

export function useHandouts(campaignId: string) {
  const [list, setList] = useState<HandoutView[]>([]);
  const [isDm, setIsDm] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(async () => {
    try {
      const r = await api<{ handouts: HandoutView[]; isDm: boolean }>(`/api/campaigns/${campaignId}/handouts`);
      setList(r.handouts);
      setIsDm(r.isDm);
    } catch {
      /* keep */
    } finally {
      setLoaded(true);
    }
  }, [campaignId]);
  useEffect(() => {
    void reload();
    return handoutBus.subscribe(() => void reload());
  }, [reload]);
  return { list, isDm, loaded, reload };
}

/** Journal → Handouts: everything this player has been given (DM: all, with table + delete controls). */
export function HandoutShelf(props: { campaignId: string; sessionId: string | null }) {
  const { list, isDm, loaded, reload } = useHandouts(props.campaignId);
  const [open, setOpen] = useState<string[]>([]);
  const act = async (path: string, init: RequestInit) => {
    await api(`/api/campaigns/${props.campaignId}/handouts/${path}`, init).catch(() => {});
    await reload();
  };
  if (!loaded) return <p className="jr-empty">Opening the satchel…</p>;
  if (!list.length) return <p className="jr-empty">No handouts yet. Letters, maps and keepsakes the DM gives you are kept here.</p>;
  return (
    <>
      <ul className="ho-shelf">
        {list.map((h) => (
          <li key={h.id} className={h.seen || isDm ? "" : "unseen"}>
            <button type="button" className="ho-shelf-card" onClick={() => setOpen([h.id])} aria-label={`Open ${h.title}`}>
              <HandoutCard h={h} size="mini" />
            </button>
            <div className="ho-shelf-meta">
              <small className="muted">
                {h.everyone ? "For everyone" : `For ${h.toNames.join(", ")}`}
                {h.shownOnTable ? " · on the table" : ""}
                {isDm && h.seenCount !== undefined ? ` · seen ${h.seenCount}` : ""}
              </small>
              {isDm && (
                <span className="ho-shelf-actions">
                  <button type="button" className="ghost" onClick={() => act(`${h.id}/table`, { method: "POST", body: JSON.stringify({ show: !h.shownOnTable, sessionId: props.sessionId }) })} title={h.shownOnTable ? "Stop showing on the table screen" : "Show on the shared table screen (everyone will see it)"}>
                    {h.shownOnTable ? "Hide from table" : "Show to table"}
                  </button>
                  <button type="button" className="ghost" onClick={() => window.confirm(`Delete "${h.title}"?`) && act(h.id, { method: "DELETE" })}>
                    Delete
                  </button>
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      <HandoutReveal campaignId={props.campaignId} queue={open} onDone={() => (setOpen([]), void reload())} markSeen={!isDm} />
    </>
  );
}
