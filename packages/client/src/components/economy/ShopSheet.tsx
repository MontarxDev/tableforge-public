import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { formatCp, itemArtUrl, purseCp, normalizePurse } from "@tableforge/shared";
import { api } from "../../api";
import { CoinPurse } from "./CoinPurse";
import { economyBus } from "./economyBus";
import type { ShopView } from "./useEconomy";
import "./economy.css";

export const SHOP_ART: Record<string, string> = {
  general: "/api/art/items/backpack.webp",
  blacksmith: "/api/art/items/cat-weapon.webp",
  alchemist: "/api/art/items/cat-potion.webp",
  magic: "/api/art/items/cat-wondrous.webp",
  tavern: "/api/art/items/flask.webp",
};
const CAT_LABEL: Record<string, string> = { weapon: "Weapons", armor: "Armor", ammunition: "Ammunition", potion: "Potions", gear: "Gear", tool: "Tools", focus: "Foci", pack: "Packs", "magic-item": "Magic", service: "Food & lodging", "mount-vehicle": "Mounts" };

const CAT_ORDER: Record<string, string[]> = {
  blacksmith: ["weapon", "armor", "ammunition", "tool", "gear"],
  alchemist: ["potion", "magic-item", "gear", "tool"],
  magic: ["magic-item", "potion", "focus"],
  general: ["gear", "pack", "tool", "ammunition", "weapon", "focus"],
  tavern: ["service", "gear"],
};
const catOf = (it: { service?: boolean; rarity?: string | null; category: string }) => (it.service ? "service" : it.rarity ? "magic-item" : it.category);

