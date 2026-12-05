/**
 * Multi-coin purse (SRD: 1 pp = 10 gp, 1 gp = 2 ep = 10 sp = 100 cp). Everything is computed in
 * copper. Paying makes change automatically (smallest coins first, then breaks one larger coin and
 * returns change in gp/sp/cp). `gold` on the sheet stays as the purse's total value in gp for older code.
 */
export const COINS = ["cp", "sp", "ep", "gp", "pp"] as const;
export type Coin = (typeof COINS)[number];
export type Purse = Record<Coin, number>;
export const COIN_CP: Record<Coin, number> = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 };
export const COIN_NAME: Record<Coin, string> = { cp: "copper", sp: "silver", ep: "electrum", gp: "gold", pp: "platinum" };
export const emptyPurse = (): Purse => ({ cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 });

export function normalizePurse(raw: any): Purse {
  const p = emptyPurse();
  if (raw && typeof raw === "object") for (const c of COINS) p[c] = Math.max(0, Math.floor(Number(raw[c]) || 0));
  return p;
}
export const purseCp = (p: Partial<Purse>) => COINS.reduce((n, c) => n + (Number(p[c]) || 0) * COIN_CP[c], 0);
/** Legacy sheet.gold: whole gp only (coins keep exact copper). */
export const cpToGp = (cp: number) => Math.floor(Math.max(0, Math.round(cp)) / 100);

/** Break a copper amount into gp/sp/cp (no ep/pp: change is given in common coins). */
export function cpToCoins(cp: number, use: Coin[] = ["gp", "sp", "cp"]): Purse {
  const out = emptyPurse();
  let rem = Math.max(0, Math.round(cp));
  for (const c of [...use].sort((a, b) => COIN_CP[b] - COIN_CP[a])) {
    out[c] = Math.floor(rem / COIN_CP[c]);
    rem -= out[c] * COIN_CP[c];
  }
  return out;
}

/** Old gp-only sheets: whole gp stay gp, fractions become sp/cp. */
export const purseFromGold = (gold: number) => cpToCoins(Math.round(Math.max(0, Number(gold) || 0) * 100));

export function addPurse(a: Purse, b: Partial<Purse>): Purse {
  const out = { ...a };
  for (const c of COINS) out[c] = Math.max(0, (out[c] ?? 0) + Math.floor(Number(b[c]) || 0));
  return out;
}

/** Pay `costCp` from the purse, making change. Returns null when the purse can't cover it. */
export function payFromPurse(purse: Purse, costCp: number): { purse: Purse; paid: Purse; change: Purse } | null {
  const cost = Math.max(0, Math.round(costCp));
  if (purseCp(purse) < cost) return null;
  const left = { ...purse };
  const paid = emptyPurse();
  let rem = cost;
  // Smallest coins first, never overpaying.
  for (const c of COINS) {
    const n = Math.min(left[c], Math.floor(rem / COIN_CP[c]));
    left[c] -= n;
    paid[c] += n;
    rem -= n * COIN_CP[c];
  }
  let change = emptyPurse();
  if (rem > 0) {
    // Every coin still in the purse is worth more than what's left to pay: hand over the smallest one.
    const c = COINS.find((x) => left[x] > 0)!;
    left[c] -= 1;
    paid[c] += 1;
    change = cpToCoins(COIN_CP[c] - rem, COINS.filter((x) => COIN_CP[x] < COIN_CP[c] && x !== "ep"));
    for (const k of COINS) left[k] += change[k];
  }
  return { purse: left, paid, change };
}

/** Trade small coins up (cp→sp→gp; ep→gp). Platinum is left alone unless `toPlatinum`. */
export function consolidatePurse(p: Purse, toPlatinum = false): Purse {
  const total = purseCp(p);
  const keepPp = toPlatinum ? 0 : p.pp;
  const rest = total - keepPp * COIN_CP.pp;
  const out = cpToCoins(rest, toPlatinum ? ["pp", "gp", "sp", "cp"] : ["gp", "sp", "cp"]);
  out.pp += keepPp;
  return out;
}

export function formatPurse(p: Partial<Purse>, opts: { empty?: string } = {}): string {
  const parts = [...COINS].reverse().filter((c) => (p[c] ?? 0) > 0).map((c) => `${(p[c] ?? 0).toLocaleString("en-US")} ${c}`);
  return parts.length ? parts.join(" ") : (opts.empty ?? "0 gp");
}

/** "1,500 GP", "5 SP", "2 cp" → copper. null when there's no price. */
export function parseCostCp(cost: unknown): number | null {
  const m = String(cost ?? "").replace(/,/g, "").match(/([\d.]+)\s*(cp|sp|ep|gp|pp)\b/i);
  if (!m) return null;
  return Math.round(Number(m[1]) * COIN_CP[m[2].toLowerCase() as Coin]);
}

/** Copper → the shortest readable price: 1500 → "15 gp", 250 → "2 gp 5 sp", 4 → "4 cp". */
export function formatCp(cp: number): string {
  const v = Math.max(0, Math.round(cp));
  if (v === 0) return "free";
  if (v % 100 === 0) return `${(v / 100).toLocaleString("en-US")} gp`;
  if (v >= 100) {
    const gp = Math.floor(v / 100);
    const r = cpToCoins(v - gp * 100, ["sp", "cp"]);
    return [`${gp.toLocaleString("en-US")} gp`, r.sp ? `${r.sp} sp` : "", r.cp ? `${r.cp} cp` : ""].filter(Boolean).join(" ");
  }
  if (v % 10 === 0) return `${v / 10} sp`;
  return v > 10 ? `${Math.floor(v / 10)} sp ${v % 10} cp` : `${v} cp`;
}
