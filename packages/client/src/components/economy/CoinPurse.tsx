import { COINS, COIN_NAME, coinArtUrl, formatCp, normalizePurse, purseCp, type Coin } from "@tableforge/shared";

/** The coin purse: five denominations with their coin art and the total in gp. */
export function CoinPurse(props: { coins: any; compact?: boolean; showEmpty?: boolean; label?: string; onTidy?: () => void }) {
  const p = normalizePurse(props.coins ?? {});
  const total = purseCp(p);
  const shown = COINS.filter((c) => props.showEmpty || p[c] > 0);
  return (
    <div className={`eco-purse${props.compact ? " compact" : ""}`} aria-label={`${props.label ?? "Purse"}: ${formatCp(total)}`}>
      <div className="eco-coins">
        {(shown.length ? shown : (["gp"] as Coin[])).map((c) => (
          <span key={c} className={`eco-coin eco-${c}`} title={`${p[c]} ${COIN_NAME[c]} piece${p[c] === 1 ? "" : "s"}`}>
            <img src={coinArtUrl(c)} alt="" loading="lazy" />
            <b>{p[c].toLocaleString()}</b>
            <small>{c}</small>
          </span>
        ))}
      </div>
      {!props.compact && (
        <div className="eco-purse-total">
          <span className="muted">Worth</span> <strong>{formatCp(total)}</strong>
          {props.onTidy && (
            <button type="button" className="ghost eco-tidy" onClick={props.onTidy} title="Trade small coins up into larger ones (no value lost)">
              Tidy coins
            </button>
          )}
        </div>
      )}
    </div>
  );
}