/** A merchant: buy from the stock, sell from your pack, haggle once (Persuasion). Phone sheet / desktop modal. */
export function ShopSheet(props: { campaignId: string; shop: ShopView; character: any; sessionId: string | null; onClose: () => void; onShop: (s: ShopView) => void }) {
  const s = props.shop;
  const [tab, setTab] = useState<"buy" | "sell">("buy");
  const [cat, setCat] = useState("all");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; err?: boolean } | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const purse = normalizePurse(props.character?.sheet?.coins ?? {});
  const wealth = purseCp(purse);
  const order = CAT_ORDER[s.type] ?? [];
  const rank = (c: string) => (order.indexOf(c) < 0 ? 99 : order.indexOf(c));
  const sorted = useMemo(() => [...s.stock].sort((a, b) => rank(catOf(a)) - rank(catOf(b))), [s.stock, s.type]); // eslint-disable-line react-hooks/exhaustive-deps
  const cats = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of sorted) m.set(catOf(it), (m.get(catOf(it)) ?? 0) + 1);
    return [...m.entries()];
  }, [sorted]);
  const stock = sorted.filter((it) => (cat === "all" || catOf(it) === cat) && (!q || it.name.toLowerCase().includes(q.toLowerCase())));
  const offers = s.offers.filter((o) => !q || o.name.toLowerCase().includes(q.toLowerCase()));

  async function act(kind: "buy" | "sell" | "haggle", slug?: string) {
    setBusy(slug ?? kind);
    try {
      const r = await api<{ text: string; shop: ShopView; success?: boolean }>(`/api/campaigns/${props.campaignId}/shops/${s.id}/${kind}`, {
        method: "POST",
        body: JSON.stringify({ slug, qty: 1, characterId: props.character?.id, sessionId: props.sessionId }),
      });
      props.onShop(r.shop);
      setNote({ text: r.text });
      economyBus.poke();
    } catch (e: any) {
      setNote({ text: e.message, err: true });
    } finally {
      setBusy(null);
    }
  }

  return createPortal(
    <div className="sb-overlay eco-overlay" role="dialog" aria-modal="true" aria-label={s.name} onClick={props.onClose}>
      <div className="sb-sheet eco-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sb-grabber" aria-hidden />
        <button type="button" className="sb-close secondary" onClick={props.onClose} aria-label="Leave the shop">
          ✕
        </button>
        <header className="eco-shop-head">
          <img className="eco-shop-art" src={SHOP_ART[s.type] ?? SHOP_ART.general} alt="" />
          <div>
            <span className="sb-kicker">{s.typeLabel}</span>
            <h3>{s.name}</h3>
            {s.keeper && <p className="muted eco-keeper">{s.keeper}</p>}
          </div>
        </header>
        {s.description && <p className="eco-desc">{s.description}</p>}
        {s.reputation?.note && <p className={`eco-rep${s.reputation.refuse ? " refuse" : ""}`} role="note">{s.reputation.refuse ? "⚠ " : "☍ "}{s.reputation.note}</p>}
        <div className="eco-shop-bar">
          <CoinPurse coins={purse} compact />
          {s.haggled ? (
            <span className={`eco-haggle-chip ${s.haggled.success ? "ok" : "no"}`}>{s.haggled.success ? `Deal struck (${s.haggled.total}): 10% better prices` : `No deal (${s.haggled.total})`}</span>
          ) : (
            s.type !== "tavern" && (
              <button type="button" className="secondary eco-haggle" disabled={busy !== null || !props.character} onClick={() => act("haggle")} title="One Persuasion check per shop: success means 10% off and 10% more when selling here">
                Haggle · Persuasion
              </button>
            )
          )}
        </div>
        <div className="eco-tabs">
          <div className="eco-tablist" role="tablist" aria-label="Buy or sell">
            <button type="button" role="tab" aria-selected={tab === "buy"} onClick={() => setTab("buy")}>
              Buy <small>{s.stock.length}</small>
            </button>
            <button type="button" role="tab" aria-selected={tab === "sell"} onClick={() => setTab("sell")} disabled={s.type === "tavern"}>
              Sell <small>{s.offers.length}</small>
            </button>
          </div>
          <input className="eco-search" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search items" />
        </div>
        {tab === "buy" && cats.length > 1 && (
          <div className="eco-cats">
            <button type="button" aria-pressed={cat === "all"} onClick={() => setCat("all")}>
              All
            </button>
            {cats.map(([c, n]) => (
              <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(c)}>
                {CAT_LABEL[c] ?? c} <small>{n}</small>
              </button>
            ))}
          </div>
        )}
        {tab === "buy" ? (
          <ul className="eco-grid">
            {stock.map((it) => {
              const afford = wealth >= it.priceCp;
              const out = it.qty !== null && it.qty <= 0;
              return (
                <li key={it.slug} className={`eco-card${it.rarity ? ` r-${it.rarity.replace(" ", "-")}` : ""}${focus === it.slug ? " open" : ""}`}>
                  <button type="button" className="eco-card-face" onClick={() => setFocus(focus === it.slug ? null : it.slug)}>
                    <img src={itemArtUrl(it.slug, { category: it.category, name: it.name })} alt="" loading="lazy" />
                    <span className="eco-card-name">{it.name}</span>
                    {it.rarity && <span className="eco-rarity">{it.rarity}</span>}
                  </button>
                  {focus === it.slug && it.note && <p className="eco-note">{it.note}</p>}
                  <div className="eco-card-foot">
                    <span className="eco-price">
                      {it.listCp !== it.priceCp && <s>{formatCp(it.listCp)}</s>} {formatCp(it.priceCp)}
                    </span>
                    {it.qty !== null && <span className="muted eco-stock">{out ? "sold out" : `${it.qty} left`}</span>}
                    <button type="button" className="eco-buy" disabled={!afford || out || busy !== null || !props.character} onClick={() => act("buy", it.slug)} title={afford ? undefined : "Not enough coin"}>
                      {busy === it.slug ? "…" : it.service ? "Pay" : "Buy"}
                    </button>
                  </div>
                </li>
              );
            })}
            {stock.length === 0 && <li className="muted eco-empty">Nothing matches.</li>}
          </ul>
        ) : (
          <ul className="eco-sell">
            {offers.map((o) => (
              <li key={o.slug}>
                <img src={itemArtUrl(o.slug, { name: o.name })} alt="" loading="lazy" />
                <span>
                  <strong>{o.name}</strong> <span className="muted">×{o.qty}</span>
                  <small className="muted">{o.offerCp === null ? o.reason : `${s.keeper ? s.keeper.split(/[ ,]/)[0] : "They"} offer${s.keeper ? "s" : ""} ${formatCp(o.offerCp)}`}</small>
                </span>
                <button type="button" className="secondary" disabled={o.offerCp === null || busy !== null} onClick={() => act("sell", o.slug)}>
                  {busy === o.slug ? "…" : "Sell 1"}
                </button>
              </li>
            ))}
            {offers.length === 0 && <li className="muted eco-empty">Your pack is empty.</li>}
          </ul>
        )}
        {note && (
          <p className={`eco-toast${note.err ? " err" : ""}`} role="status">
            {note.text}
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}
