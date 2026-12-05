/** Kinds of table rule the DM (human or AI) can override. Players never get this. */
export const OVERRIDE_KINDS = [
  "rest",
  "sheet",
  "spell",
  "hp",
  "condition",
  "death_saves",
  "action",
  "encumbrance",
  "jump",
  "level_up",
  "creation",
  "item",
  "attunement",
  "range",
  "line_of_sight",
  "general",
] as const;
export type OverrideKind = (typeof OVERRIDE_KINDS)[number];

export const OVERRIDE_ACTIONS: Record<OverrideKind, readonly string[]> = {
  rest: ["force_long", "allow_short", "deny", "partial", "set_hit_dice"],
  sheet: ["allow"],
  spell: ["grant_slot", "restore_slots", "allow_cast", "end_concentration", "keep_concentration"],
  hp: ["set", "heal"],
  condition: ["add", "remove"],
  death_saves: ["set"],
  action: ["restore", "extra", "spend"],
  encumbrance: ["ignore", "enforce"],
  jump: ["allow"],
  level_up: ["allow"],
  creation: ["allow_partial_class"],
  item: ["grant", "allow"],
  attunement: ["allow_extra"],
  range: ["allow"],
  line_of_sight: ["allow"],
  general: ["allow"],
};

export function isOverrideKind(v: unknown): v is OverrideKind {
  return typeof v === "string" && (OVERRIDE_KINDS as readonly string[]).includes(v);
}

export function isOverrideAction(kind: OverrideKind, action: string): boolean {
  return (OVERRIDE_ACTIONS[kind] as readonly string[]).includes(action);
}

export type OverrideRequest = {
  kind: OverrideKind;
  action: string;
  characterId?: string | null;
  reason?: string;
  payload?: Record<string, unknown>;
  sessionId?: string | null;
};

/** One-line table log / recap text. */
export function formatOverrideText(input: {
  kind: OverrideKind;
  action: string;
  characterName?: string | null;
  reason?: string;
  detail?: string;
  actor?: "dm" | "ai_dm";
}): string {
  const who = input.characterName ? `${input.characterName}: ` : "";
  const by = input.actor === "ai_dm" ? "The DM (AI)" : "The DM";
  const verb: Record<string, string> = {
    "rest.force_long": "allowed a Long Rest anyway (bypassing the 24-hour limit)",
    "rest.allow_short": "allowed a Short Rest anyway",
    "rest.deny": "denied the rest",
    "rest.partial": "granted a partial rest",
    "rest.set_hit_dice": "changed Hit Dice spent",
    "spell.grant_slot": "granted a spell slot",
    "spell.restore_slots": "restored spell slots",
    "spell.allow_cast": "allowed a spell that the sheet would have refused",
    "spell.end_concentration": "ended concentration",
    "spell.keep_concentration": "kept concentration going",
    "hp.set": "set hit points",
    "hp.heal": "healed",
    "condition.add": "applied a condition",
    "condition.remove": "cleared a condition",
    "death_saves.set": "set death saves",
    "action.restore": "gave an action back",
    "action.extra": "granted an extra action",
    "action.spend": "spent an action",
    "encumbrance.ignore": "waived carrying-capacity limits",
    "encumbrance.enforce": "put carrying-capacity limits back on",
    "jump.allow": "allowed a jump the numbers wouldn't cover",
    "level_up.allow": "allowed a level-up the rules would have blocked",
    "creation.allow_partial_class": "allowed a character from a partly imported class",
    "item.grant": "awarded an item",
    "item.allow": "allowed an item the sheet would have refused",
    "attunement.allow_extra": "allowed attunement beyond the usual three items",
    "sheet.allow": "allowed a sheet change the anti-cheat would have blocked",
    "range.allow": "allowed an attack or spell beyond its usual range",
    "line_of_sight.allow": "allowed an attack or spell without line of sight",
    "general.allow": "overruled a table rule",
  };
  const key = `${input.kind}.${input.action}`;
  const mid = verb[key] ?? `overrode ${input.kind} (${input.action})`;
  const detail = input.detail ? ` — ${input.detail}` : "";
  const reason = input.reason?.trim() ? ` Reason: ${input.reason.trim()}` : "";
  return `${by} ${who}${mid}${detail}.${reason}`.replace(/\s+/g, " ").trim();
}
