import { useState } from "react";
import { formatCp, formatPurse, purseCp } from "@tableforge/shared";
import { api } from "../../api";
import { CoinPurse } from "./CoinPurse";
import { economyBus } from "./economyBus";
import type { LootView } from "./useEconomy";
import "./economy.css";

/** A treasure pile: coins split evenly, items claimed by players (ties: d20 roll-off), DM can hand items out. */
export function LootCard(props: { campaignId: string; pile: LootView; characterId: string | null; isDm?: boolean; sessionId: string | null; party?: Array<{ id: string; name: string }>; onPile?: (p: LootView) => void }) {
  const p = props.pile;
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const mine = props.characterId && p.recipients.includes(props.characterId) ? props.characterId : null;
  const base = `/api/campaigns/${props.campaignId}/loot/${p.id}`;
  async function post(path: string, body: any, key: string) {
    setBusy(key);
    try {
      const r = await api<LootView & { text?: string }>(`${base}/${path}`, { method: "POST", body: JSON.stringify({ ...body, sessionId: props.sessionId }) });
      props.onPile?.(r);
      if (r.text) setMsg({ text: r.text });
      economyBus.poke();
    } catch (e: any) {
      setMsg({ text: e.message, err: true });
    } finally {
      setBusy(null);
    }
  }
  const coinsLeft = purseCp(p.coins) > 0 && !p.coinsSplit;
  const shares = p.recipients.length || 1;
  const open = p.items.filter((i) => !i.awardedTo);
  const claimed = open.some((i) => i.claims.length);
  return (
    <article className={`eco-loot${p.status === "done" ? " done" : ""}`} aria-label={`Treasure from ${p.source}`}>
      <header>
        <img src="/api/art/items/coin-hoard.webp" alt="" />
        <div>
          <span className="sb-kicker">Treasure</span>
          <h4>{p.source}</h4>
          <small className="muted" title="The SRD has no treasure tables; Tableforge tables use SRD prices and SRD magic items.">
            {p.table} · worth {formatCp(p.valueCp + p.items.reduce((n, i) => n + (i.valueCp ?? 0) * i.qty, 0))}
          </small>
        </div>
      </header>
      {coinsLeft && (
        <div className="eco-loot-coins">
          <CoinPurse coins={p.coins} compact />
          <small className="muted">≈ {formatCp(Math.floor(purseCp(p.coins) / shares))} each for {shares}</small>
        </div>
      )}
      {p.items.length > 0 && (
        <ul className="eco-loot-items">
          {p.items.map((it) => {
            const iClaim = mine && it.claims.includes(mine);
            return (
              <li key={it.id} className={`${it.rarity ? `r-${it.rarity.replace(" ", "-")}` : ""}${it.awardedTo ? " taken" : ""}`}>
                <img src={it.artUrl} alt="" loading="lazy" />
                <span className="eco-li-main">
                  <strong>
                    {it.qty > 1 ? `${it.qty} × ` : ""}
                    {(it as any).identified === false || ((it as any).magic && !props.isDm) ? `Unidentified ${String((it as any).category ?? "magic item").replace(/-/g, " ")}${(it as any).rarity ? ` (${(it as any).rarity})` : ""}` : it.name}
                  </strong>
                  <small className="muted">
                    {it.rarity ? `${it.rarity} · ` : ""}
                    {it.awardedName ? `→ ${it.awardedName}` : it.claimNames.length ? `Wanted by ${it.claimNames.join(", ")}` : "Unclaimed"}
                  </small>
                </span>
                {!it.awardedTo && mine && (
                  <button type="button" data-coach="loot-claim" className={iClaim ? "" : "secondary"} aria-pressed={Boolean(iClaim)} disabled={busy !== null} onClick={() => post("claim", { itemId: it.id, characterId: mine }, it.id)}>
                    {iClaim ? "Claimed" : "Claim"}
                  </button>
                )}
                {!it.awardedTo && props.isDm && props.party && props.party.length > 0 && (
                  <select
                    className="tf-select eco-assign"
                    aria-label={`Give ${it.name} to`}
                    value=""
                    onChange={(e) => e.target.value && post("assign", { itemId: it.id, characterId: e.target.value }, it.id)}
                  >
                    <option value="">Give to…</option>
                    {props.party.filter((c) => p.recipients.includes(c.id)).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {p.status === "open" && (mine || props.isDm) && (coinsLeft || claimed || props.isDm) && (
        <div className="eco-loot-actions">
          {(coinsLeft || claimed) && (
          <button type="button" className="eco-divide" disabled={busy !== null} onClick={() => post("distribute", {}, "split")}>
            {busy === "split" ? "Dividing…" : coinsLeft ? `Divide the spoils${claimed ? "" : " (coins)"}` : "Hand out claimed items"}
          </button>
          )}
          {props.isDm && (
            <button type="button" className="ghost" disabled={busy !== null} onClick={() => post("dismiss", {}, "dismiss")}>
              Clear
            </button>
          )}
        </div>
      )}
      {p.status === "done" && <p className="muted eco-loot-done">Divided{p.coinsSplit && purseCp(p.coins) === 0 ? "" : ` · ${formatPurse(p.coins)}`}.</p>}
      {msg && <p className={`eco-toast${msg.err ? " err" : ""}`}>{msg.text}</p>}
    </article>
  );
}
