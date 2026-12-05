import { useState } from "react";
import { COINS, consolidatePurse, formatCp, itemArtUrl, normalizePurse, type Coin } from "@tableforge/shared";
import { RichText } from "./rules/RuleHelp";
import { CoinPurse } from "./economy/CoinPurse";
import { EconomyHub } from "./economy/EconomyHub";
import "./economy/economy.css";

function groupItemsByCategory(items: any[]) {
  const groups = new Map<string, any[]>();
  for (const it of items) {
    const cat = String(it.data?.category ?? it.category ?? "other");
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat)!.push(it);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

export type CoinDelta = number | Partial<Record<Coin, number>>;

/** The Bag: coin purse, illustrated item cards, open shops and treasure to divide. */
export function InventoryPanel(props: {
  character: any | null;
  catalogItems?: any[];
  canEdit?: boolean;
  onGive?: (slug: string, qty: number) => void;
  onTake?: (slug: string, qty: number) => void;
  /** A gp delta (legacy) or per-coin deltas. */
  onGold?: (delta: CoinDelta) => void;
  campaignId?: string;
  sessionId?: string | null;
  isDm?: boolean;
  party?: Array<{ id: string; name: string }>;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [adjust, setAdjust] = useState(false);
  const [coin, setCoin] = useState<Coin>("gp");
  const [amount, setAmount] = useState("1");
  const sheet = props.character?.sheet ?? props.character;
  if (!sheet) return <div className="panel muted">No character.</div>;
  const inv: any[] = sheet.inventory ?? [];
  const purse = normalizePurse(sheet.coins ?? { gp: sheet.gold ?? 0 });
  const groups = groupItemsByCategory(props.catalogItems ?? []);
  const tidy = () => {
    const next = consolidatePurse(purse);
    const delta: Partial<Record<Coin, number>> = {};
    for (const c of COINS) if (next[c] !== purse[c]) delta[c] = next[c] - purse[c];
    if (Object.keys(delta).length) props.onGold?.(delta);
  };
  const n = Math.max(0, Math.floor(Number(amount) || 0));

  return (
    <div className="panel eco-bag">
      <CoinPurse coins={purse} showEmpty onTidy={props.canEdit && props.onGold ? tidy : undefined} />
      {props.canEdit && props.onGold && (
        <div className="eco-adjust">
          <button type="button" className="ghost eco-adjust-toggle" aria-expanded={adjust} onClick={() => setAdjust(!adjust)}>
            {adjust ? "Done" : "Adjust coins"}
          </button>
          {adjust && (
            <div className="eco-adjust-row">
              <input type="number" min={0} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount" />
              <select className="tf-select" value={coin} onChange={(e) => setCoin(e.target.value as Coin)} aria-label="Coin">
                {COINS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <button type="button" className="secondary" disabled={!n} onClick={() => props.onGold?.({ [coin]: n })}>
                + Add
              </button>
              <button type="button" className="secondary" disabled={!n || purse[coin] < n} onClick={() => props.onGold?.({ [coin]: -n })}>
                − Spend
              </button>
            </div>
          )}
        </div>
      )}
      {props.campaignId && <EconomyHub variant="panel" campaignId={props.campaignId} character={props.character} sessionId={props.sessionId ?? null} isDm={props.isDm} party={props.party} />}
      <h4 className="eco-bag-h">
        Pack <span className="muted">{inv.reduce((t, i) => t + (i.qty ?? 0), 0)} items</span>
      </h4>
      {inv.length === 0 ? (
        <p className="muted">Pack is empty.</p>
      ) : (
        <ul className="eco-items">
          {inv.map((it: any) => (
            <li key={it.slug} className={`eco-item${it.rarity ? ` r-${String(it.rarity).replace(" ", "-")}` : ""}${open === it.slug ? " open" : ""}`}>
              <button type="button" className="eco-item-face" onClick={() => setOpen(open === it.slug ? null : it.slug)} aria-expanded={open === it.slug}>
                <span className="eco-item-art">
                  <img src={itemArtUrl(it.slug, { category: it.category, name: it.name })} alt="" loading="lazy" />
                  {it.qty > 1 && <b className="eco-qty">×{it.qty}</b>}
                </span>
                <span className="eco-item-name" data-unidentified={it.identified === false || undefined}>
                  {it.identified === false ? (props.isDm ? `${it.name} (unidentified)` : `Unidentified ${it.category && it.category !== "gear" ? String(it.category).replace(/-/g, " ") : "magic item"}`) : it.name}
                </span>
                <small className="muted">{it.rarity ?? it.category ?? ""}</small>
              </button>
              {open === it.slug && (
                <div className="eco-item-more">
                  {it.valueCp ? <small className="muted">Value {formatCp(it.valueCp)}</small> : null}
                  {it.note ? <small><RichText text={it.note} maxPerKey={8} /></small> : null}
                  {it.identified === false && <small className="muted"><RichText text="Unidentified — a Short Rest with it (or Identify) reveals what it is." maxPerKey={8} /></small>}
                  {props.canEdit && props.onTake && (
                    <button type="button" className="ghost" onClick={() => props.onTake?.(it.slug, 1)}>
                      Use / drop one
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {props.canEdit && props.catalogItems && props.catalogItems.length > 0 && props.onGive && (
        <div style={{ marginTop: 10 }}>
          <p className="muted" style={{ fontSize: "0.85rem" }}>
            Add from catalog
          </p>
          <select
            id="inv-add"
            className="tf-select"
            defaultValue=""
            onChange={(e) => {
              const slug = e.target.value;
              if (!slug) return;
              props.onGive?.(slug, 1);
              e.target.value = "";
            }}
          >
            <option value="">Choose item…</option>
            {groups.map(([cat, items]) => (
              <optgroup key={cat} label={cat}>
                {items.map((it) => (
                  <option key={it.slug} value={it.slug}>
                    {it.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
