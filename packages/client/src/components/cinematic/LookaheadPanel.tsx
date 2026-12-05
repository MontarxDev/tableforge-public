import { useEffect, useState } from "react";
import { api } from "../../api";

type Place = {
  id: string;
  kind: "location" | "npc";
  title: string;
  aliases: string[];
  brief: string;
  tags: string[];
  whenToUse: string;
  status: string;
  artUrl?: string | null;
  priority: number;
};

type LookaheadState = {
  plan: { places: Place[] };
  image?: { enabled?: boolean; keyConfigured?: boolean };
  emptyReason?: string | null;
  queue?: { depth: number; running: number };
};

/** DM look-ahead plan: upcoming locations + NPC portraits (players never see planned entries). */
export function LookaheadPanel(props: { campaignId: string }) {
  const [st, setSt] = useState<LookaheadState | null>(null);
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [kind, setKind] = useState<"location" | "npc">("location");
  const [busy, setBusy] = useState(false);

  const load = () =>
    api<LookaheadState>(`/api/campaigns/${props.campaignId}/lookahead`)
      .then(setSt)
      .catch(() => {});

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 8000);
    return () => clearInterval(t);
  }, [props.campaignId]);

  async function request() {
    if (!title.trim() || !brief.trim()) return;
    setBusy(true);
    try {
      await api(`/api/campaigns/${props.campaignId}/lookahead/request-art`, {
        method: "POST",
        body: JSON.stringify({
          title,
          brief,
          kind,
          aliases: [],
          tags: [kind],
          whenToUse: `When the party encounters ${title}`,
        }),
      });
      setTitle("");
      setBrief("");
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (!st) return null;
  const places = st.plan?.places ?? [];

  return (
    <div className="tf-card scene-panel lookahead-panel" data-testid="lookahead-panel">
      <h3>Look-ahead art</h3>
      <p className="muted">
        Pre-generate locations (pubs, lairs, dungeons, landmarks, manors) and notable NPC portraits. Players only see art after it is shown.
      </p>
      {st.emptyReason === "add_key" && (
        <p className="muted">Add an image API key in Image generation to paint look-ahead art.</p>
      )}
      {st.queue && st.queue.depth > 0 && (
        <p className="muted">Queue: {st.queue.depth} · running {st.queue.running}</p>
      )}
      <ul className="lookahead-list">
        {places.map((p) => (
          <li key={p.id} data-status={p.status}>
            <strong>
              [{p.kind}] {p.title}
            </strong>{" "}
            <span className="muted">{p.status}</span>
            {p.artUrl && <img src={p.artUrl} alt="" className="lookahead-thumb" />}
            <div className="muted small">{p.whenToUse || p.brief}</div>
          </li>
        ))}
        {!places.length && <li className="muted">No planned places yet — the AI DM updates this as the story unfolds.</li>}
      </ul>
      <div className="row">
        <select className="tf-select" value={kind} onChange={(e) => setKind(e.target.value as any)}>
          <option value="location">Location</option>
          <option value="npc">NPC portrait</option>
        </select>
        <input className="tf-input" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <textarea className="tf-input" placeholder="Visual brief" value={brief} onChange={(e) => setBrief(e.target.value)} rows={2} />
      <button type="button" className="tf-btn" disabled={busy || !title.trim() || !brief.trim()} onClick={() => void request()}>
        Request art
      </button>
    </div>
  );
}
