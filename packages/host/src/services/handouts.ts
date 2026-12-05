import fs from "node:fs";
import path from "node:path";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { grantItem, itemArtUrl, normalizeRarity, normalizeSheet, type SheetJson } from "@tableforge/shared";
import type { Db } from "../db/client.js";
import { characters } from "../db/schema.js";
import type { CatalogRegistry } from "../catalog/loader.js";
import { getCampaign } from "./campaigns.js";
import { getCharacter, listCharactersForCampaign } from "./characters.js";
import { appendEvent } from "./event-log.js";
import { latestSessionId } from "./spellbook.js";
import { getSession } from "./sessions.js";
import { extensionForMime, ensureUploadDir } from "./uploads.js";

/**
 * Handouts: letters, images, map snippets and item cards the DM (or the AI DM) pushes to one player,
 * a few, or everyone. Private handouts are only ever sent to their recipients (and the DM): list
 * filtering on the host, recipient-only `dm_handout` events, and per-handout signed image URLs.
 */

export const HANDOUT_KINDS = ["letter", "image", "map", "item"] as const;
export type HandoutKind = (typeof HANDOUT_KINDS)[number];

export class HandoutError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export type Handout = {
  id: string;
  campaignId: string;
  kind: HandoutKind;
  title: string;
  body: string;
  signature: string;
  imageFile: string | null;
  item: { slug: string; name: string; category: string; rarity: string | null; text: string } | null;
  /** Recipient user ids; null = everyone at the table. */
  toUserIds: string[] | null;
  /** Character names shown on the card ("For Brann"). */
  toNames: string[];
  shownOnTable: boolean;
  seenBy: string[];
  createdBy: string;
  createdAt: string;
};

function ensure(db: Db) {
  db.$client.exec(`CREATE TABLE IF NOT EXISTS handouts (
    id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
    signature TEXT NOT NULL DEFAULT '', image_file TEXT, item_json TEXT, to_user_ids TEXT, to_names TEXT NOT NULL DEFAULT '[]',
    shown_on_table INTEGER NOT NULL DEFAULT 0, seen_by TEXT NOT NULL DEFAULT '[]', created_by TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS handouts_campaign ON handouts(campaign_id, created_at);`);
}
const row = (r: any): Handout => ({
  id: r.id,
  campaignId: r.campaign_id,
  kind: r.kind,
  title: r.title,
  body: r.body,
  signature: r.signature,
  imageFile: r.image_file ?? null,
  item: r.item_json ? JSON.parse(r.item_json) : null,
  toUserIds: r.to_user_ids ? JSON.parse(r.to_user_ids) : null,
  toNames: JSON.parse(r.to_names || "[]"),
  shownOnTable: Boolean(r.shown_on_table),
  seenBy: JSON.parse(r.seen_by || "[]"),
  createdBy: r.created_by,
  createdAt: r.created_at,
});

export function getHandout(db: Db, id: string) {
  ensure(db);
  const r = db.$client.prepare("SELECT * FROM handouts WHERE id = ?").get(id);
  return r ? row(r) : null;
}

export const canSee = (h: Handout, userId: string, isDm: boolean) => isDm || h.toUserIds === null || h.shownOnTable || h.toUserIds.includes(userId);

export function listHandouts(db: Db, campaignId: string, viewer: { userId: string; isDm: boolean }) {
  ensure(db);
  return (db.$client.prepare("SELECT * FROM handouts WHERE campaign_id = ? ORDER BY created_at DESC LIMIT 200").all(campaignId) as any[]).map(row).filter((h) => canSee(h, viewer.userId, viewer.isDm));
}

// ---------------------------------------------------------------- images (private, signed)
const handoutDir = (uploadRoot: string) => ensureUploadDir(path.join(uploadRoot, "private", "handouts"));
const sigKey = (secret: string) => createHmac("sha256", secret).update("tableforge:handout-img").digest();
export function signHandoutImage(secret: string, handoutId: string, file: string) {
  return createHmac("sha256", sigKey(secret)).update(`${handoutId}\n${file}`).digest("base64url").slice(0, 32);
}
export function verifyHandoutImage(secret: string, handoutId: string, file: string, sig: string) {
  const want = Buffer.from(signHandoutImage(secret, handoutId, file));
  const got = Buffer.from(String(sig));
  return want.length === got.length && timingSafeEqual(want, got);
}
export const handoutImageUrl = (secret: string, h: Handout) => (h.imageFile ? `/api/handout-img/${h.id}/${signHandoutImage(secret, h.id, h.imageFile)}` : null);
export function readHandoutImage(uploadRoot: string, h: Handout) {
  if (!h.imageFile || !/^handout-[0-9a-f-]{36}\.(png|jpe?g|webp|gif)$/.test(h.imageFile)) return null;
  const p = path.join(handoutDir(uploadRoot), h.imageFile);
  if (!fs.existsSync(p)) return null;
  const ext = path.extname(p).slice(1);
  return { path: p, mime: ext === "jpg" || ext === "jpeg" ? "image/jpeg" : `image/${ext}` };
}
function saveImage(uploadRoot: string, dataUrl: string) {
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!m) throw new HandoutError("Image must be a PNG, JPEG, WebP or GIF");
  const bytes = Buffer.from(m[2], "base64");
  if (!bytes.length) throw new HandoutError("Empty image");
  if (bytes.length > 8 * 1024 * 1024) throw new HandoutError("Image too large (max 8 MB)");
  const ext = extensionForMime(m[1]);
  if (!ext) throw new HandoutError("Unsupported image type");
  const file = `handout-${randomUUID()}${ext}`;
  fs.writeFileSync(path.join(handoutDir(uploadRoot), file), bytes);
  return file;
}

