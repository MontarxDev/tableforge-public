import { COINS, COIN_CP, addPurse, cpToCoins, emptyPurse, formatCp, payFromPurse, type Purse } from "./coins";
import type { InventoryItem, SheetJson } from "./types.js";
import { normalizeSheet, withPurse } from "./types.js";

/** Legacy gp delta: adds gp/sp/cp, or pays with change (never below an empty purse). */
export function adjustGold(sheet: SheetJson, delta: number): SheetJson {
  const s = normalizeSheet(sheet);
  const cp = Math.round(delta * 100);
  const purse = cp >= 0 ? addPurse(s.coins!, cpToCoins(cp)) : (payFromPurse(s.coins!, -cp)?.purse ?? emptyPurse());
  return withPurse(s, purse);
}

/** Exact coins in (positive) or out (negative). Taking more of a coin than the purse holds pays the rest with change. */
export function adjustCoins(sheet: SheetJson, delta: Partial<Purse>): SheetJson {
  const s = normalizeSheet(sheet);
  let purse = { ...s.coins! };
  let owed = 0;
  for (const c of COINS) {
    const d = Math.trunc(Number(delta[c]) || 0);
    if (d >= 0) purse[c] += d;
    else {
      const take = Math.min(purse[c], -d);
      purse[c] -= take;
      owed += (-d - take) * COIN_CP[c];
    }
  }
  if (owed) {
    const paid = payFromPurse(purse, owed);
    if (!paid) throw new Error("Not enough coin");
    purse = paid.purse;
  }
  return withPurse(s, purse);
}

/** Spend copper (auto-change). Throws when the purse can't cover it. */
export function spendCp(sheet: SheetJson, cp: number): SheetJson {
  const s = normalizeSheet(sheet);
  const paid = payFromPurse(s.coins!, cp);
  if (!paid) throw new Error(`Not enough coin (${formatCp(cp)} needed)`);
  return withPurse(s, paid.purse);
}

/** Receive copper as gp/sp/cp. */
export function receiveCp(sheet: SheetJson, cp: number): SheetJson {
  const s = normalizeSheet(sheet);
  return withPurse(s, addPurse(s.coins!, cpToCoins(cp)));
}

export function grantItem(
  sheet: SheetJson,
  item: { slug: string; name: string; qty?: number; category?: string },
): SheetJson {
  const s = normalizeSheet(sheet);
  const qty = item.qty ?? 1;
  if (qty < 1) throw new Error("qty must be >= 1");
  const inv = [...s.inventory!];
  const idx = inv.findIndex((i) => i.slug === item.slug);
  if (idx >= 0) {
    inv[idx] = { ...inv[idx], qty: inv[idx].qty + qty };
  } else {
    const row: InventoryItem = {
      slug: item.slug,
      name: item.name,
      qty,
      category: item.category,
    };
    inv.push(row);
  }
  return { ...s, inventory: inv };
}

export function takeItem(sheet: SheetJson, slug: string, qty = 1): SheetJson {
  const s = normalizeSheet(sheet);
  if (qty < 1) throw new Error("qty must be >= 1");
  const inv = [...s.inventory!];
  const idx = inv.findIndex((i) => i.slug === slug);
  if (idx < 0) throw new Error(`Item not in inventory: ${slug}`);
  const have = inv[idx].qty;
  if (have < qty) throw new Error(`Not enough ${slug} (have ${have})`);
  if (have === qty) inv.splice(idx, 1);
  else inv[idx] = { ...inv[idx], qty: have - qty };
  return { ...s, inventory: inv };
}

export function applySheetCondition(sheet: SheetJson, slug: string, opts?: { secret?: boolean }): SheetJson {
  const s = normalizeSheet(sheet);
  const conditions = s.conditions!.includes(slug) ? s.conditions! : [...s.conditions!, slug];
  let next: SheetJson = { ...s, conditions };
  if (opts && "secret" in opts) {
    const cur = new Set(s.secretConditions ?? []);
    if (opts.secret) cur.add(slug);
    else cur.delete(slug);
    next = { ...next, secretConditions: [...cur] };
  }
  return next;
}

export function removeSheetCondition(sheet: SheetJson, slug: string): SheetJson {
  const s = normalizeSheet(sheet);
  const secret = Array.isArray(s.secretConditions) ? s.secretConditions.filter((c) => c !== slug) : undefined;
  return { ...s, conditions: s.conditions!.filter((c) => c !== slug), ...(secret ? { secretConditions: secret } : {}) };
}
