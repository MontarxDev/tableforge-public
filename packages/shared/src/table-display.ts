/**
 * Player-facing dual screen (TV / second monitor). The host builds this object and the
 * display SSE stream with these helpers. Narration, dice, whispers, notes, gold, inventories,
 * hidden tokens, and secret conditions are left out here, not hidden later in the browser.
 */
import { resolvePortraitUrl } from "./art";
import type { HpStatus } from "./battlemap";
import { publicCombat } from "./privacy";
import { publicCue, type PlayCue } from "./table-play";

export type TablePartyCard = {
  id: string;
  name: string;
  classSlug: string;
  level: number;
  portraitUrl: string;
  hp: number;
  maxHp: number;
  status: HpStatus;
  conditions: string[];
};

export type TableCombatantCard = {
  id: string;
  name: string;
  initiative: number;
  isPc: boolean;
  hpState: HpStatus;
  conditions: string[];
  artUrl: string | null;
  hp?: number;
  maxHp?: number;
};

export type TableCombatView = {
  round: number;
  /** Index into `combatants`, or -1 when the creature whose turn it is is hidden from players. */
  turnIndex: number;
  combatants: TableCombatantCard[];
};

export type TableRevealView = {
  kind: "handout" | "image";
  title: string;
  imageUrl: string | null;
  body: string | null;
};

export type TableDisplay = {
  campaign: { id: string; name: string };
  party: TablePartyCard[];
  combat: TableCombatView | null;
  reveal: TableRevealView | null;
  /** Cards played face-up. Hands are never included. */
  tableCards: { id: string; text: string }[];
};

/** Local image path the table screen may load. Rejects off-host and path-trick URLs. */
export function tableImageUrl(url: unknown): string | null {
  const s = String(url ?? "");
  if (!s.startsWith("/api/") || s.length > 400) return null;
  if (/[\s\\]|:\/\/|\.\./.test(s)) return null;
  return s;
}

const asStrings = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x)) : []);

function secretSet(sheet: any): Set<string> {
  return new Set(asStrings(sheet?.secretConditions));
}

type HiddenTok = { id?: string; name?: string; hidden?: boolean; combatantId?: string | null };

function isHiddenFoe(c: { id?: string; name?: string; isPc?: boolean }, tokens: HiddenTok[]): boolean {
  if (c.isPc) return false;
  return tokens.some((t) => t.hidden && (t.combatantId === c.id || t.id === c.id || (!t.combatantId && t.name && t.name === c.name)));
}

function cleanReveal(r: { kind?: string; title?: string; imageUrl?: string | null; body?: string | null } | null | undefined): TableRevealView | null {
  if (!r) return null;
  const kind = r.kind === "image" ? "image" : "handout";
  const title = String(r.title ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || (kind === "image" ? "Art" : "Handout");
  return {
    kind,
    title,
    imageUrl: tableImageUrl(r.imageUrl),
    body: kind === "image" ? null : String(r.body ?? "").slice(0, 4000) || null,
  };
}

/**
 * Whitelist for GET /table-display. `combat` may be the DM's full fight; foes lose exact HP,
 * hidden tokens drop out of the turn order, and secret conditions are removed.
 */
export function buildTableDisplay(input: {
  campaign: { id: string; name: string };
  party: Array<{ id: string; name: string; sheet: any }>;
  combat?: any;
  hiddenTokens?: HiddenTok[];
  reveal?: { kind?: string; title?: string; imageUrl?: string | null; body?: string | null } | null;
  tableCards?: { id: string; text: string }[];
}): TableDisplay {
  const tokens = input.hiddenTokens ?? [];
  const secrets = new Map<string, Set<string>>();
  const party: TablePartyCard[] = input.party.map((ch) => {
    const s = ch.sheet ?? {};
    const secret = secretSet(s);
    secrets.set(ch.id, secret);
    const hp = Number(s.currentHp);
    const maxHp = Number(s.maxHp);
    const cur = Number.isFinite(hp) ? hp : 0;
    const max = Number.isFinite(maxHp) ? maxHp : 0;
    const ratio = max > 0 ? cur / max : 1;
    return {
      id: ch.id,
      name: ch.name,
      classSlug: String(s.classSlug ?? ""),
      level: Number(s.level) || 1,
      portraitUrl: resolvePortraitUrl({ portraitUrl: s.portraitUrl, speciesSlug: s.speciesSlug, raceSlug: s.raceSlug, classSlug: s.classSlug }),
      hp: cur,
      maxHp: max,
      status: cur <= 0 ? "down" : ratio <= 0.5 ? "bloodied" : "healthy",
      conditions: asStrings(s.conditions).filter((c) => !secret.has(c)),
    };
  });

  let combat: TableCombatView | null = null;
  const raw = input.combat;
  const pub = publicCombat(raw);
  if (pub && pub.status !== "ended" && Array.isArray(pub.combatants)) {
    const activeId = raw?.combatants?.[raw.turnIndex]?.id;
    const combatants: TableCombatantCard[] = [];
    for (const c of pub.combatants) {
      if (isHiddenFoe(c, tokens)) continue;
      const secret = secrets.get(c.id) ?? new Set<string>();
      const card: TableCombatantCard = {
        id: String(c.id),
        name: String(c.name ?? ""),
        initiative: Number(c.initiative) || 0,
        isPc: Boolean(c.isPc),
        hpState: c.hpState,
        conditions: asStrings(c.conditions).filter((x) => !secret.has(x)),
        artUrl: typeof (c.displayArtUrl ?? c.artUrl) === "string" ? (c.displayArtUrl ?? c.artUrl) : null,
      };
      if (c.isPc) {
        card.hp = c.hp;
        card.maxHp = c.maxHp;
      }
      combatants.push(card);
    }
    combat = { round: Number(pub.round) || 1, turnIndex: combatants.findIndex((c) => c.id === activeId), combatants };
  }

  return {
    campaign: { id: input.campaign.id, name: input.campaign.name },
    party,
    combat,
    reveal: cleanReveal(input.reveal),
    tableCards: (input.tableCards ?? []).slice(0, 12).map((c) => ({ id: String(c.id), text: String(c.text ?? "").slice(0, 160) })),
  };
}

/**
 * Display SSE: a poke to refetch the whitelist snapshot, or a live cue.
 * The message body never carries the DM event.
 */
export function messageForTableDisplay(msg: { type?: string; cue?: unknown } | null | undefined): { type: string; cue?: PlayCue } | null {
  if (msg?.type === "cue") {
    const cue = publicCue(msg.cue);
    return cue ? { type: "cue", cue } : null;
  }
  const type = msg?.type;
  if (type === "hello" || type === "combat" || type === "battlemap" || type === "character" || type === "reveal") return { type };
  return null;
}
