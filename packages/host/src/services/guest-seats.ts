import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { users } from "../db/schema.js";
import { listCharactersForCampaign } from "./characters.js";

export function isGuestEmail(email: string | undefined | null): boolean {
  return /^guest-.+@guest\.tableforge\.local$/.test(email ?? "");
}

export type GuestSeat = { characterId: string; heroName: string; playerName: string; ownerUserId: string };

export function listGuestSeats(db: Db, campaignId: string): GuestSeat[] {
  const out: GuestSeat[] = [];
  for (const ch of listCharactersForCampaign(db, campaignId)) {
    if (!ch.ownerUserId) continue;
    const u = db.select().from(users).where(eq(users.id, ch.ownerUserId)).get();
    if (!u || !isGuestEmail(u.email)) continue;
    out.push({ characterId: ch.id, heroName: ch.name, playerName: u.displayName, ownerUserId: u.id });
  }
  return out;
}

/** Sit back down as an existing guest-owned hero. Returns the original user id, or null if the seat is not reclaimable. */
export function findReclaimableSeat(db: Db, campaignId: string, characterId: string): GuestSeat | null {
  return listGuestSeats(db, campaignId).find((s) => s.characterId === characterId) ?? null;
}

