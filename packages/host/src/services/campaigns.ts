import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { isDmMode, type DmMode } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { campaigns, campaignMembers, dmDocs, catalogs, users } from "../db/schema.js";
import type { CatalogRegistry } from "../catalog/loader.js";

export type CreateCampaignInput = {
  name: string;
  catalogId: string;
  dmMode: DmMode;
  themeId?: string;
  mapMode?: "theater" | "uvtt_stub";
  outlineMarkdown?: string;
  bibleMarkdown?: string;
  secretsMarkdown?: string;
  userId: string;
};

export function createCampaign(db: Db, registry: CatalogRegistry, input: CreateCampaignInput) {
  if (!isDmMode(input.dmMode)) throw new Error("Invalid dmMode");
  if (!registry.has(input.catalogId)) throw new Error(`Unknown catalog: ${input.catalogId}`);
  const cat = db.select().from(catalogs).where(eq(catalogs.catalogId, input.catalogId)).get();
  if (!cat) throw new Error(`Catalog not registered in DB: ${input.catalogId}`);

  const id = randomUUID();
  const now = new Date().toISOString();
  db.insert(campaigns)
    .values({
      id,
      name: input.name,
      catalogId: input.catalogId,
      themeId: input.themeId ?? "gilded-tome",
      dmMode: input.dmMode,
      mapMode: input.mapMode ?? "theater",
      createdBy: input.userId,
      createdAt: now,
    })
    .run();
  db.insert(campaignMembers)
    .values({
      campaignId: id,
      userId: input.userId,
      role: "owner",
      joinedAt: now,
    })
    .run();
  db.insert(dmDocs)
    .values({
      campaignId: id,
      outlineMarkdown: input.outlineMarkdown ?? "",
      bibleMarkdown: input.bibleMarkdown ?? "",
      secretsMarkdown: input.secretsMarkdown ?? "",
      updatedAt: now,
    })
    .run();
  return getCampaign(db, id)!;
}

export function getCampaign(db: Db, id: string) {
  const campaign = db.select().from(campaigns).where(eq(campaigns.id, id)).get();
  if (!campaign) return null;
  const docs = db.select().from(dmDocs).where(eq(dmDocs.campaignId, id)).get();
  return {
    id: campaign.id,
    name: campaign.name,
    catalogId: campaign.catalogId,
    themeId: campaign.themeId,
    dmMode: campaign.dmMode,
    mapMode: campaign.mapMode,
    createdBy: campaign.createdBy,
    createdAt: campaign.createdAt,
    dmDocs: {
      outlineMarkdown: docs?.outlineMarkdown ?? "",
      bibleMarkdown: docs?.bibleMarkdown ?? "",
      secretsMarkdown: docs?.secretsMarkdown ?? "",
    },
  };
}

export function listCampaignsForUser(db: Db, userId: string) {
  const memberships = db
    .select()
    .from(campaignMembers)
    .where(eq(campaignMembers.userId, userId))
    .all();
  return memberships
    .map((m) => getCampaign(db, m.campaignId))
    .filter(Boolean);
}

export function attachMember(db: Db, campaignId: string, userId: string, role = "player") {
  const existing = db
    .select()
    .from(campaignMembers)
    .where(eq(campaignMembers.campaignId, campaignId))
    .all()
    .find((m) => m.userId === userId);
  if (existing) return existing;
  const joinedAt = new Date().toISOString();
  db.insert(campaignMembers)
    .values({ campaignId, userId, role, joinedAt })
    .run();
  return { campaignId, userId, role, joinedAt };
}

export function listCampaignMembers(db: Db, campaignId: string): { userId: string; role: string; displayName: string; guest: boolean }[] {
  const rows = db.select().from(campaignMembers).where(eq(campaignMembers.campaignId, campaignId)).all();
  return rows.map((m) => {
    const u = db.select().from(users).where(eq(users.id, m.userId)).get();
    return {
      userId: m.userId,
      role: m.role,
      displayName: u?.displayName ?? "Unknown",
      guest: /^guest-.+@guest\.tableforge\.local$/.test(u?.email ?? ""),
    };
  });
}
