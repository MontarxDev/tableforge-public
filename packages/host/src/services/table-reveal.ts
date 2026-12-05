import type { Db } from "../db/client.js";

/** One thing the DM has put on the shared table screen: a handout or a picture. */
export type StoredReveal = {
  kind: "handout" | "image";
  title: string;
  imageUrl: string | null;
  body: string | null;
  handoutId: string | null;
};

function ensure(db: Db) {
  db.$client.exec(`CREATE TABLE IF NOT EXISTS table_reveals (
    campaign_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    image_url TEXT,
    body TEXT,
    handout_id TEXT,
    updated_at TEXT NOT NULL
  )`);
}

const read = (r: any): StoredReveal => ({
  kind: r.kind === "image" ? "image" : "handout",
  title: r.title,
  imageUrl: r.image_url ?? null,
  body: r.body ?? null,
  handoutId: r.handout_id ?? null,
});

export function getTableReveal(db: Db, campaignId: string): StoredReveal | null {
  ensure(db);
  const r = db.$client.prepare("SELECT * FROM table_reveals WHERE campaign_id = ?").get(campaignId);
  return r ? read(r) : null;
}

export function setTableReveal(db: Db, campaignId: string, reveal: StoredReveal): StoredReveal {
  ensure(db);
  const now = new Date().toISOString();
  db.$client
    .prepare(
      `INSERT INTO table_reveals (campaign_id, kind, title, image_url, body, handout_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(campaign_id) DO UPDATE SET kind = excluded.kind, title = excluded.title, image_url = excluded.image_url, body = excluded.body, handout_id = excluded.handout_id, updated_at = excluded.updated_at`,
    )
    .run(campaignId, reveal.kind, reveal.title, reveal.imageUrl, reveal.body, reveal.handoutId, now);
  return reveal;
}

export function clearTableReveal(db: Db, campaignId: string) {
  ensure(db);
  db.$client.prepare("DELETE FROM table_reveals WHERE campaign_id = ?").run(campaignId);
}

/** Hide-from-table on a handout drops it only when it is the thing currently up. */
export function clearTableRevealHandout(db: Db, campaignId: string, handoutId: string) {
  const cur = getTableReveal(db, campaignId);
  if (cur?.handoutId === handoutId) clearTableReveal(db, campaignId);
}
