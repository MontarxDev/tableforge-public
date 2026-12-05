import { useEffect, useState } from "react";
import { api } from "../../api";
import { JoinCard } from "./JoinCard";

/** First-run battle screen: the join code, scenes, a hero, and a map. */
export function TableStartCard(props: {
  campaignId: string;
  joinCode?: string | null;
  needsCharacter: boolean;
  onCreateHero: () => void;
  onMap: (map: any) => void;
}) {
  const [scenes, setScenes] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState<"blank" | "generate" | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    api<{ scenes?: { id?: string; name?: string; title?: string }[] }>(`/api/campaigns/${props.campaignId}/scenes`)
      .then((r) => {
        setScenes(
          (r.scenes ?? [])
            .map((s, i) => ({ id: s.id ?? String(i), name: s.name || s.title || "Scene" }))
            .slice(0, 6),
        );
      })
      .catch(() => setScenes([]));
  }, [props.campaignId]);

  async function make(mode: "blank" | "generate") {
    setBusy(mode);
    setErr("");
    try {
      const body = mode === "blank" ? { mode, biome: "dungeon", cols: 24, rows: 16, name: "Blank map" } : { mode, biome: "dungeon", name: "Generated map" };
      const r = await api<{ map: any }>(`/api/campaigns/${props.campaignId}/battlemaps`, { method: "POST", body: JSON.stringify(body) });
      props.onMap(r.map);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Could not make a map");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="table-start" data-testid="table-start" aria-label="Get started">
      <div className="table-start-copy">
        <h2>Get started</h2>
        <ol>
          <li>Share the join code. Players scan it or type it on this PC.</li>
          <li>{props.needsCharacter ? "Create a hero, or pick a ready-made one." : "A hero is at the table."}</li>
          <li>Open a scene, or put a map under the fight.</li>
        </ol>
        {props.needsCharacter && (
          <button type="button" onClick={props.onCreateHero}>
            Create a hero
          </button>
        )}
        {scenes.length > 0 && (
          <ul className="table-start-scenes" aria-label="Scenes">
            {scenes.map((s) => (
              <li key={s.id}>{s.name}</li>
            ))}
          </ul>
        )}
        <div className="table-start-maps">
          <button type="button" disabled={busy !== null} onClick={() => void make("blank")}>
            {busy === "blank" ? "Drawing…" : "Blank map"}
          </button>
          <button type="button" className="secondary" disabled={busy !== null} onClick={() => void make("generate")}>
            {busy === "generate" ? "Painting…" : "Generated map"}
          </button>
        </div>
        {err && <p className="error">{err}</p>}
      </div>
      <JoinCard campaignId={props.campaignId} isDm joinCode={props.joinCode} />
    </section>
  );
}
