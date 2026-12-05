import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  displayName: text("display_name").notNull(),
  createdAt: text("created_at").notNull(),
});

export const catalogs = sqliteTable("catalogs", {
  catalogId: text("catalog_id").primaryKey(),
  systemId: text("system_id").notNull(),
  editionId: text("edition_id").notNull(),
  displayName: text("display_name").notNull(),
  licenseSpdx: text("license_spdx").notNull(),
  contentHash: text("content_hash").notNull(),
  createdAt: text("created_at").notNull(),
});

export const campaigns = sqliteTable("campaigns", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  catalogId: text("catalog_id")
    .notNull()
    .references(() => catalogs.catalogId),
  themeId: text("theme_id").notNull().default("gilded-tome"),
  dmMode: text("dm_mode").notNull(),
  mapMode: text("map_mode").notNull().default("theater"),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: text("created_at").notNull(),
});

export const campaignMembers = sqliteTable("campaign_members", {
  campaignId: text("campaign_id")
    .notNull()
    .references(() => campaigns.id),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  role: text("role").notNull().default("player"),
  joinedAt: text("joined_at").notNull(),
});

export const dmDocs = sqliteTable("dm_docs", {
  campaignId: text("campaign_id")
    .primaryKey()
    .references(() => campaigns.id),
  outlineMarkdown: text("outline_markdown").notNull().default(""),
  bibleMarkdown: text("bible_markdown").notNull().default(""),
  secretsMarkdown: text("secrets_markdown").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  campaignId: text("campaign_id")
    .notNull()
    .references(() => campaigns.id),
  status: text("status").notNull().default("active"),
  sceneSummary: text("scene_summary").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const characters = sqliteTable("characters", {
  id: text("id").primaryKey(),
  campaignId: text("campaign_id")
    .notNull()
    .references(() => campaigns.id),
  ownerUserId: text("owner_user_id")
    .notNull()
    .references(() => users.id),
  name: text("name").notNull(),
  catalogId: text("catalog_id").notNull(),
  sheetJson: text("sheet_json").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const joinCodes = sqliteTable("join_codes", {
  code: text("code").primaryKey(),
  campaignId: text("campaign_id")
    .notNull()
    .references(() => campaigns.id),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
});

export const eventLog = sqliteTable("event_log", {
  id: text("id").primaryKey(),
  sessionId: text("session_id")
    .notNull()
    .references(() => sessions.id),
  seq: integer("seq").notNull(),
  kind: text("kind").notNull(),
  payloadJson: text("payload_json").notNull(),
  createdAt: text("created_at").notNull(),
});

export const maps = sqliteTable("maps", {
  id: text("id").primaryKey(),
  campaignId: text("campaign_id")
    .notNull()
    .references(() => campaigns.id),
  name: text("name").notNull(),
  sourceKind: text("source_kind").notNull(),
  payloadJson: text("payload_json").notNull(),
  createdAt: text("created_at").notNull(),
});
