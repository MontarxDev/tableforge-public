import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import "./rulebooks.css";

type Book = {
  id: string;
  title: string;
  source: string;
  files: string[];
  bytes: number;
  edition: "2014" | "2024";
  editionSource: "user" | "folder" | "filename" | "content" | "guess";
  status: "queued" | "importing" | "ok" | "error" | "removed";
  progress?: string | null;
  error?: string | null;
  warnings: string[];
  counts: Record<string, number>;
  importedAt?: string | null;
};
type Listing = {
  booksDir: string;
  dataDir: string;
  watching: boolean;
  busy: boolean;
  books: Book[];
  skipped: Array<{ source: string; reason: string }>;
  editions: Record<"2014" | "2024", { catalogId: string; books: string[]; counts: Record<string, number> }>;
  error: string | null;
  supported: string[];
};

const COUNT_LABELS: Array<[string, string, string]> = [
  ["species", "species", "species"],
  ["class", "class", "classes"],
  ["subclass", "subclass", "subclasses"],
  ["background", "background", "backgrounds"],
  ["feat", "feat", "feats"],
  ["spell", "spell", "spells"],
  ["item", "magic item", "magic items"],
  ["monster", "creature", "creatures"],
  ["rule_chunk", "rules section", "rules sections"],
];

export function countLine(counts: Record<string, number>): string {
  const parts = COUNT_LABELS.filter(([k]) => counts[k]).map(([k, one, many]) => `${counts[k]} ${counts[k] === 1 ? one : many}`);
  return parts.length ? parts.join(" · ") : "Nothing found yet";
}

const EDITION_NOTE: Record<Book["editionSource"], string> = {
  user: "you chose this",
  folder: "from its folder",
  filename: "from the file name",
  content: "detected from the text",
  guess: "a guess — change it if it's wrong",
};

