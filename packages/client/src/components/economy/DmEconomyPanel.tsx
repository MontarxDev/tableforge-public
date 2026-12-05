import { useState } from "react";
import { COINS, RARITIES, SHOP_DEFAULT_NAME, SHOP_LABEL, SHOP_TYPES, formatCp, formatPurse, itemArtUrl, normalizePurse, purseCp, type Purse } from "@tableforge/shared";
import { api } from "../../api";
import { economyBus } from "./economyBus";
import { LootCard } from "./LootCard";
import { SHOP_ART } from "./ShopSheet";
import { useEconomy } from "./useEconomy";
import "./economy.css";

type Preview = { table: string; coins: Purse; items: any[]; notes: string[] };

/** DM: open merchants, roll treasure on the Tableforge tables (preview, edit, award), hand out loot. */
export function DmEconomyPanel(props: { campaignId: string; sessionId: string | null; party: Array<{ id: string; name: string }>; catalogItems: any[]; onStatus: (msg: string, err?: boolean) => void }) {
  const eco = useEconomy(props.campaignId, null, { all: true });
  const [type, setType] = useState<(typeof SHOP_TYPES)[number]>("general");
  const [name, setName] = useState("");
  const [keeper, setKeeper] = useState("");
  const [rarity, setRarity] = useState("uncommon");
  const [pricePct, setPricePct] = useState("100");
  const [kind, setKind] = useState<"individual" | "hoard">("individual");
  const [cr, setCr] = useState("2");
  const [source, setSource] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const run = async (fn: () => Promise<string | void>) => {
    try {
      const m = await fn();
      if (m) props.onStatus(m);
      economyBus.poke();
    } catch (e: any) {
      props.onStatus(e.message, true);
    }
  };
  const base = `/api/campaigns/${props.campaignId}`;

  return (
    <div className="dm-eco">
      <details open>
        <summary>
          <strong>Open a shop</strong>
        </summary>
        <div className="dm-eco-row">
          <select className="tf-select" value={type} onChange={(e) => setType(e.target.value as any)} aria-label="Shop type">
            {SHOP_TYPES.map((t) => (
              <option key={t} value={t}>
                {SHOP_LABEL[t]}
              </option>
            ))}
          </select>
          <input placeholder={SHOP_DEFAULT_NAME[type]} value={name} onChange={(e) => setName(e.target.value)} aria-label="Shop name" />
        </div>
        <div className="dm-eco-row">
          <input placeholder="Shopkeeper (optional)" value={keeper} onChange={(e) => setKeeper(e.target.value)} aria-label="Shopkeeper" />
          {type === "magic" && (
            <select className="tf-select" value={rarity} onChange={(e) => setRarity(e.target.value)} aria-label="Rarest item">
              {RARITIES.map((r) => (
                <option key={r} value={r}>
                  up to {r}
                </option>
              ))}
            </select>
          )}
          <label className="muted" style={{ flex: "0 0 auto", fontSize: "0.8rem" }}>
            Prices{" "}
            <input type="number" min={25} max={400} step={5} value={pricePct} onChange={(e) => setPricePct(e.target.value)} style={{ width: "4.5rem" }} aria-label="Price percent" />%
          </label>
          <button
            type="button"
            onClick={() =>
              run(async () => {
                const s = await api<any>(`${base}/shops`, {
                  method: "POST",
                  body: JSON.stringify({ type, name: name || undefined, keeper: keeper || undefined, rarityMax: type === "magic" ? rarity : undefined, priceMod: Number(pricePct) / 100, sessionId: props.sessionId, announce: true }),
                });
                setName("");
                setKeeper("");
                return `${s.name} is open (${s.stock.length} items)`;
              })
            }
          >
            Open shop
          </button>
        </div>
        {eco.shops.map((s) => (
          <div key={s.id} className="dm-eco-shop">
            <img src={SHOP_ART[s.type] ?? SHOP_ART.general} alt="" />
            <span>
              <strong>{s.name}</strong>
              <small className="muted">
                {s.typeLabel} · {s.status} · sells at {Math.round(s.sellRate * 100)}% · prices {Math.round(s.priceMod * 100)}% · haggle DC {s.haggleDc}
              </small>
            </span>
            <select
              className="tf-select"
              style={{ width: "auto" }}
              value={String(s.sellRate)}
              aria-label="Buy-back rate"
              onChange={(e) => run(async () => void (await api(`${base}/shops/${s.id}`, { method: "PATCH", body: JSON.stringify({ sellRate: Number(e.target.value) }) })))}
            >
              {[0.25, 0.5, 0.6, 0.75, 1].map((r) => (
                <option key={r} value={String(r)}>
                  buys at {r * 100}%
                </option>
              ))}
            </select>
            <button type="button" className="secondary" onClick={() => run(async () => void (await api(`${base}/shops/${s.id}`, { method: "PATCH", body: JSON.stringify({ status: s.status === "open" ? "closed" : "open", sessionId: props.sessionId }) })))}>
              {s.status === "open" ? "Close" : "Reopen"}
            </button>
          </div>
        ))}
      </details>

      <details open>
        <summary>
          <strong>Treasure</strong> <span className="muted">Tableforge tables · SRD prices & magic items</span>
        </summary>
        <div className="dm-eco-row">
          <select className="tf-select" value={kind} onChange={(e) => setKind(e.target.value as any)} aria-label="Treasure kind">
            <option value="individual">Individual (defeated foes)</option>
            <option value="hoard">Hoard (lair, chest)</option>
          </select>
          <label className="muted" style={{ flex: "0 0 auto", fontSize: "0.8rem" }}>
            CR <input type="number" min={0} max={30} value={cr} onChange={(e) => setCr(e.target.value)} style={{ width: "4rem" }} aria-label="Challenge rating" />
          </label>
          <button type="button" className="secondary" onClick={() => run(async () => setPreview(await api<Preview>(`${base}/loot/generate`, { method: "POST", body: JSON.stringify({ kind, cr: Number(cr) }) })))}>
            Roll treasure
          </button>
          <button type="button" className="ghost" onClick={() => setPreview({ table: "DM award", coins: normalizePurse({}), items: [], notes: [] })}>
            Hand-pick
          </button>
        </div>
        {preview && (
          <div className="dm-eco-preview">
            <small className="muted">{preview.table}</small>
            <div className="dm-eco-coins">
              {COINS.map((c) => (
                <label key={c}>
                  <input type="number" min={0} value={preview.coins[c]} onChange={(e) => setPreview({ ...preview, coins: { ...preview.coins, [c]: Math.max(0, Math.floor(Number(e.target.value) || 0)) } })} aria-label={c} />
                  {c}
                </label>
              ))}
            </div>
            <ul>
              {preview.items.map((it, i) => (
                <li key={`${it.slug}-${i}`}>
                  <img src={itemArtUrl(it.slug, { category: it.category, name: it.name })} alt="" />
                  <span>
                    {it.qty > 1 ? `${it.qty} × ` : ""}
                    {it.name}
                    {it.rarity ? <span className="muted"> · {it.rarity}</span> : null}
                    {it.valueCp ? <span className="muted"> · {formatCp(it.valueCp)}</span> : null}
                  </span>
                  <button type="button" className="ghost" aria-label={`Remove ${it.name}`} onClick={() => setPreview({ ...preview, items: preview.items.filter((_, j) => j !== i) })}>
                    ✕
                  </button>
                </li>
              ))}
            </ul>
            <div className="dm-eco-row">
              <select
                className="tf-select"
                value=""
                aria-label="Add an item"
                onChange={(e) => {
                  const it = props.catalogItems.find((x) => x.slug === e.target.value);
                  if (it) setPreview({ ...preview, items: [...preview.items, { slug: it.slug, name: it.name, category: it.data?.category ?? "gear", qty: 1, rarity: it.data?.rarity ?? null, pick: true }] });
                }}
              >
                <option value="">Add an item…</option>
                {props.catalogItems.map((it) => (
                  <option key={it.slug} value={it.slug}>
                    {it.name}
                  </option>
                ))}
              </select>
              <input placeholder="Found where? (e.g. the bandit chief)" value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source" />
            </div>
            <div className="dm-eco-row">
              <span className="muted" style={{ fontSize: "0.8rem" }}>
                {purseCp(preview.coins) ? formatPurse(preview.coins) : "No coins"} · {preview.items.length} item{preview.items.length === 1 ? "" : "s"} · whole party
              </span>
              <button
                type="button"
                disabled={!purseCp(preview.coins) && !preview.items.length}
                onClick={() =>
                  run(async () => {
                    const items = preview.items.map((i) => (i.pick ? i.slug : i));
                    await api(`${base}/loot`, { method: "POST", body: JSON.stringify({ source: source || undefined, table: preview.table, coins: preview.coins, items, sessionId: props.sessionId }) });
                    setPreview(null);
                    setSource("");
                    return "Treasure awarded: it's on everyone's phone";
                  })
                }
              >
                Award to party
              </button>
            </div>
          </div>
        )}
        {eco.loot
          .filter((p) => p.status === "open")
          .map((p) => (
            <LootCard key={p.id} campaignId={props.campaignId} pile={p} characterId={null} isDm sessionId={props.sessionId} party={props.party} onPile={() => void eco.reload()} />
          ))}
      </details>
    </div>
  );
}