// ---------------------------------------------------------------- create / show / seen
function sessionFor(db: Db, campaignId: string, sessionId?: string | null) {
  if (sessionId && getSession(db, sessionId)?.campaignId === campaignId) return sessionId;
  return latestSessionId(db, campaignId);
}

/** Recipient fields that must NOT silently broadcast — use characterIds or everyone:true. */
export const HANDOUT_RECIPIENT_ALIASES = ["toUserIds", "recipientUserIds", "recipients", "to", "toUserId", "userIds", "for"] as const;

export type HandoutInput = {
  kind: string;
  title?: string;
  body?: string;
  signature?: string;
  imageData?: string | null;
  itemSlug?: string | null;
  /** Character ids; empty / missing with everyone=true → whole table. */
  characterIds?: string[];
  everyone?: boolean;
  giveItem?: boolean;
  showOnTable?: boolean;
  userId: string;
  sessionId?: string | null;
  /** Raw body keys (from HTTP) — used to fail closed on unknown recipient fields. */
  _rawKeys?: string[];
};

export function createHandout(db: Db, registry: CatalogRegistry, uploadRoot: string, campaignId: string, input: HandoutInput) {
  ensure(db);
  const campaign = getCampaign(db, campaignId);
  if (!campaign) throw new HandoutError("Campaign not found", 404);
  const kind = String(input.kind) as HandoutKind;
  if (!HANDOUT_KINDS.includes(kind)) throw new HandoutError(`Handout kind must be one of ${HANDOUT_KINDS.join(", ")}`);
  const party = listCharactersForCampaign(db, campaignId);
  const ids = Array.isArray(input.characterIds) ? input.characterIds.map(String) : [];
  // Fail closed (B18): unknown recipient fields must not silently become everyone.
  const rawKeys = (input._rawKeys ?? Object.keys(input as object)).map((k) => k);
  const badRecipients = HANDOUT_RECIPIENT_ALIASES.filter((k) => rawKeys.includes(k));
  if (badRecipients.length && !ids.length && input.everyone !== true) {
    throw new HandoutError(`Unrecognized recipient field(s): ${badRecipients.join(", ")}. Use characterIds or everyone:true.`);
  }
  const everyone = input.everyone === true || (input.everyone !== false && ids.length === 0 && !badRecipients.length);
  if (!everyone && !ids.length) throw new HandoutError("Name at least one character (characterIds) or set everyone:true");
  const targets = everyone ? [] : party.filter((c) => ids.includes(c.id));
  if (!everyone && targets.length !== ids.length) throw new HandoutError("Unknown character");
  const body = String(input.body ?? "").slice(0, 6000);
  let title = String(input.title ?? "").trim().slice(0, 100);
  let item: Handout["item"] = null;
  if (kind === "item") {
    const ent = input.itemSlug ? (registry.get(campaign.catalogId).index.get(`item:${String(input.itemSlug)}`) as any) : null;
    if (!ent) throw new HandoutError("Choose an SRD item for an item card");
    const text = String(ent.textMarkdown ?? "").replace(/^###.*\n/, "").replace(/^\*[^\n]*\*\n+/, "").trim().slice(0, 1600);
    item = { slug: ent.slug, name: ent.name, category: String(ent.data?.category ?? "gear"), rarity: normalizeRarity(ent.data?.rarity), text };
    title ||= ent.name;
  }
  if (kind === "letter" && !body.trim()) throw new HandoutError("A letter needs some words");
  if ((kind === "image" || kind === "map") && !input.imageData) throw new HandoutError("Add an image");
  if (!title) title = kind === "letter" ? "A letter" : kind === "map" ? "A map" : "A picture";
  const imageFile = input.imageData && (kind === "image" || kind === "map" || kind === "letter") ? saveImage(uploadRoot, String(input.imageData)) : null;
  const h: Handout = {
    id: randomUUID(),
    campaignId,
    kind,
    title,
    body,
    signature: String(input.signature ?? "").trim().slice(0, 80),
    imageFile,
    item,
    toUserIds: everyone ? null : [...new Set(targets.map((c) => c.ownerUserId))],
    toNames: targets.map((c) => c.name),
    shownOnTable: Boolean(input.showOnTable),
    seenBy: [],
    createdBy: input.userId,
    createdAt: new Date().toISOString(),
  };
  db.$client
    .prepare("INSERT INTO handouts (id, campaign_id, kind, title, body, signature, image_file, item_json, to_user_ids, to_names, shown_on_table, seen_by, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(h.id, campaignId, h.kind, h.title, h.body, h.signature, h.imageFile, item ? JSON.stringify(item) : null, h.toUserIds ? JSON.stringify(h.toUserIds) : null, JSON.stringify(h.toNames), h.shownOnTable ? 1 : 0, "[]", h.createdBy, h.createdAt);
  // Optionally hand the item over too (item card = "you receive this").
  if (item && input.giveItem && targets.length) {
    for (const c of targets) {
      const ch = getCharacter(db, c.id)!;
      const sheet = normalizeSheet(grantItem(ch.sheet as SheetJson, { slug: item.slug, name: item.name, qty: 1, category: item.category }));
      db.update(characters).set({ sheetJson: JSON.stringify(sheet), updatedAt: new Date().toISOString() }).where(eq(characters.id, c.id)).run();
    }
  }
  announce(db, h, input.sessionId);
  return h;
}

const KIND_WORD: Record<HandoutKind, string> = { letter: "A letter", image: "A picture", map: "A map", item: "An item" };
function announce(db: Db, h: Handout, sessionId?: string | null) {
  const sid = sessionFor(db, h.campaignId, sessionId);
  if (!sid) return;
  if (h.toUserIds === null || h.shownOnTable) {
    // One chat line per handout per session: showing it on the table again only pops it up.
    const said = db.$client
      .prepare("SELECT 1 FROM event_log WHERE session_id = ? AND kind = 'handout' AND payload_json LIKE ? AND payload_json LIKE '%\"text\"%' LIMIT 1")
      .get(sid, `%"handoutId":"${h.id}"%`);
    appendEvent(db, sid, "handout", { handoutId: h.id, kind: h.kind, title: h.title, show: h.shownOnTable, ...(said ? {} : { text: `${KIND_WORD[h.kind]} for the table: "${h.title}". See the Journal → Handouts.` }) });
  }
  else appendEvent(db, sid, "dm_handout", { handoutId: h.id, kind: h.kind, title: h.title, toUserIds: h.toUserIds, text: `${KIND_WORD[h.kind]} for ${h.toNames.join(", ")}: "${h.title}"` });
}

/** DM: put a handout on the shared table screen. This makes it visible to everyone. */
export function showOnTable(db: Db, id: string, show: boolean, opts: { sessionId?: string | null }) {
  const h = getHandout(db, id);
  if (!h) throw new HandoutError("Not found", 404);
  db.$client.prepare("UPDATE handouts SET shown_on_table = ? WHERE id = ?").run(show ? 1 : 0, id);
  const next = { ...h, shownOnTable: show };
  if (show) announce(db, next, opts.sessionId);
  return next;
}

export function markSeen(db: Db, id: string, userId: string) {
  const h = getHandout(db, id);
  if (!h) throw new HandoutError("Not found", 404);
  if (!h.seenBy.includes(userId)) {
    h.seenBy.push(userId);
    db.$client.prepare("UPDATE handouts SET seen_by = ? WHERE id = ?").run(JSON.stringify(h.seenBy), id);
  }
  return h;
}

export function deleteHandout(db: Db, uploadRoot: string, id: string) {
  const h = getHandout(db, id);
  if (!h) throw new HandoutError("Not found", 404);
  db.$client.prepare("DELETE FROM handouts WHERE id = ?").run(id);
  const img = readHandoutImage(uploadRoot, h);
  if (img) fs.rmSync(img.path, { force: true });
  return h;
}

/** What a viewer receives (no recipient ids for players; signed image URL; item art). */
export function handoutView(h: Handout, secret: string, viewer: { userId: string; isDm: boolean }) {
  return {
    id: h.id,
    kind: h.kind,
    title: h.title,
    body: h.body,
    signature: h.signature,
    imageUrl: handoutImageUrl(secret, h),
    item: h.item ? { ...h.item, artUrl: itemArtUrl(h.item.slug, { category: h.item.category, name: h.item.name }) } : null,
    everyone: h.toUserIds === null,
    toNames: h.toNames,
    shownOnTable: h.shownOnTable,
    seen: h.seenBy.includes(viewer.userId),
    seenCount: viewer.isDm ? h.seenBy.length : undefined,
    toUserIds: viewer.isDm ? h.toUserIds : undefined,
    createdAt: h.createdAt,
  };
}
