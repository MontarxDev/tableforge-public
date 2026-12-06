import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MEDIA_USES, SCENE_MOODS, type MediaKind, type MediaUse } from "@tableforge/shared";
import { api, apiUrl, getToken } from "../../api";
import "./media.css";

type Person = { id: string; name: string; ownerUserId?: string | null };
type Assignment = { id: string; targetType: string; targetId: string; role: string };
type Asset = {
  id: string;
  name: string;
  mime: string;
  kind: MediaKind;
  use: MediaUse;
  bytes: number;
  tags: string[];
  url: string;
  ownerUserId: string;
  assignments: Assignment[];
};

const QUICK_MOODS: Array<[string, string]> = [
  ["tavern", "Tavern"],
  ["boss", "Boss fight"],
  ["combat", "Combat"],
  ["forest", "Forest"],
  ["dungeon", "Dungeon"],
  ["rest", "Rest"],
];

const MOOD_LABEL: Record<string, string> = {
  tavern: "Tavern",
  boss: "Boss fight",
  combat: "Combat",
  forest: "Forest",
  dungeon: "Dungeon",
  cave: "Cave",
  city: "City",
  storm: "Storm",
  rest: "Rest",
  camp: "Camp",
  victory: "Victory",
  tense: "Tense",
};

function hasFiles(e: DragEvent) {
  return [...(e.dataTransfer?.types ?? [])].includes("Files");
}

async function filesFromTransfer(dt: DataTransfer): Promise<File[]> {
  const items = [...dt.items];
  const entries = items.map((item) => (item as DataTransferItem & { webkitGetAsEntry?: () => any }).webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...dt.files];
  const out: File[] = [];
  const walk = async (entry: any) => {
    if (out.length >= 40) return;
    if (entry.isFile) out.push(await new Promise<File>((res, rej) => entry.file(res, rej)));
    else if (entry.isDirectory) {
      const reader = entry.createReader();
      const children: any[] = [];
      for (;;) {
        const part: any[] = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!part.length) break;
        children.push(...part);
      }
      for (const child of children) await walk(child);
    }
  };
  for (const entry of entries) await walk(entry);
  return out;
}

function postFiles(campaignId: string, files: File[], onProgress: (n: number) => void) {
  return new Promise<any>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", apiUrl(`/api/campaigns/${campaignId}/library`));
    const token = getToken();
    if (token) xhr.setRequestHeader("authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      let body: any = {};
      try {
        body = JSON.parse(xhr.responseText || "{}");
      } catch {
        body = { error: "The host could not read that upload." };
      }
      if (xhr.status === 401) reject(new Error("Sign in again, then drop the files."));
      else resolve(body);
    };
    xhr.onerror = () => reject(new Error("Upload failed. Nothing left this computer."));
    const fd = new FormData();
    for (const file of files) fd.append("files", file, file.name);
    xhr.send(fd);
  });
}

