/** Pure model for the turn bar: sides, grouping identical foes (A/B/C), done/current/next, party blocks. */
export type BarEntry = {
  kind: "tok"; key: string; group: string; ids: string[]; label: string; side: "pc" | "ally" | "enemy" | "neutral" | "unknown";
  count: number; initiative: number | null; art: string | null; current: boolean; next: boolean; done: boolean; down: boolean;
  delayed: boolean; readied: string | null; conditions: string[]; hpPct: number | null; hpText: string; block: "start" | "mid" | "end" | null; mine?: boolean;
};
export type BarItem = BarEntry | { kind: "divider"; key: string };

const base = (name: string) => name.replace(/\s+(?:[A-Z]|\d+|#\d+)$/, "").trim();
const sideOf = (c: any): BarEntry["side"] => (c.isPc ? "pc" : c.side === "ally" ? "ally" : c.side === "neutral" ? "neutral" : "enemy");

/** Letter labels for identical foes, in initiative order (Goblin A, Goblin B…) — matches map token labels. */
export function letterLabels(combatants: any[]): Record<string, string> {
  const byBase = new Map<string, any[]>();
  for (const c of combatants) if (!c.isPc) byBase.set(base(c.name), [...(byBase.get(base(c.name)) ?? []), c]);
  const out: Record<string, string> = {};
  for (const [b, list] of byBase) list.forEach((c, i) => (out[c.id] = c.label ? c.label : list.length > 1 ? (/\s(?:[A-Z]|\d+)$/.test(c.name) && list.filter((o) => o.name === c.name).length === 1 ? c.name : `${b} ${String.fromCharCode(65 + i)}`) : c.name));
  return out;
}

export function groupTurnOrder(state: any, opts: { partyBlock?: boolean; expanded?: string | null } = {}) {
  const cs: any[] = state.combatants ?? [];
  const labels = letterLabels(cs);
  const ti: number = typeof state.turnIndex === "number" ? state.turnIndex : 0;
  const hiddenTurn = ti < 0 || state.hiddenTurn;
  const nextIdx = (() => {
    for (let k = 1; k <= cs.length; k++) {
      const i = (Math.max(ti, 0) + k) % cs.length;
      if (cs[i] && (cs[i].isPc || cs[i].hp > 0 || cs[i].hpState !== "down")) return i;
    }
    return -1;
  })();
  const items: BarItem[] = [];
  const entry = (c: any, i: number): BarEntry => {
    const pct = c.maxHp ? Math.round((100 * Math.max(0, c.hp)) / c.maxHp) : c.hpState === "bloodied" ? 40 : c.hpState === "down" ? 0 : c.hpState ? 100 : null;
    return {
      kind: "tok", key: c.id, group: base(c.name), ids: [c.id], label: labels[c.id] ?? c.name, side: c.hidden ? "unknown" : sideOf(c), count: 1,
      initiative: c.initiative ?? null, art: c.displayArtUrl ?? c.artUrl ?? null, current: !hiddenTurn && i === ti, next: i === nextIdx && i !== ti,
      done: !hiddenTurn ? i < ti : false, down: c.hp != null ? c.hp <= 0 : c.hpState === "down", delayed: Boolean(c.delayed), readied: c.readied ?? null,
      conditions: c.conditions ?? [], hpPct: pct, hpText: c.maxHp ? `${c.hp}/${c.maxHp} HP` : c.hpState ?? "", block: null,
    };
  };
  // Group consecutive identical foes that share an initiative (group initiative), unless expanded.
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i];
    const e = entry(c, i);
    const prev = items[items.length - 1] as BarEntry | undefined;
    if (prev && prev.kind === "tok" && !c.isPc && prev.side === e.side && prev.group === e.group && prev.initiative === e.initiative && opts.expanded !== e.group && !e.current && !prev.current) {
      prev.ids.push(c.id);
      prev.count += 1;
      prev.label = `${e.group}`;
      prev.next ||= e.next;
      prev.down &&= e.down;
      continue;
    }
    items.push(e);
  }
  if (hiddenTurn) {
    // A foe players can't see is acting: show a "?" token where the turn is.
    items.unshift({ ...entry({ id: "unseen", name: "Unseen", hidden: true, conditions: [] }, -2), current: true, label: "?", hpPct: null });
  }
  if (opts.partyBlock) {
    const toks = items.filter((x): x is BarEntry => x.kind === "tok");
    for (let i = 0; i < toks.length; i++) {
      if (toks[i].side !== "pc") continue;
      let j = i;
      while (j + 1 < toks.length && toks[j + 1].side === "pc" && toks[j + 1].initiative === toks[i].initiative) j++;
      if (j > i) {
        toks[i].block = "start";
        for (let k = i + 1; k < j; k++) toks[k].block = "mid";
        toks[j].block = "end";
      }
      i = j;
    }
  }
  items.push({ kind: "divider", key: "wrap" });
  const toks = items.filter((x): x is BarEntry => x.kind === "tok");
  return { items, currentLabel: toks.find((t) => t.current)?.label ?? null, nextLabel: toks.find((t) => t.next)?.label ?? null };
}
