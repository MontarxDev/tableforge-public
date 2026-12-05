import { useEffect, useRef, useState } from "react";
import { api, apiUrl } from "../../api";

type Entry = {
  id: string;
  kind: string;
  name: string;
  aliases: string[];
  tags: string[];
  brief: string;
  whenToUse: string;
  source: string;
  url: string;
  links?: Record<string, string | null>;
  score?: number;
};

const KINDS = ["", "location", "npc", "monster", "item", "map", "token", "handout", "other"] as const;

/** DM shared art library browser — search, upload, replace, pin to scene. Reused across campaigns. */
export function ArtLibraryPanel(props: { campaignId: string; sessionId: string | null }) {
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [name, setName] = useState("");
  const [aliases, setAliases] = useState("");
  const [tags, setTags] = useState("");
  const [whenToUse, setWhenToUse] = useState("");
  const [uploadKind, setUploadKind] = useState("location");
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    const params = new URLSearchParams();
    if (kind) params.set("kind", kind);
    if (q.trim()) params.set("q", q.trim());
    params.set("campaignId", props.campaignId);
    const r = await api<{ entries: Entry[] }>(`/api/art-library?${params}`);
    setEntries(r.entries ?? []);
  };

  useEffect(() => {
    void load().catch(() => {});
  }, [props.campaignId, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  async function search() {
    setBusy(true);
    setMsg("");
    try {
      await load();
    } catch (e: any) {
      setMsg(e.message ?? "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function upload() {
    const file = fileRef.current?.files?.[0];
    if (!file || !name.trim()) {
      setMsg("Name and file required");
      return;
    }
    setBusy(true);
    setMsg("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", uploadKind);
      fd.append("name", name.trim());
      fd.append("aliases", aliases);
      fd.append("tags", tags);
      fd.append("whenToUse", whenToUse || `When the party encounters ${name.trim()}`);
      fd.append("brief", whenToUse);
      fd.append("campaignId", props.campaignId);
      const res = await fetch(apiUrl("/api/art-library/upload"), { method: "POST", body: fd, credentials: "include" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? res.statusText);
      setMsg("Uploaded");
      setName("");
      setAliases("");
      setTags("");
      setWhenToUse("");
      if (fileRef.current) fileRef.current.value = "";
      await load();
    } catch (e: any) {
      setMsg(e.message ?? "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  async function showOnTable(entry: Entry) {
    setBusy(true);
    setMsg("");
    try {
      await api(`/api/campaigns/${props.campaignId}/table-reveal`, {
        method: "POST",
        body: JSON.stringify({ imageUrl: entry.url, title: entry.name }),
      });
      setMsg("Showing on the table screen.");
    } catch (e: any) {
      setMsg(e.message ?? "Couldn't show on the table");
    } finally {
      setBusy(false);
    }
  }

  async function pin(id: string) {
    setBusy(true);
    try {
      await api(`/api/campaigns/${props.campaignId}/art-library/pin`, {
        method: "POST",
        body: JSON.stringify({ libraryId: id, target: "scene", sessionId: props.sessionId }),
      });
      setMsg("Pinned to scene");
    } catch (e: any) {
      setMsg(e.message ?? "Pin failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="tf-card scene-panel art-library-panel" data-testid="art-library-panel">
      <h3>Art library</h3>
      <p className="muted">
        Shared across campaigns. Search by name, alias, or tag. Upload maps, tokens, and handout images once and reuse them.
      </p>
      <div className="row">
        <select className="tf-select" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Filter kind">
          {KINDS.map((k) => (
            <option key={k || "all"} value={k}>
              {k || "All kinds"}
            </option>
          ))}
        </select>
        <input className="tf-input" placeholder="Search name or alias" value={q} onChange={(e) => setQ(e.target.value)} data-testid="art-library-search" />
        <button type="button" className="tf-btn" disabled={busy} onClick={() => void search()}>
          Search
        </button>
      </div>
      <ul className="art-lib-list">
        {entries.map((e) => (
          <li key={e.id}>
            <img src={e.url} alt="" className="art-lib-thumb" />
            <div>
              <strong>
                [{e.kind}] {e.name}
              </strong>{" "}
              <span className="muted">{e.source}</span>
              {e.score != null && <span className="muted"> · score {e.score}</span>}
              <div className="muted small">{e.whenToUse || e.brief}</div>
              {!!e.aliases?.length && <div className="muted small">aka {e.aliases.join(", ")}</div>}
              <button type="button" className="tf-btn ghost" disabled={busy} onClick={() => void showOnTable(e)}>
                Show on table
              </button>
              <button type="button" className="tf-btn ghost" disabled={busy} onClick={() => void pin(e.id)}>
                Pin to scene
              </button>
            </div>
          </li>
        ))}
        {!entries.length && <li className="muted">No entries yet — upload below or let look-ahead generate.</li>}
      </ul>
      <h4>Upload</h4>
      <div className="row">
        <select className="tf-select" value={uploadKind} onChange={(e) => setUploadKind(e.target.value)}>
          <option value="location">Location</option>
          <option value="npc">NPC</option>
          <option value="monster">Monster</option>
          <option value="item">Item</option>
          <option value="map">Map</option>
          <option value="token">Token</option>
          <option value="handout">Handout</option>
          <option value="other">Other</option>
        </select>
        <input className="tf-input" placeholder="Canonical name" value={name} onChange={(e) => setName(e.target.value)} data-testid="art-upload-name" />
      </div>
      <input className="tf-input" placeholder="Aliases (comma-separated)" value={aliases} onChange={(e) => setAliases(e.target.value)} />
      <input className="tf-input" placeholder="Tags" value={tags} onChange={(e) => setTags(e.target.value)} />
      <input className="tf-input" placeholder="When to use (one line)" value={whenToUse} onChange={(e) => setWhenToUse(e.target.value)} />
      <input ref={fileRef} type="file" accept="image/*" data-testid="art-upload-file" />
      <button type="button" className="tf-btn" disabled={busy} onClick={() => void upload()}>
        Upload to library
      </button>
      {msg && <p className="muted">{msg}</p>}
    </div>
  );
}
