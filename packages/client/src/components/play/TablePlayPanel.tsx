import { useEffect, useState } from "react";
import { api, apiUrl, getToken } from "../../api";

type Row = { label: string; weight: number };
type Track = { id: string; name: string; url: string };

/** DM: weighted tables, a deck, and a jukebox of files the DM uploaded. Nothing here is bundled music. */
export function TablePlayPanel(props: { campaignId: string }) {
  const [tables, setTables] = useState<{ id: string; name: string }[]>([]);
  const [name, setName] = useState("Rumors");
  const [rows, setRows] = useState("A quiet night, 1\nGoblins on the road, 2");
  const [revealed, setRevealed] = useState(false);
  const [result, setResult] = useState("");
  const [deckName, setDeckName] = useState("Deck");
  const [deckCards, setDeckCards] = useState("Ace\nKing\nQueen");
  const [decks, setDecks] = useState<{ id: string; name: string; cards: { id: string; text: string; holder: string | null; faceUp: boolean }[] }[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [msg, setMsg] = useState("");

  async function reload() {
    const [t, d, j] = await Promise.all([
      api<{ tables: { id: string; name: string }[] }>(`/api/campaigns/${props.campaignId}/tables`),
      api<{ decks: typeof decks }>(`/api/campaigns/${props.campaignId}/decks`),
      api<{ tracks: Track[] }>(`/api/campaigns/${props.campaignId}/jukebox`),
    ]);
    setTables(t.tables ?? []);
    setDecks(d.decks ?? []);
    setTracks(j.tracks ?? []);
  }
  useEffect(() => {
    void reload().catch(() => {});
  }, [props.campaignId]);

  function parseRows(text: string): Row[] {
    return text
      .split("\n")
      .map((line) => {
        const m = line.split(",");
        return { label: (m[0] ?? "").trim(), weight: Number(m[1]) || 1 };
      })
      .filter((r) => r.label);
  }

  return (
    <div className="panel" data-testid="table-play-panel">
      <h3>Tables, decks, jukebox</h3>
      <p className="muted">Rolls stay with you unless you mark the table as revealed. Upload your own audio. No music ships with the app.</p>
      {msg && <p className="muted">{msg}</p>}
      <label>
        Table name
        <input className="tf-input" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Rows (label, weight)
        <textarea rows={3} value={rows} onChange={(e) => setRows(e.target.value)} />
      </label>
      <label className="check-row">
        <input type="checkbox" checked={revealed} onChange={(e) => setRevealed(e.target.checked)} />
        <span>Show the result to the table</span>
      </label>
      <button
        type="button"
        onClick={() =>
          void api(`/api/campaigns/${props.campaignId}/tables`, { method: "POST", body: JSON.stringify({ name, rows: parseRows(rows), reveal: revealed }) })
            .then(() => reload())
            .catch((e: any) => setMsg(e.message))
        }
      >
        Save table
      </button>
      <ul>
        {tables.map((t) => (
          <li key={t.id}>
            {t.name}{" "}
            <button
              type="button"
              className="secondary"
              onClick={() =>
                void api<{ label: string }>(`/api/campaigns/${props.campaignId}/tables/${t.id}/roll`, { method: "POST", body: "{}" }).then((r) => setResult(`${t.name}: ${r.label}`))
              }
            >
              Roll
            </button>
          </li>
        ))}
      </ul>
      {result && (
        <p>
          <b>{result}</b>
        </p>
      )}

      <h3>Deck</h3>
      <input className="tf-input" value={deckName} onChange={(e) => setDeckName(e.target.value)} aria-label="Deck name" />
      <textarea rows={3} value={deckCards} onChange={(e) => setDeckCards(e.target.value)} aria-label="Cards, one per line" />
      <button type="button" onClick={() => void api(`/api/campaigns/${props.campaignId}/decks`, { method: "POST", body: JSON.stringify({ name: deckName, cards: deckCards.split("\n") }) }).then(() => reload())}>
        Create deck
      </button>
      {decks.map((d) => (
        <div key={d.id}>
          <b>{d.name}</b>{" "}
          <button type="button" className="secondary" onClick={() => void api(`/api/campaigns/${props.campaignId}/decks/${d.id}/shuffle`, { method: "POST", body: "{}" }).then(() => reload())}>
            Shuffle
          </button>{" "}
          <button type="button" className="secondary" onClick={() => void api(`/api/campaigns/${props.campaignId}/decks/${d.id}/deal`, { method: "POST", body: JSON.stringify({ n: 1 }) }).then(() => reload())}>
            Draw
          </button>
          <ul>
            {(d.cards ?? []).filter((c) => !c.faceUp).slice(0, 8).map((c) => (
              <li key={c.id}>
                {c.text}{" "}
                <button type="button" className="ghost" onClick={() => void api(`/api/campaigns/${props.campaignId}/decks/${d.id}/play`, { method: "POST", body: JSON.stringify({ cardId: c.id }) }).then(() => reload())}>
                  Play to table
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}

      <h3>Jukebox</h3>
      <input
        type="file"
        accept="audio/mpeg,audio/ogg,audio/wav,audio/webm"
        aria-label="Upload audio"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          void file.arrayBuffer().then((buf) =>
            fetch(apiUrl(`/api/campaigns/${props.campaignId}/jukebox?name=${encodeURIComponent(file.name)}`), {
              method: "POST",
              headers: { "content-type": file.type || "audio/mpeg", authorization: `Bearer ${getToken() ?? ""}` },
              body: buf,
            }).then(() => reload()),
          );
        }}
      />
      <ul>
        {tracks.map((t) => (
          <li key={t.id}>
            {t.name}{" "}
            <button type="button" className="secondary" onClick={() => void api(`/api/campaigns/${props.campaignId}/jukebox/play`, { method: "POST", body: JSON.stringify({ trackId: t.id, loop: true, volume: 0.7, fadeMs: 800 }) })}>
              Play
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="secondary" onClick={() => void api(`/api/campaigns/${props.campaignId}/jukebox/play`, { method: "POST", body: JSON.stringify({ stop: true }) })}>
        Stop
      </button>
    </div>
  );
}

/** Plays jukebox cues on this window. Mount it only on the table screen so the DM window stays quiet. */
export function useJukebox() {
  useEffect(() => {
    let audio: HTMLAudioElement | null = null;
    const on = (e: Event) => {
      const cue = (e as CustomEvent).detail;
      if (cue?.kind !== "jukebox") return;
      if (!audio) audio = new Audio();
      if (!cue.url) {
        audio.pause();
        return;
      }
      audio.src = cue.url;
      audio.loop = cue.loop === true;
      const target = Math.max(0, Math.min(1, Number(cue.volume) || 0.8));
      const fade = Math.max(0, Number(cue.fadeMs) || 0);
      audio.volume = fade ? 0 : target;
      void audio.play().catch(() => {});
      if (!fade) return;
      const t0 = performance.now();
      const step = (now: number) => {
        if (!audio) return;
        const f = Math.min(1, (now - t0) / fade);
        audio.volume = target * f;
        if (f < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    window.addEventListener("tf:jukebox", on);
    return () => {
      window.removeEventListener("tf:jukebox", on);
      audio?.pause();
    };
  }, []);
}
