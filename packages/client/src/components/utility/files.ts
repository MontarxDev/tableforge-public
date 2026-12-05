import { apiUrl, getToken } from "../../api";

/** Authenticated download (PDF / JSON) → opens or saves via a blob URL. */
export async function downloadAuthed(path: string, filename: string, open = false) {
  const r = await fetch(apiUrl(path), { headers: { authorization: `Bearer ${getToken() ?? ""}` } });
  if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error ?? `Download failed (${r.status})`);
  const blob = await r.blob();
  const url = URL.createObjectURL(blob);
  if (open) window.open(url, "_blank", "noopener");
  else {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