export function RulebooksPage({ onBack }: { onBack: () => void }) {
  const [data, setData] = useState<Listing | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [folder, setFolder] = useState("");
  const [editingFolder, setEditingFolder] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const d = await api<Listing>("/api/rulebooks");
      setData(d);
      setErr(null);
    } catch (e: any) {
      setErr(e.message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  // Imports run in the background: refresh while anything is queued or reading.
  const busy = Boolean(data?.busy || data?.books.some((b) => b.status === "queued" || b.status === "importing"));
  useEffect(() => {
    if (!busy) return;
    const t = window.setInterval(() => void load(), 1500);
    return () => window.clearInterval(t);
  }, [busy, load]);

  async function act(fn: () => Promise<Listing | any>, done?: string) {
    setWorking(true);
    setErr(null);
    setNote(null);
    try {
      const d = await fn();
      if (d?.books) setData(d);
      else await load();
      if (done) setNote(done);
    } catch (e: any) {
      setErr(e.message);
      await load();
    } finally {
      setWorking(false);
    }
  }

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const fd = new FormData();
    for (const f of Array.from(files)) fd.append("files", f, f.name);
    await act(() => api("/api/rulebooks/upload", { method: "POST", body: fd }), files.length === 1 ? `Added ${files[0].name}.` : `Added ${files.length} files.`);
    if (fileRef.current) fileRef.current.value = "";
  }

  const live = data?.books.filter((b) => b.status !== "removed") ?? [];
  const removed = data?.books.filter((b) => b.status === "removed") ?? [];

  return (
    <main className="layout rulebooks" data-testid="rulebooks-page">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <h1 style={{ margin: 0 }}>Rulebooks</h1>
        <button type="button" className="secondary" onClick={onBack}>
          Back to campaigns
        </button>
      </div>
      <p className="muted">
        Add the D&amp;D books you own, and Tableforge learns their species, classes, spells, items and rules. The DM uses them to answer
        rules questions, the character builder offers them, and the cheat checks know them. Everything stays on this computer — nothing
        is uploaded or shared.
      </p>

      <section className="panel rb-add" aria-labelledby="rb-add-h">
        <h2 id="rb-add-h">Add books</h2>
        <p>
          Drop files into your Books folder, or pick them here. Tableforge reads <strong>PDF</strong>, <strong>Markdown</strong>,{" "}
          <strong>HTML</strong> and <strong>plain text</strong>, plus <strong>photos or scans</strong> of pages. A book split into many
          files can go in its own folder. Put books in a folder named <code>2014</code> or <code>2024</code> to set the rules edition, or
          let Tableforge work it out.
        </p>
        <div className="row rb-actions">
          <label className="rb-file">
            <input
              ref={fileRef}
              type="file"
              multiple
              accept={(data?.supported ?? [".pdf", ".md", ".html", ".txt"]).join(",")}
              onChange={(e) => void upload(e.target.files)}
              disabled={working}
              data-testid="rb-upload"
              aria-label="Choose book files to add"
            />
            <span className="button-like">Choose files…</span>
          </label>
          <button type="button" className="secondary" disabled={working} onClick={() => act(() => api("/api/rulebooks/scan", { method: "POST" }), "Checked the Books folder.")} data-testid="rb-scan">
            Check folder now
          </button>
        </div>
        <div className="rb-folder">
          <span className="muted">Books folder:</span>{" "}
          {editingFolder ? (
            <form
              className="row"
              style={{ display: "inline-flex", gap: 6 }}
              onSubmit={(e) => {
                e.preventDefault();
                void act(() => api("/api/rulebooks/folder", { method: "PUT", body: JSON.stringify({ path: folder }) }), "Books folder changed.").then(() => setEditingFolder(false));
              }}
            >
              <input aria-label="Books folder path" value={folder} onChange={(e) => setFolder(e.target.value)} style={{ minWidth: 260 }} />
              <button type="submit" disabled={working}>
                Save
              </button>
              <button type="button" className="ghost" onClick={() => setEditingFolder(false)}>
                Cancel
              </button>
            </form>
          ) : (
            <>
              <code data-testid="rb-folder">{data?.booksDir ?? "…"}</code>{" "}
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setFolder(data?.booksDir ?? "");
                  setEditingFolder(true);
                }}
              >
                Change
              </button>
              {data && !data.watching && <small className="muted"> (new files are picked up when you press Check folder now)</small>}
            </>
          )}
        </div>
      </section>

      <div aria-live="polite" className="rb-status">
        {err && (
          <p className="notice error" role="alert">
            {err}
          </p>
        )}
        {data?.error && <p className="notice error">{data.error}</p>}
        {note && <p className="notice">{note}</p>}
      </div>

      {data && (
        <section className="rb-editions" aria-label="What your campaigns see">
          {(["2024", "2014"] as const).map((ed) => (
            <div key={ed} className="panel rb-edition">
              <h3>{ed} rules</h3>
              <p className="muted">{data.editions[ed].books.length ? `SRD + ${data.editions[ed].books.join(", ")}` : "SRD only (no books imported yet)"}</p>
              <small>{countLine(data.editions[ed].counts)}</small>
            </div>
          ))}
        </section>
      )}

      <section aria-labelledby="rb-list-h">
        <h2 id="rb-list-h">Your books</h2>
        {!data && !err && <p className="muted">Loading…</p>}
        {data && live.length === 0 && <p className="muted" data-testid="rb-empty">No books yet. Add one above.</p>}
        <ul className="rb-list">
          {live.map((b) => (
            <li key={b.id} className={`panel rb-book rb-${b.status}`} data-testid={`rb-book-${b.id}`}>
              <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <div>
                  <strong>{b.title}</strong> <small className="muted">{b.files.length > 1 ? `${b.files.length} files` : b.source}</small>
                </div>
                <label className="rb-ed">
                  Rules edition{" "}
                  <select
                    value={b.edition}
                    disabled={working || b.status === "importing" || b.status === "queued"}
                    onChange={(e) => act(() => api(`/api/rulebooks/${encodeURIComponent(b.id)}`, { method: "PUT", body: JSON.stringify({ edition: e.target.value }) }), `${b.title} now counts as ${e.target.value} rules.`)}
                  >
                    <option value="2024">2024</option>
                    <option value="2014">2014</option>
                  </select>{" "}
                  <small className="muted">({EDITION_NOTE[b.editionSource]})</small>
                </label>
              </div>
              {b.status === "ok" && <p className="rb-counts">{countLine(b.counts)}</p>}
              {(b.status === "queued" || b.status === "importing") && (
                <p className="rb-progress" role="status">
                  {b.progress || "Importing…"}
                </p>
              )}
              {b.status === "error" && (
                <p className="notice error" data-testid="rb-error">
                  {b.error}
                </p>
              )}
              {b.warnings.length > 0 && b.status === "ok" && (
                <ul className="rb-warnings">
                  {b.warnings.map((w) => (
                    <li key={w}>
                      <small className="muted">{w}</small>
                    </li>
                  ))}
                </ul>
              )}
              <div className="row rb-actions">
                <button type="button" className="secondary" disabled={working || b.status === "importing" || b.status === "queued"} onClick={() => act(() => api(`/api/rulebooks/${encodeURIComponent(b.id)}/reimport`, { method: "POST" }), `Re-imported ${b.title}.`)}>
                  Re-import
                </button>
                <button
                  type="button"
                  className="ghost"
                  disabled={working || b.status === "importing"}
                  onClick={() => {
                    if (window.confirm(`Remove ${b.title} from Tableforge? Your file stays in the Books folder; you can import it again later.`)) void act(() => api(`/api/rulebooks/${encodeURIComponent(b.id)}`, { method: "DELETE" }), `Removed ${b.title}.`);
                  }}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
        {removed.length > 0 && (
          <>
            <h3>Removed</h3>
            <p className="muted">These files are still in your Books folder, but Tableforge ignores them.</p>
            <ul className="rb-list">
              {removed.map((b) => (
                <li key={b.id} className="panel rb-book rb-removed">
                  <strong>{b.title}</strong>{" "}
                  <button type="button" className="secondary" disabled={working} onClick={() => act(() => api(`/api/rulebooks/${encodeURIComponent(b.id)}/restore`, { method: "POST" }), `Importing ${b.title} again.`)}>
                    Import again
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {data && data.skipped.length > 0 && (
          <>
            <h3>Files Tableforge can't read</h3>
            <ul className="rb-skipped">
              {data.skipped.map((s) => (
                <li key={s.source}>
                  <code>{s.source}</code> — {s.reason}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <p className="muted rb-legal">
        <small>Only add books you own. Tableforge keeps what it reads in its private data folder on this computer and never shares it.</small>
      </p>
    </main>
  );
}
