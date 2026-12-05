import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { downloadCampaignFile, importCampaignFile } from "./campaignFiles";
import "./backups.css";

type Backup = { id: string; createdAt: string; reason: string; appVersion: string; dbBytes: number; uploadFiles: number; uploadBytes: number; campaignCount: number };
type Info = { backups: Backup[]; schedule: { intervalHours: number; keep: number; keepPreUpgrade: number; folder: string; last: string | null }; pendingFullRestore: { backupId: string } | null };

const REASON: Record<string, string> = { scheduled: "Scheduled", manual: "Manual", "pre-upgrade": "Before upgrade", "pre-restore": "Before restore", "pre-import": "Before import" };
const size = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
function when(iso: string) {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  const rel = mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : mins < 48 * 60 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} days ago`;
  return { rel, abs: d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) };
}

/** DM: backups (automatic + manual), restore this campaign, export/import a campaign file. */
export function DmBackupsPanel(props: { campaignId: string; campaignName?: string; onStatus: (m: string, isErr?: boolean) => void }) {
  const base = `/api/campaigns/${props.campaignId}`;
  const [info, setInfo] = useState<Info | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => api<Info>(`${base}/backups`).then(setInfo).catch((e) => props.onStatus(e.message, true)), [base]);
  useEffect(() => void load(), [load]);

  const run = async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key);
    try {
      const m = await fn();
      if (m) props.onStatus(m);
      await load();
    } catch (e: any) {
      props.onStatus(e.message, true);
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };
  const reloadSoon = () => setTimeout(() => window.location.reload(), 1400);

  const list = info?.backups ?? [];
  const shown = showAll ? list : list.slice(0, 5);
  const s = info?.schedule;
  return (
    <div className="bk">
      <div className="bk-status">
        <span className="bk-seal" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5l-8-3Zm-1.2 14.2-3.5-3.5 1.4-1.4 2.1 2.1 4.9-4.9 1.4 1.4-6.3 6.3Z" /></svg>
        </span>
        <span>
          <strong>{s?.last ? `Last backup ${when(s.last).rel}` : "No backups yet"}</strong>
          <small className="muted">
            {s ? (s.intervalHours > 0 ? `Automatic every ${s.intervalHours === 24 ? "day" : `${s.intervalHours} h`}` : "Automatic backups off") : "…"}
            {s ? ` · keeps ${s.keep} + ${s.keepPreUpgrade} before upgrades · database + uploads` : ""}
          </small>
        </span>
      </div>
      <div className="bk-actions">
        <button type="button" disabled={!!busy} onClick={() => run("now", async () => `Backed up (${size((await api<{ backup: Backup }>(`${base}/backups`, { method: "POST" })).backup.dbBytes)}).`)}>
          {busy === "now" ? "Backing up…" : "Back up now"}
        </button>
        <button type="button" className="secondary" disabled={!!busy} onClick={() => run("dl", async () => `Saved ${await downloadCampaignFile(props.campaignId)}`)}>
          {busy === "dl" ? "Preparing…" : "Export campaign file"}
        </button>
        <button type="button" className="ghost" disabled={!!busy} onClick={() => fileRef.current?.click()}>
          Import over this campaign…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".tfcampaign,application/gzip"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            if (!window.confirm(`Replace “${props.campaignName ?? "this campaign"}” with ${f.name}? A backup is taken first.`)) return;
            void run("imp", async () => {
              const r = await importCampaignFile(f, "replace");
              if (r.campaignId !== props.campaignId) return `Imported “${r.name}” as a separate table (find it under Your tables).`;
              reloadSoon();
              return `Restored “${r.name}” from file. Reloading…`;
            });
          }}
        />
      </div>
      {info?.pendingFullRestore && <p className="bk-note">A full restore of {info.pendingFullRestore.backupId} is staged and will be applied at the next start.</p>}
      {list.length > 0 && (
        <ol className="bk-list" aria-label="Backups">
          {shown.map((b) => {
            const w = when(b.createdAt);
            return (
              <li key={b.id} className={`bk-row r-${b.reason}`}>
                <span className="bk-when">
                  <strong title={w.abs}>{w.abs}</strong>
                  <small className="muted">
                    {w.rel} · {size(b.dbBytes + b.uploadBytes)} · {b.uploadFiles} files · v{b.appVersion}
                  </small>
                </span>
                <span className="bk-tag">{REASON[b.reason] ?? b.reason}</span>
                {confirm === b.id ? (
                  <span className="bk-confirm">
                    <button type="button" className="danger" disabled={!!busy} onClick={() => run(b.id, async () => {
                      await api(`${base}/backups/${b.id}/restore`, { method: "POST" });
                      reloadSoon();
                      return "Campaign restored. Reloading…";
                    })}>
                      {busy === b.id ? "Restoring…" : "Replace current state"}
                    </button>
                    <button type="button" className="ghost" onClick={() => setConfirm(null)}>Cancel</button>
                  </span>
                ) : (
                  <button type="button" className="secondary bk-restore" disabled={!!busy} onClick={() => setConfirm(b.id)}>
                    Restore
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {list.length > 5 && (
        <button type="button" className="ghost bk-more" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show fewer" : `Show all ${list.length}`}
        </button>
      )}
      <p className="muted bk-foot">Restoring rolls back only this campaign; a safety backup is taken first. Other tables on this computer are untouched.</p>
    </div>
  );
}
