/**
 * Table-play extras: pings, ink, pins, doors, secret rolls, weighted tables, decks.
 * Pure helpers. The host decides who receives each payload.
 */

export const FX_PRESETS = ["fire", "smoke", "burst", "lightning", "radiant"] as const;
export type FxPreset = (typeof FX_PRESETS)[number];

export type PlayCue =
  | { kind: "ping"; x: number; y: number; name: string; color: string }
  | { kind: "focus"; x: number; y: number }
  | { kind: "pointer"; x: number; y: number; name: string; color: string; on: boolean }
  | { kind: "fx"; preset: FxPreset; x: number; y: number }
  | { kind: "jukebox"; url: string | null; loop: boolean; volume: number; fadeMs: number };

const COLORS = ["#e7c27a", "#7dce4a", "#6ec1ff", "#ff8b6a", "#d2a6ff", "#ffd166"];

export function pointerColor(userId: string) {
  let n = 0;
  for (const ch of userId) n = (n + ch.charCodeAt(0)) % COLORS.length;
  return COLORS[n]!;
}

function cell(n: unknown) {
  const v = Math.round(Number(n));
  return Number.isFinite(v) && v >= -1 && v < 400 ? v : null;
}

function cleanName(s: unknown) {
  const name = String(s ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 24);
  return name || "Player";
}

/** Whitelist a live cue. Extra fields (notes, totals, secrets) are dropped. */
export function publicCue(raw: any): PlayCue | null {
  if (!raw || typeof raw !== "object") return null;
  const x = cell(raw.x);
  const y = cell(raw.y);
  if (raw.kind === "focus") return x != null && y != null ? { kind: "focus", x, y } : null;
  if (raw.kind === "ping" || raw.kind === "pointer") {
    if (x == null || y == null) return null;
    const color = /^#[0-9a-fA-F]{6}$/.test(String(raw.color ?? "")) ? String(raw.color) : "#e7c27a";
    const name = cleanName(raw.name);
    if (raw.kind === "pointer") return { kind: "pointer", x, y, name, color, on: raw.on !== false };
    return { kind: "ping", x, y, name, color };
  }
  if (raw.kind === "fx") {
    const preset = FX_PRESETS.find((p) => p === raw.preset);
    if (!preset || x == null || y == null) return null;
    return { kind: "fx", preset, x, y };
  }
  if (raw.kind === "jukebox") {
    const url = typeof raw.url === "string" && /^\/api\/uploads\/[A-Za-z0-9._-]{1,80}$/.test(raw.url) ? raw.url : null;
    const volume = Math.max(0, Math.min(1, Number(raw.volume) || 0));
    const fadeMs = Math.max(0, Math.min(8000, Math.round(Number(raw.fadeMs) || 0)));
    return { kind: "jukebox", url, loop: raw.loop === true, volume, fadeMs };
  }
  return null;
}

export function doorIsLocked(locks: { x: number; y: number }[] | undefined, x: number, y: number) {
  return (locks ?? []).some((d) => d.x === x && d.y === y);
}

/** Swap a closed door (+) and an open door (/). Returns null when the cell is not a door. */
export function toggleDoorTiles(tiles: string[], x: number, y: number): string[] | null {
  const row = tiles[y];
  if (!row || x < 0 || x >= row.length) return null;
  const ch = row[x];
  if (ch !== "+" && ch !== "/") return null;
  const copy = tiles.slice();
  copy[y] = row.slice(0, x) + (ch === "+" ? "/" : "+") + row.slice(x + 1);
  return copy;
}

const CONDITION_MARKS: Record<string, [string, string]> = {
  blinded: ["Blinded", "Bli"],
  charmed: ["Charmed", "Cha"],
  deafened: ["Deafened", "Dea"],
  exhaustion: ["Exhaustion", "Exh"],
  frightened: ["Frightened", "Fri"],
  grappled: ["Grappled", "Gra"],
  incapacitated: ["Incapacitated", "Inc"],
  invisible: ["Invisible", "Inv"],
  paralyzed: ["Paralyzed", "Par"],
  petrified: ["Petrified", "Pet"],
  poisoned: ["Poisoned", "Poi"],
  prone: ["Prone", "Pro"],
  restrained: ["Restrained", "Res"],
  stunned: ["Stunned", "Stu"],
  unconscious: ["Unconscious", "Unc"],
  concentrating: ["Concentrating", "Con"],
  blessed: ["Blessed", "Ble"],
};

/** Labeled status marker. `short` is the three-letter form used when the token is small. */
export function conditionMark(slug: string) {
  const hit = CONDITION_MARKS[slug.toLowerCase()];
  const label = hit?.[0] ?? (slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : "");
  return { label, short: hit?.[1] ?? label.slice(0, 3) };
}

/**
 * Drop secret conditions from tokens tied to a character.
 * Add a concentration marker when the sheet is concentrating and that mark is not secret.
 * `keepSecrets` is the DM's own map: the labels stay, including ones hidden from the table.
 */
export function scrubTokenConditions<T extends { characterId?: string | null; combatantId?: string | null; conditions?: string[] }>(
  tokens: T[],
  party: { id: string; sheet?: any }[],
  opts?: { keepSecrets?: boolean },
): T[] {
  const secret = new Map<string, Set<string>>();
  const conc = new Set<string>();
  for (const ch of party) {
    const list = Array.isArray(ch.sheet?.secretConditions) ? (ch.sheet.secretConditions as string[]) : [];
    secret.set(ch.id, new Set(list));
    if (ch.sheet?.spellbook?.concentration?.name && !list.includes("concentrating")) conc.add(ch.id);
  }
  return tokens.map((t) => {
    const id = t.characterId && secret.has(t.characterId) ? t.characterId : t.combatantId && secret.has(t.combatantId) ? t.combatantId : null;
    if (!id) return t;
    const hide = secret.get(id);
    let conditions = opts?.keepSecrets ? [...(t.conditions ?? [])] : (t.conditions ?? []).filter((c) => !hide?.has(c));
    if (conc.has(id) && !conditions.includes("concentrating")) conditions = [...conditions, "concentrating"];
    return { ...t, conditions };
  });
}

export function rollWeighted<T extends { weight?: number }>(rows: T[], rnd: () => number = Math.random): T | null {
  const usable = rows.filter((r) => (r.weight ?? 1) > 0);
  const total = usable.reduce((s, r) => s + (r.weight ?? 1), 0);
  if (!total) return null;
  let n = rnd() * total;
  for (const r of usable) {
    n -= r.weight ?? 1;
    if (n <= 0) return r;
  }
  return usable[usable.length - 1] ?? null;
}

export function shuffleCards<T>(cards: T[], rnd: () => number = Math.random): T[] {
  const out = cards.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const a = out[i]!;
    out[i] = out[j]!;
    out[j] = a;
  }
  return out;
}
