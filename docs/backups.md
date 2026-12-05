# Backups, campaign files and restore

Tableforge keeps a table's whole history in one SQLite file (`TF_DB_PATH`, default `tableforge.db`) plus uploaded images (`TF_UPLOAD_ROOT`, default `data/uploads`). This doc covers how both are protected.

## Automatic backups

Each backup is a folder `<backups>/<UTC stamp>-<reason>/` with three parts:

| File | What |
| --- | --- |
| `tableforge.db` | SQLite **online backup** (`better-sqlite3` `db.backup()`). It is consistent while the host is serving players, and there is no downtime. |
| `uploads/` | A copy of the uploads tree, using hard links when possible because uploads never change in place. This covers portraits, private map images, handout images, scene and NPC caches. |
| `manifest.json` | Time, reason, app version (`package version + git short sha`), sizes, and the list of campaigns. |

A backup is written to `<id>.partial` first and renamed only when it is complete, so a crash never leaves a half backup that looks finished.

When backups are taken:

- **Scheduled:** every `TF_BACKUP_INTERVAL_HOURS` (default 24). The first one runs 15 s after boot if the newest scheduled backup is older than the interval. `0` turns the schedule off.
- **Before upgrades:** at boot, before the DB is opened. If the app version differs from `<backups>/last-version.txt`, a `pre-upgrade` backup is taken. `scripts/upgrade.sh` also takes a `manual` backup before `git pull`.
- **Before restores and imports:** `pre-restore` / `pre-import`, taken automatically.
- **Manual:** the DM panel's **Back up now** button, or `pnpm --filter @tableforge/host backup create`.

Retention (pruned after every backup):

- Newest `TF_BACKUP_KEEP` (14) of scheduled + manual backups.
- Newest `TF_BACKUP_KEEP_UPGRADE` (5) of pre-upgrade + pre-restore backups.
- Leftover `.partial` folders are removed.

Folder: `TF_BACKUP_DIR`, default `<folder of the DB>/backups`. The host logs the folder at start, for example: `Backups: every 24h, keep 14 (+5 pre-upgrade) in …/backups`.

## DM panel: Party → "Backups & campaign file"

- A status line shows the last backup, the schedule, and retention.
- **Back up now** backs up the whole table, all campaigns.
- **Export campaign file** downloads `<campaign>-<date>.tfcampaign` (gzipped JSON, see below).
- **Import over this campaign…** replaces this campaign from a `.tfcampaign` file. A `pre-import` backup is taken first, and the user must confirm.
- **Backup list** shows only backups that contain this campaign. **Restore** asks for confirmation ("Replace current state") and then rolls back **only this campaign**. Other campaigns on the same computer are untouched. A `pre-restore` safety backup comes first, then the page reloads.

On the tables screen (campaign create page), **Import a campaign file** brings a campaign in from another computer. If the same campaign already exists there, you are offered to import it as a **separate copy**: fresh ids, "(copy)" suffix, and you become its DM.

## Campaign files (`.tfcampaign`)

The export does not depend on any fixed schema. Feature tables are created on demand, so new features are included automatically. The file contains:

- Rows of every table with a `campaign_id` (campaign, members, sessions, characters, maps, codex, shops, loot, handouts, settings, …).
- Rows of other tables whose `*_id` columns point at exported rows (event log by session, haggles by shop).
- Referenced upload files as base64: `/api/uploads/...`, private map images, handout images, and the campaign's `scenes/<id>/` and `npcs/<id>/` caches.
- Never: `users` (no password hashes), `catalogs`, or join codes.

Import rules (all enforced on the server):

- **Who can import:** any signed-in user can import a *new* campaign and becomes its DM. Replacing an existing campaign is allowed for its DM only (403 otherwise).
- **Integrity checks:**
  - Every row must belong to the file's campaign. A tampered file with rows for another campaign is rejected.
  - Rows are inserted with plain `INSERT`, so an id that already exists elsewhere aborts the whole import. Nothing is overwritten.
  - The import runs in one transaction.
- **Users:**
  - Users that don't exist on this computer are mapped to the importer (characters become theirs) and their memberships are dropped.
  - A **copy** import maps *everyone* to the importer.
  - Handout recipient lists are not remapped. Private handouts addressed to dropped players stay visible to the DM only.
- **Upload files:** files in shared upload folders are never overwritten, because their names are unique ids. The campaign's own scene and NPC caches are replaced.
- **Rules catalog:** the campaign's rules catalog must be installed. If not, the import fails with a clear message.

## Full-table restore (all campaigns)

This is done from the terminal only, so a single DM can't roll back everyone's campaigns:

```bash
cd packages/host
pnpm backup list                 # id, reason, sizes, campaigns, version
pnpm backup restore <backup-id>  # stage it
# restart Tableforge (Stop + start, or the launcher). At boot, before the DB opens:
#   current state → pre-restore backup, then DB + uploads copied back from the backup
pnpm backup cancel               # un-stage
```

The DM panel shows a note while a full restore is staged.

## API

| Route | Who |
| --- | --- |
| `GET /api/campaigns/:id/backups` → `{ backups, schedule, pendingFullRestore }` | DM |
| `POST /api/campaigns/:id/backups` → `{ backup }` (manual, whole table) | DM |
| `POST /api/campaigns/:id/backups/:backupId/restore` → `{ replaced, rows, files, safetyBackup }` | DM |
| `GET /api/campaigns/:id/bundle` → `.tfcampaign` download | DM |
| `POST /api/campaign-import[?replace=1 \| ?copy=1]` (raw file body, ≤512 MB) | signed in; replace = DM |

The older `GET /api/campaigns/:id/export` (readable JSON, no files) still exists.

## Tests

`packages/host/tests/backups.test.ts` covers:

- Online backup contents and manifest.
- Retention.
- Live campaign restore with a safety backup, and player 403s.
- Export/import across two instances: files, importer-as-DM, 409 on existing, replace, a stranger's 403, copy import, tampered-file rejection.
- Boot pre-upgrade backup and staged full restore.
- User mapping.

## Gaps

- Restoring a campaign reloads the DM's page. Players' phones pick up the new state on their next refresh, because there is no forced live push yet.
- Full-table restore is CLI-only by design.
- Backups stay on the same disk. Copy the backups folder elsewhere, for example with Syncthing or a USB stick, for off-machine safety.