function kb(n: number) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function MediaLibraryHost(props: {
  campaignId: string;
  isDm: boolean;
  userId: string | null;
  characters: Person[];
  onPortrait?: (sheet: any) => void;
  onLibraryAudio?: () => void;
  onMood?: (mood: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [incoming, setIncoming] = useState<File[] | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [npcs, setNpcs] = useState<Person[]>([]);
  const [q, setQ] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const depth = useRef(0);

  const load = useCallback(async () => {
    const [lib, codex] = await Promise.all([
      api<{ assets: Asset[] }>(`/api/campaigns/${props.campaignId}/library`),
      props.isDm ? api<{ entries: Array<{ id: string; kind: string; title: string }> }>(`/api/campaigns/${props.campaignId}/codex`).catch(() => ({ entries: [] })) : Promise.resolve({ entries: [] }),
    ]);
    setAssets(lib.assets ?? []);
    setNpcs((codex.entries ?? []).filter((e) => e.kind === "npc").map((e) => ({ id: e.id, name: e.title })));
  }, [props.campaignId, props.isDm]);

  useEffect(() => {
    if (open) void load().catch((e) => setError(e.message ?? "Could not open the library."));
  }, [open, load]);

  const ingest = useCallback(
    async (files: File[]) => {
      const batch = files.filter((f) => f.size > 0).slice(0, 40);
      if (!batch.length) {
        setError("That drop was empty.");
        setOpen(true);
        return;
      }
      if (files.length > 40) setNote(`Added the first 40 of ${files.length} files. Drop the rest in another batch.`);
      setOpen(true);
      setError("");
      setProgress(0.02);
      try {
        const body = await postFiles(props.campaignId, batch, setProgress);
        setProgress(1);
        if (body.rejected?.length) setError(body.rejected.map((r: { name: string; error: string }) => `${r.name}: ${r.error}`).join(" "));
        else if (body.error && !body.assets?.length) setError(body.error);
        else setNote(batch.length === 1 ? `Added ${batch[0].name}.` : `Added ${body.assets?.length ?? batch.length} files.`);
        await load();
      } catch (e: any) {
        setError(e.message ?? "Upload failed.");
      } finally {
        setTimeout(() => setProgress(null), 400);
      }
    },
    [props.campaignId, load],
  );

  useEffect(() => {
    if (incoming?.length) {
      const files = incoming;
      setIncoming(null);
      void ingest(files);
    }
  }, [incoming, ingest]);

  useEffect(() => {
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current += 1;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      const dt = e.dataTransfer;
      if (!dt) return;
      void filesFromTransfer(dt).then((files) => {
        if (files.length) setIncoming(files);
      });
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return assets;
    return assets.filter((a) => `${a.name} ${a.tags.join(" ")} ${a.use} ${a.kind}`.toLowerCase().includes(needle));
  }, [assets, q]);

  const mine = props.characters.filter((c) => props.isDm || c.ownerUserId === props.userId);

  async function patch(asset: Asset, body: Record<string, unknown>) {
    setError("");
    const res = await api<{ asset: Asset }>(`/api/campaigns/${props.campaignId}/library/${asset.id}`, { method: "PATCH", body: JSON.stringify(body) });
    setAssets((list) => list.map((a) => (a.id === asset.id ? res.asset : a)));
  }

  async function assign(asset: Asset, targetType: string, targetId: string, role: string) {
    setError("");
    try {
      const res = await api<{ asset: Asset; sheet?: any }>(`/api/campaigns/${props.campaignId}/library/${asset.id}/assign`, {
        method: "POST",
        body: JSON.stringify({ targetType, targetId, role }),
      });
      setAssets((list) => list.map((a) => (a.id === asset.id ? res.asset : a)));
      if (res.sheet) props.onPortrait?.(res.sheet);
      if (targetType === "mood" && (role === "music" || role === "ambiance")) {
        await props.onLibraryAudio?.();
        props.onMood?.(targetId);
        setNote(`${asset.name} will play for ${MOOD_LABEL[targetId] ?? targetId}.`);
      } else if (targetType === "character") setNote(`Portrait set for ${mine.find((c) => c.id === targetId)?.name ?? "that character"}.`);
      else if (targetType === "npc") setNote("NPC portrait updated.");
      else if (targetType === "scene") setNote("Scene art updated.");
    } catch (e: any) {
      setError(e.message ?? "Could not assign that file.");
    }
  }

  async function giveHandout(asset: Asset) {
    setError("");
    try {
      const headers = new Headers();
      const token = getToken();
      if (token) headers.set("authorization", `Bearer ${token}`);
      const res = await fetch(apiUrl(asset.url), { credentials: "include", headers });
      if (!res.ok) throw new Error("Could not read that picture.");
      const blob = await res.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Could not read that picture."));
        reader.readAsDataURL(blob);
      });
      await api(`/api/campaigns/${props.campaignId}/handouts`, {
        method: "POST",
        body: JSON.stringify({
          kind: asset.use === "map" ? "map" : "image",
          title: asset.name.replace(/\.[a-z0-9]+$/i, ""),
          imageData: dataUrl,
          everyone: true,
        }),
      });
      setNote("Handout sent to the table.");
    } catch (e: any) {
      setError(e.message ?? "Could not send that handout.");
    }
  }

  async function replace(asset: Asset, file: File) {
    setError("");
    setProgress(0.2);
    try {
      const fd = new FormData();
      fd.append("file", file, file.name);
      const res = await api<{ asset: Asset }>(`/api/campaigns/${props.campaignId}/library/${asset.id}`, { method: "PUT", body: fd });
      setAssets((list) => list.map((a) => (a.id === asset.id ? res.asset : a)));
      setNote(`Replaced with ${file.name}.`);
    } catch (e: any) {
      setError(e.message ?? "Could not replace that file.");
    } finally {
      setProgress(null);
    }
  }

  async function remove(asset: Asset) {
    setError("");
    await api(`/api/campaigns/${props.campaignId}/library/${asset.id}`, { method: "DELETE" });
    setAssets((list) => list.filter((a) => a.id !== asset.id));
    setConfirmId(null);
    setNote(`Removed ${asset.name}.`);
  }

  const editable = (asset: Asset) => props.isDm || (asset.ownerUserId === props.userId && asset.use === "portrait");

  return (
    <>
      <button type="button" className="ml-launch" data-testid="open-media-library" onClick={() => setOpen(true)}>
        Media
      </button>
      {dragging && (
        <div className="ml-hover" data-testid="media-drop-overlay">
          Drop pictures, music, and other files
        </div>
      )}
      {open && (
        <div className="ml-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div
            className="ml-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="media-library-title"
            data-testid="media-library"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void filesFromTransfer(e.dataTransfer).then((files) => files.length && setIncoming(files));
            }}
          >
            <div className="ml-head">
              <div>
                <h2 id="media-library-title">Media library</h2>
                <p>
                  {props.isDm
                    ? "Drop pictures, music, folders, or other files. Then pick what each one is for."
                    : "You can add your own portrait. The Dungeon Master adds NPC and enemy images, maps, and music."}
                </p>
              </div>
              <button type="button" className="ml-x" aria-label="Close media library" onClick={() => setOpen(false)}>
                ×
              </button>
            </div>
            <div className="ml-drop" data-testid="media-drop">
              <div>
                <strong>Drop files here</strong>
                <p>PNG, JPG, WebP, GIF, SVG, MP3, OGG, WAV, FLAC, M4A, MP4, WebM, or PDF. Several files or a whole folder.</p>
              </div>
              <label className="ml-btn">
                Choose files
                <input data-testid="media-file" type="file" multiple hidden accept="image/*,audio/*,video/*,.pdf,.svg,.flac,.m4a,.ogg,.wav,.mp3" onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ""; if (list.length) void ingest(list); }} />
              </label>
              <label className="ml-btn quiet">
                Choose a folder
                <input data-testid="media-folder" type="file" multiple hidden {...({ webkitdirectory: "", directory: "" } as any)} onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ""; if (list.length) void ingest(list); }} />
              </label>
            </div>
            {progress != null && (
              <div className="ml-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} data-testid="media-progress">
                <span style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
            )}
            {error && <p className="ml-alert" role="alert" data-testid="media-error">{error}</p>}
            {note && !error && <p className="ml-note" role="status">{note}</p>}
            <div className="ml-tools">
              <input className="ml-input" data-testid="media-search" placeholder="Search names and tags" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the library" />
            </div>
            <ul className="ml-grid">
              {shown.map((asset) => (
                <li key={asset.id} className="ml-card" data-testid={asset.kind === "audio" ? "media-sound" : asset.kind === "image" ? "media-image" : "media-file-card"}>
                  <div className="ml-preview">
                    {asset.kind === "image" && <img src={asset.url} alt={asset.name} />}
                    {asset.kind === "audio" && <audio data-testid="media-audio" src={asset.url} controls preload="metadata" />}
                    {asset.kind === "video" && <video src={asset.url} controls />}
                    {asset.kind === "pdf" && <a href={asset.url} target="_blank" rel="noreferrer">Open PDF</a>}
                  </div>
                  <input className="ml-input" aria-label={`Name of ${asset.name}`} defaultValue={asset.name} disabled={!editable(asset)} onBlur={(e) => { if (e.target.value.trim() && e.target.value !== asset.name) void patch(asset, { name: e.target.value }); }} />
                  <div className="ml-meta">{kb(asset.bytes)} · {asset.kind}</div>
                  <div className="ml-uses" role="group" aria-label="What this file is for">
                    {MEDIA_USES[asset.kind].map((u) => (
                      <button key={u.id} type="button" className={`ml-chip${asset.use === u.id ? " on" : ""}`} disabled={!props.isDm && u.id !== "portrait"} onClick={() => void patch(asset, { use: u.id })}>
                        {u.label}
                      </button>
                    ))}
                  </div>
                  <input className="ml-input" aria-label={`Tags for ${asset.name}`} placeholder="Tags, separated by commas" defaultValue={asset.tags.join(", ")} disabled={!editable(asset)} onBlur={(e) => void patch(asset, { tags: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })} />
                  {asset.assignments.length > 0 && (
                    <div className="ml-assigned">
                      {asset.assignments.map((a) => (
                        <div key={a.id}>{labelFor(a, props.characters, npcs)}</div>
                      ))}
                    </div>
                  )}
                  {asset.kind === "image" && (props.isDm || asset.use === "portrait") && mine.length > 0 && (
                    <div className="ml-row">
                      <select className="ml-select" data-testid="portrait-character" aria-label="Character" defaultValue={mine[0]?.id} id={`who-${asset.id}`}>
                        {mine.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      <button type="button" className="ml-btn" data-testid="set-portrait" onClick={() => { const sel = document.getElementById(`who-${asset.id}`) as HTMLSelectElement | null; if (sel?.value) void assign(asset, "character", sel.value, "portrait"); }}>
                        Set portrait
                      </button>
                    </div>
                  )}
                  {props.isDm && asset.kind === "image" && (
                    <div className="ml-row">
                      {npcs.length > 0 && (
                        <>
                          <select className="ml-select" aria-label="NPC" defaultValue={npcs[0]?.id} id={`npc-${asset.id}`}>
                            {npcs.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
                          </select>
                          <button type="button" className="ml-btn quiet" onClick={() => { const sel = document.getElementById(`npc-${asset.id}`) as HTMLSelectElement | null; if (sel?.value) void assign(asset, "npc", sel.value, asset.use === "token" ? "token" : "portrait"); }}>
                            NPC portrait
                          </button>
                        </>
                      )}
                      <button type="button" className="ml-btn quiet" onClick={() => void assign(asset, "scene", "current", asset.use === "map" ? "map" : "scene")}>
                        {asset.use === "map" ? "Use as map" : "Use as scene art"}
                      </button>
                      {(asset.mime.startsWith("image/") && asset.mime !== "image/svg+xml") && (
                        <button type="button" className="ml-btn quiet" onClick={() => void giveHandout(asset)}>Give as handout</button>
                      )}
                    </div>
                  )}
                  {props.isDm && asset.kind === "audio" && (
                    <div className="ml-uses" aria-label="Play this for a mood">
                      {QUICK_MOODS.map(([id, label]) => (
                        <button key={id} type="button" className="ml-chip" data-testid={`mood-${id}`} onClick={() => void assign(asset, "mood", id, asset.use === "sfx" ? "sfx" : asset.use === "ambiance" ? "ambiance" : "music")}>
                          {label}
                        </button>
                      ))}
                      <select className="ml-select" aria-label="More moods" defaultValue="" onChange={(e) => { if (e.target.value) void assign(asset, "mood", e.target.value, asset.use === "ambiance" ? "ambiance" : "music"); e.target.value = ""; }}>
                        <option value="">More moods</option>
                        {SCENE_MOODS.filter((m) => !QUICK_MOODS.some(([id]) => id === m)).map((m) => <option key={m} value={m}>{MOOD_LABEL[m] ?? m}</option>)}
                      </select>
                    </div>
                  )}
                  {editable(asset) && (
                    <div className="ml-row">
                      <label className="ml-btn quiet">
                        Replace
                        <input type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void replace(asset, f); }} />
                      </label>
                      {confirmId === asset.id ? (
                        <>
                          <button type="button" className="ml-btn danger" data-testid="confirm-delete" onClick={() => void remove(asset)}>Delete forever</button>
                          <button type="button" className="ml-btn quiet" onClick={() => setConfirmId(null)}>Keep</button>
                        </>
                      ) : (
                        <button type="button" className="ml-btn quiet" onClick={() => setConfirmId(asset.id)}>Delete</button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {!shown.length && <p className="ml-meta">Nothing in the library yet.</p>}
          </div>
        </div>
      )}
    </>
  );
}

function labelFor(a: Assignment, characters: Person[], npcs: Person[]) {
  if (a.targetType === "mood") return `${MOOD_LABEL[a.targetId] ?? a.targetId} ${a.role === "ambiance" ? "ambiance" : a.role === "sfx" ? "sound" : "music"}`;
  if (a.targetType === "character") return `Portrait for ${characters.find((c) => c.id === a.targetId)?.name ?? "a character"}`;
  if (a.targetType === "npc") return `Portrait for ${npcs.find((n) => n.id === a.targetId)?.name ?? "an NPC"}`;
  if (a.targetType === "scene") return a.role === "map" ? "Map for the scene" : "Scene art";
  return a.role;
}
