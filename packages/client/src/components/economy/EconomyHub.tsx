import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { LootCard } from "./LootCard";
import { ShopSheet, SHOP_ART } from "./ShopSheet";
import { useEconomy, type ShopView } from "./useEconomy";
import "./economy.css";

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/**
 * Open shops and unsplit treasure for this character. "banner": compact call-to-action shown on every
 * tab (opens the shop / loot sheet); "panel": inline list for the Bag.
 */
export function EconomyHub(props: { campaignId: string; character: any | null; sessionId: string | null; isDm?: boolean; party?: Array<{ id: string; name: string }>; variant: "banner" | "panel" }) {
  const characterId = props.character?.id ?? null;
  const eco = useEconomy(props.campaignId, characterId);
  const [shopId, setShopId] = useState<string | null>(null);
  const [lootOpen, setLootOpen] = useState(false);
  useEffect(() => {
    if (!lootOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLootOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lootOpen]);
  const dismissKey = `tf_eco_dismissed_${props.campaignId}`;
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(dismissKey) ?? "[]"); } catch { return []; }
  });
  const dismiss = (id: string) => {
    const next = [...new Set([...dismissed, id])];
    setDismissed(next);
    try { localStorage.setItem(dismissKey, JSON.stringify(next)); } catch { /* private mode */ }
  };
  const shop = eco.shops.find((s) => s.id === shopId) ?? null;
  const myLoot = eco.loot.filter((p) => p.status === "open" && (props.isDm || (characterId && p.recipients.includes(characterId))));
  const setShop = (s: ShopView) => eco.setShops((prev) => prev.map((x) => (x.id === s.id ? s : x)));
  const setPile = (p: any) => eco.setLoot((prev) => prev.map((x) => (x.id === p.id ? p : x)));

  const shopSheet = shop && props.character && <ShopSheet campaignId={props.campaignId} shop={shop} character={props.character} sessionId={props.sessionId} onClose={() => setShopId(null)} onShop={setShop} />;
  const cards = myLoot.map((p) => <LootCard key={p.id} campaignId={props.campaignId} pile={p} characterId={characterId} isDm={props.isDm} sessionId={props.sessionId} party={props.party} onPile={setPile} />);

  if (props.variant === "banner") {
    const shownShops = eco.shops.filter((s) => !dismissed.includes(s.id));
    if (!myLoot.length && !shownShops.length && !shopSheet) return null;
    return (
      <div className="eco-banners">
        {myLoot.length > 0 && (
          <button type="button" data-coach="loot" className={`eco-banner loot${myLoot.every((p) => p.coinsSplit) ? " calm" : ""}`} onClick={() => setLootOpen(true)}>
            <img src="/api/art/items/coin-hoard.webp" alt="" />
            <span>
              <strong>Treasure!</strong>
              <small>
                {myLoot.length > 1
                  ? `${myLoot.length} piles to divide`
                  : myLoot[0].coinsSplit
                    ? `${plural(myLoot[0].items.filter((i) => !i.awardedTo).length, "item")} from ${myLoot[0].source} still unclaimed`
                    : `Spoils of ${myLoot[0].source}: claim and divide`}
              </small>
            </span>
            <span aria-hidden>›</span>
          </button>
        )}
        {props.character &&
          shownShops.map((s) => (
            <div key={s.id} className="eco-banner-wrap">
              <button type="button" className="eco-banner shop" onClick={() => setShopId(s.id)}>
                <img src={SHOP_ART[s.type] ?? SHOP_ART.general} alt="" />
                <span>
                  <strong>{s.name}</strong>
                  <small>{s.typeLabel} · open for business</small>
                </span>
                <span aria-hidden>›</span>
              </button>
              <button type="button" className="eco-dismiss" aria-label={`Hide ${s.name} (still in your Bag)`} data-testid="shop-dismiss" onClick={() => dismiss(s.id)}>✕</button>
            </div>
          ))}
        {shopSheet}
        {lootOpen &&
          createPortal(
            <div className="sb-overlay eco-overlay" role="dialog" aria-modal="true" aria-label="Treasure" onClick={() => setLootOpen(false)}>
              <div className="sb-sheet eco-sheet eco-loot-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="sb-grabber" aria-hidden />
                <button type="button" className="sb-close secondary" onClick={() => setLootOpen(false)} aria-label="Close treasure">
                  ✕
                </button>
                <span className="sb-kicker">Spoils</span>
                <h3 className="eco-h3">Divide the treasure</h3>
                <p className="muted eco-desc">Claim what you want; coins split evenly. If two heroes want the same thing, a d20 roll-off decides.</p>
                {cards.length ? cards : <p className="muted">All divided.</p>}
              </div>
            </div>,
            document.body,
          )}
      </div>
    );
  }

  return (
    <div className="eco-hub">
      {cards}
      {shopSheet}
    </div>
  );
}
