/**
 * "Waiting for your turn" (playtest round 2: off-turn players kept tapping Roll and got
 * "isn't your turn" errors). A card posted off-turn is not "waiting on the DM" — it unlocks by
 * itself when initiative reaches that character. Pure, so the card, chip and help all agree.
 */
export type TurnEconomy = { slot: "action" | "bonus" | "reaction"; ok: boolean; reason?: string; waitTurn?: boolean; nowUp?: string; turnsAway?: number } | null | undefined;

export type TurnWait = { tag: string; line: string; button: string; chip: string };

export function turnWait(e: TurnEconomy, who: { mine: boolean; name: string }): TurnWait | null {
  if (!e || e.ok || !e.waitTurn) return null;
  const subject = who.mine ? "your" : `${who.name}'s`;
  const away = e.turnsAway ?? 0;
  const when = away <= 0 ? "next" : away === 1 ? "after 1 more turn" : `after ${away} more turns`;
  return {
    tag: who.mine ? "Not your turn yet" : `Not ${who.name}'s turn yet`,
    line: `${e.nowUp ?? "Someone else"} is up. This card unlocks on ${subject} turn (${when}) — no need to tap it again.`,
    button: who.mine ? "Waits for your turn" : `Waits for ${who.name}'s turn`,
    chip: "Your turn soon",
  };
}

/** While any card waits for a turn, the dock re-checks the table this often (ms). */
export const TURN_WAIT_POLL_MS = 4000;
