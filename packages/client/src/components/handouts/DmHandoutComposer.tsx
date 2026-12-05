import { useState } from "react";
import { api } from "../../api";
import { itemArtUrl } from "@tableforge/shared";
import { HandoutCard } from "./HandoutCard";
import { handoutBus } from "./handoutBus";
import type { HandoutView } from "./types";
import "./handouts.css";

const KINDS = [
  { id: "letter", label: "Letter" },
  { id: "image", label: "Picture" },
  { id: "map", label: "Map snippet" },
  { id: "item", label: "Item card" },
] as const;

/** Shrink big uploads in the browser (max 1600px, WebP) so phones load them fast. */
async function toDataUrl(file: File): Promise<string> {
  const raw = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error("Could not read the image"));
    r.readAsDataURL(file);
  });
  if (file.type === "image/gif") return raw;
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("Not an image"));
    i.src = raw;
  });
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  if (scale === 1 && file.size < 1.5e6) return raw;
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/webp", 0.86);
}

/** DM: write a letter, share a picture or map snippet, or show an item card to one player, a few, or everyone. */
export function DmHandoutComposer(props: { campaignId: string; sessionId: string | null; party: Array<{ id: string; name: string }>; catalogItems: any[]; onStatus: (m: string, err?: boolean) => void }) {
  const [kind, setKind] = useState<(typeof KINDS)[number]["id"]>("letter");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [signature, setSignature] = useState("");
  const [image, setImage] = useState<string | null>(null);
  const [itemSlug, setItemSlug] = useState("");
  const [giveItem, setGiveItem] = useState(false);
  const [to, setTo] = useState<string[]>([]);
  const [table, setTable] = useState(false);
  const [busy, setBusy] = useState(false);
  const item = props.catalogItems.find((i) => i.slug === itemSlug);
  const preview: HandoutView = {
    id: "preview",
    kind,
    title: title || (kind === "item" ? item?.name ?? "Item" : kind === "letter" ? "A letter" : kind === "map" ? "A map" : "A picture"),
    body,
    signature,
    imageUrl: image,
    item: item ? { slug: item.slug, name: item.name, category: item.data?.category ?? "gear", rarity: item.data?.rarity ?? null, text: "", artUrl: itemArtUrl(item.slug, { category: item.data?.category, name: item.name }) } : null,
    everyone: !to.length,
    toNames: [],
    shownOnTable: table,
    seen: false,
    createdAt: "",
  };
  const ready = kind === "letter" ? body.trim().length > 0 : kind === "item" ? Boolean(item) : Boolean(image);
  async function send() {
    setBusy(true);
    try {
      await api(`/api/campaigns/${props.campaignId}/handouts`, {
        method: "POST",
        body: JSON.stringify({ kind, title: title || undefined, body, signature, imageData: kind === "item" ? null : image, itemSlug: kind === "item" ? itemSlug : null, giveItem, characterIds: to, everyone: !to.length, showOnTable: table, sessionId: props.sessionId }),
      });
      props.onStatus(`Handout sent to ${to.length ? props.party.filter((p) => to.includes(p.id)).map((p) => p.name).join(", ") : "everyone"}`);
      setTitle("");
      setBody("");
      setImage(null);
      setItemSlug("");
      setSignature("");
      setGiveItem(false);
      setTable(false); // never carry "show to table" over to the next (maybe private) handout
      setTo([]);
      handoutBus.poke();
    } catch (e: any) {
      props.onStatus(e.message, true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ho-compose">
      <div className="eco-tabs" role="tablist" aria-label="Handout type">
        {KINDS.map((k) => (
          <button key={k.id} type="button" role="tab" aria-selected={kind === k.id} onClick={() => setKind(k.id)}>
            {k.label}
          </button>
        ))}
      </div>
      <input placeholder="Title (e.g. A sealed letter from the Baron)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" />
      {kind === "letter" && (
        <>
          <textarea rows={5} placeholder="Write it in-world. Blank lines start new paragraphs." value={body} onChange={(e) => setBody(e.target.value)} aria-label="Letter text" />
          <input placeholder="Signature (e.g. — Baron Aldric Vey)" value={signature} onChange={(e) => setSignature(e.target.value)} aria-label="Signature" />
        </>
      )}
      {(kind === "image" || kind === "map") && (
        <>
          <label className="ho-upload">
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={async (e) => e.target.files?.[0] && setImage(await toDataUrl(e.target.files[0]).catch((er) => (props.onStatus(er.message, true), null)))} />
            <span>{image ? "Replace image" : kind === "map" ? "Upload a map snippet" : "Upload a picture"}</span>
          </label>
          <input placeholder="Caption (optional)" value={body} onChange={(e) => setBody(e.target.value)} aria-label="Caption" />
        </>
      )}
      {kind === "item" && (
        <>
          <select className="tf-select" value={itemSlug} onChange={(e) => setItemSlug(e.target.value)} aria-label="Item">
            <option value="">Choose an SRD item…</option>
            {props.catalogItems.map((it) => (
              <option key={it.slug} value={it.slug}>
                {it.name}
              </option>
            ))}
          </select>
          <label className="check-row">
            <input type="checkbox" checked={giveItem} onChange={(e) => setGiveItem(e.target.checked)} disabled={!to.length} />
            <span>Also put it in their pack{to.length ? "" : " (choose who first)"}</span>
          </label>
        </>
      )}
      <div className="ho-to" role="group" aria-label="Recipients">
        <button type="button" aria-pressed={!to.length} onClick={() => setTo([])}>
          Everyone
        </button>
        {props.party.map((p) => (
          <button key={p.id} type="button" aria-pressed={to.includes(p.id)} onClick={() => setTo(to.includes(p.id) ? to.filter((x) => x !== p.id) : [...to, p.id])}>
            {p.name}
          </button>
        ))}
      </div>
      <label className="check-row">
        <input type="checkbox" checked={table} onChange={(e) => setTable(e.target.checked)} />
        <span>Show to table (shared screen; everyone will see it)</span>
      </label>
      {ready && (
        <div className="ho-preview" aria-label="Preview">
          <HandoutCard h={preview} size="mini" />
        </div>
      )}
      <button type="button" disabled={!ready || busy} onClick={send}>
        {busy ? "Sending…" : to.length ? `Slip it to ${to.length === 1 ? props.party.find((p) => p.id === to[0])?.name : `${to.length} players`}` : "Give to the table"}
      </button>
    </div>
  );
}
