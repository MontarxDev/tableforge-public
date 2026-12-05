import { randomUUID } from "node:crypto";
import { rollWeighted, shuffleCards } from "@tableforge/shared";
import type { Db } from "../db/client.js";

/**
 * DM-authored tables, card decks, and jukebox tracks. Created on demand so older
 * databases pick them up without a migration.
 */
function ensure(db: Db) {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS roll_tables (
      id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, name TEXT NOT NULL,
      rows_json TEXT NOT NULL, reveal INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS roll_tables_campaign ON roll_tables(campaign_id);
    CREATE TABLE IF NOT EXISTS decks (
      id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS deck_cards (
      id TEXT PRIMARY KEY, deck_id TEXT NOT NULL, text TEXT NOT NULL,
      pos INTEGER NOT NULL, holder TEXT, face_up INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS deck_cards_deck ON deck_cards(deck_id, pos);
    CREATE TABLE IF NOT EXISTS jukebox_tracks (
      id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, name TEXT NOT NULL,
      file_name TEXT NOT NULL, created_at TEXT NOT NULL
    );
  `);
}

export type RollRow = { label: string; weight: number };
export type RollTable = { id: string; campaignId: string; name: string; rows: RollRow[]; reveal: boolean };

const tableOf = (r: any): RollTable => ({
  id: r.id,
  campaignId: r.campaign_id,
  name: r.name,
  rows: JSON.parse(r.rows_json),
  reveal: Boolean(r.reveal),
});

export function listRollTables(db: Db, campaignId: string) {
  ensure(db);
  return (db.$client.prepare(`SELECT * FROM roll_tables WHERE campaign_id = ? ORDER BY created_at`).all(campaignId) as any[]).map(tableOf);
}

export function saveRollTable(db: Db, campaignId: string, input: { name: string; rows: RollRow[]; reveal?: boolean }) {
  ensure(db);
  const rows = input.rows
    .map((r) => ({ label: String(r.label ?? "").trim().slice(0, 160), weight: Math.max(0, Math.min(999, Math.round(Number(r.weight) || 1))) }))
    .filter((r) => r.label)
    .slice(0, 80);
  if (!rows.length) throw new Error("Add at least one row");
  const id = randomUUID();
  db.$client
    .prepare(`INSERT INTO roll_tables (id, campaign_id, name, rows_json, reveal, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(id, campaignId, String(input.name || "Table").slice(0, 80), JSON.stringify(rows), input.reveal ? 1 : 0, new Date().toISOString());
  return tableOf(db.$client.prepare(`SELECT * FROM roll_tables WHERE id = ?`).get(id));
}

export function rollTable(db: Db, campaignId: string, id: string, rnd: () => number = Math.random) {
  ensure(db);
  const row = db.$client.prepare(`SELECT * FROM roll_tables WHERE id = ? AND campaign_id = ?`).get(id, campaignId);
  if (!row) return null;
  const table = tableOf(row);
  const hit = rollWeighted(table.rows, rnd);
  return hit ? { table, label: hit.label, weight: hit.weight } : null;
}

export type DeckCard = { id: string; text: string; holder: string | null; faceUp: boolean };
export type Deck = { id: string; name: string; cards: DeckCard[] };

function cardsOf(db: Db, deckId: string): DeckCard[] {
  return (db.$client.prepare(`SELECT * FROM deck_cards WHERE deck_id = ? ORDER BY pos`).all(deckId) as any[]).map((c) => ({
    id: c.id,
    text: c.text,
    holder: c.holder,
    faceUp: Boolean(c.face_up),
  }));
}

export function listDecks(db: Db, campaignId: string): Deck[] {
  ensure(db);
  return (db.$client.prepare(`SELECT * FROM decks WHERE campaign_id = ? ORDER BY created_at`).all(campaignId) as any[]).map((d) => ({
    id: d.id,
    name: d.name,
    cards: cardsOf(db, d.id),
  }));
}

/** What a player may see: their hand, and cards played face-up. Other hands and the deck pile are omitted. */
export function decksForPlayer(decks: Deck[], userId: string) {
  return decks.map((d) => ({
    id: d.id,
    name: d.name,
    hand: d.cards.filter((c) => c.holder === userId && !c.faceUp).map((c) => ({ id: c.id, text: c.text })),
    table: d.cards.filter((c) => c.faceUp).map((c) => ({ id: c.id, text: c.text })),
  }));
}

export function tableCards(decks: Deck[]) {
  return decks.flatMap((d) => d.cards.filter((c) => c.faceUp).map((c) => ({ id: c.id, text: c.text })));
}

export function createDeck(db: Db, campaignId: string, name: string, texts: string[]) {
  ensure(db);
  const id = randomUUID();
  const cards = texts.map((t) => String(t).trim().slice(0, 160)).filter(Boolean).slice(0, 120);
  if (!cards.length) throw new Error("Add at least one card");
  const now = new Date().toISOString();
  db.$client.prepare(`INSERT INTO decks (id, campaign_id, name, created_at) VALUES (?, ?, ?, ?)`).run(id, campaignId, String(name || "Deck").slice(0, 80), now);
  const ins = db.$client.prepare(`INSERT INTO deck_cards (id, deck_id, text, pos, holder, face_up) VALUES (?, ?, ?, ?, NULL, 0)`);
  cards.forEach((text, pos) => ins.run(randomUUID(), id, text, pos));
  return { id, name, cards: cardsOf(db, id) };
}

function rewrite(db: Db, deckId: string, cards: DeckCard[]) {
  const upd = db.$client.prepare(`UPDATE deck_cards SET pos = ?, holder = ?, face_up = ? WHERE id = ? AND deck_id = ?`);
  cards.forEach((c, pos) => upd.run(pos, c.holder, c.faceUp ? 1 : 0, c.id, deckId));
}

export function shuffleDeck(db: Db, campaignId: string, deckId: string) {
  const deck = listDecks(db, campaignId).find((d) => d.id === deckId);
  if (!deck) return null;
  const pile = shuffleCards(deck.cards.filter((c) => !c.holder && !c.faceUp));
  const rest = deck.cards.filter((c) => c.holder || c.faceUp);
  rewrite(db, deckId, [...pile, ...rest]);
  return listDecks(db, campaignId).find((d) => d.id === deckId)!;
}

export function dealDeck(db: Db, campaignId: string, deckId: string, userId: string, n: number) {
  const deck = listDecks(db, campaignId).find((d) => d.id === deckId);
  if (!deck) return null;
  const count = Math.max(1, Math.min(20, Math.round(n) || 1));
  let left = count;
  const next = deck.cards.map((c) => {
    if (left && !c.holder && !c.faceUp) {
      left -= 1;
      return { ...c, holder: userId };
    }
    return c;
  });
  rewrite(db, deckId, next);
  return listDecks(db, campaignId).find((d) => d.id === deckId)!;
}

export function playCard(db: Db, campaignId: string, deckId: string, cardId: string, userId: string, isDm: boolean) {
  const deck = listDecks(db, campaignId).find((d) => d.id === deckId);
  if (!deck) return null;
  const card = deck.cards.find((c) => c.id === cardId);
  if (!card) return null;
  if (!isDm && card.holder !== userId) return null;
  rewrite(
    db,
    deckId,
    deck.cards.map((c) => (c.id === cardId ? { ...c, holder: null, faceUp: true } : c)),
  );
  return listDecks(db, campaignId).find((d) => d.id === deckId)!;
}

export type JukeTrack = { id: string; name: string; fileName: string; url: string };

export function listTracks(db: Db, campaignId: string): JukeTrack[] {
  ensure(db);
  return (db.$client.prepare(`SELECT * FROM jukebox_tracks WHERE campaign_id = ? ORDER BY created_at`).all(campaignId) as any[]).map((t) => ({
    id: t.id,
    name: t.name,
    fileName: t.file_name,
    url: `/api/uploads/${t.file_name}`,
  }));
}

export function addTrack(db: Db, campaignId: string, name: string, fileName: string) {
  ensure(db);
  const id = randomUUID();
  db.$client
    .prepare(`INSERT INTO jukebox_tracks (id, campaign_id, name, file_name, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(id, campaignId, name.slice(0, 80), fileName, new Date().toISOString());
  return listTracks(db, campaignId).find((t) => t.id === id)!;
}

export function getTrack(db: Db, campaignId: string, id: string) {
  return listTracks(db, campaignId).find((t) => t.id === id) ?? null;
}
