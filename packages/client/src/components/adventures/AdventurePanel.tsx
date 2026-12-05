import { useEffect, useState } from "react";
import { api } from "../../api";
import "./adventures.css";

type DmAdventure = {
  id: string;
  title: string;
  tagline: string;
  began: boolean;
  scene: { id: string; title: string } | null;
  visited: string[];
  scenes: { id: string; title: string; readAloud: string; dm: string; encounterIds: string[]; next: { scene: string; when: string }[] }[];
  /** Phase 2.2: travel the engine noticed but wasn't sure about → one-tap chip. */
  travelSuggestion?: { sceneId: string; title: string; reason: string; deferred?: boolean } | null;
  /** Phase 2.2: a pending roll holds scene changes. */
  hold?: { message: string; pending: { id: string; characterName: string; summary: string }[] } | null;
};

/**
 * DM controls for a starter adventure: begin it, see the current scene's read-aloud and notes,
 * and jump to any scene (builds its map, foes, backdrop, music and handouts; narrates the read-aloud).
 */
/** DM only: does this campaign run a starter adventure? (Decides whether the phone gets an Adventure tab.) */
export function useHasAdventure(campaignId: string, enabled: boolean, version?: number) {
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!enabled) return setHas(false);
    let live = true;
    api<{ adventure: { id: string } | null }>(`/api/campaigns/${campaignId}/adventure`)
      .then((r) => live && setHas(Boolean(r.adventure)))
      .catch(() => live && setHas(false));
    return () => {
      live = false;
    };
  }, [campaignId, enabled, version]);
  return has;
}

export function AdventurePanel({ campaignId, sessionId, version, variant }: { campaignId: string; sessionId: string | null; version?: number; variant?: "phone" }) {
  const [adv, setAdv] = useState<DmAdventure | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const load = () =>
    api<{ adventure: DmAdventure | null }>(`/api/campaigns/${campaignId}/adventure`)
      .then((r) => setAdv(r.adventure))
      .catch(() => setAdv(null));
  useEffect(() => {
    void load();
  }, [campaignId, sessionId, version]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!adv) return null;

  async function go(sceneId?: string, opts: { narrate?: boolean } = {}) {
    setBusy(true);
    setMsg("");
    try {
      let force = false;
      if (adv?.began && adv.hold?.pending?.length) {
        // A roll is still waiting: moving now would play its result in the wrong place.
        if (!window.confirm(`${adv.hold.message}\n\nMove the scene anyway?`)) return;
        force = true;
      }
      const r = await api<any>(`/api/campaigns/${campaignId}/adventure/scene`, { method: "POST", body: JSON.stringify({ sceneId, ...(opts.narrate === false ? { narrate: false } : {}), ...(force ? { force: true } : {}) }) });
      setMsg(`${r.scene.title}${r.map ? ` — map “${r.map.name}”` : ""}${r.placed?.length ? `, ${r.placed.length} tokens` : ""}${r.handouts?.length ? `, handout: ${r.handouts.join(", ")}` : ""}.`);
      await load();
    } catch (e: any) {
      setMsg(e.message ?? "Failed");
    } finally {
      setBusy(false);
    }
  }
  async function dismissTravel() {
    await api(`/api/campaigns/${campaignId}/adventure/travel/dismiss`, { method: "POST" }).catch(() => {});
    await load();
  }
  const cur = adv.scenes.find((s) => s.id === adv.scene?.id) ?? null;
  const sug = adv.travelSuggestion;
  const nextIds = new Set(cur?.next.map((n) => n.scene) ?? []);
  return (
    <details className={`panel adv-panel${variant === "phone" ? " adv-phone" : ""}`} open>
      <summary>
        <span>Adventure</span> <small className="muted">{adv.title}</small>
      </summary>
      {!adv.began ? (
        <div className="adv-begin">
          <p className="muted">{adv.tagline}</p>
          <button type="button" disabled={busy} onClick={() => go()}>
            {busy ? "Setting the stage…" : "Begin adventure"}
          </button>
        </div>
      ) : (
        cur && (
          <div className="adv-current">
            <div className="adv-scene-title">{cur.title}</div>
            <details>
              <summary>Read-aloud</summary>
              <p className="adv-read">{cur.readAloud}</p>
            </details>
            <details>
              <summary>DM notes</summary>
              <p className="adv-dm">{cur.dm}</p>
            </details>
          </div>
        )
      )}
      {adv.hold?.pending?.length ? (
        <p className="adv-hold" role="status">
          ⏳ Scene held — waiting on {adv.hold.pending.map((p) => `${p.characterName}'s roll (${p.summary})`).join("; ")}.
        </p>
      ) : null}
      {sug && sug.sceneId !== adv.scene?.id && (
        <div className="adv-travel" role="group" aria-label="Scene travel">
          <span>
            Move to <strong>{sug.title}</strong>?{sug.deferred && adv.hold?.pending?.length ? <em className="muted"> (after the pending roll)</em> : null}
          </span>
          <button type="button" className="small" disabled={busy} onClick={() => void go(sug.sceneId, { narrate: false })} title={sug.reason}>
            Move
          </button>
          <button type="button" className="secondary small" disabled={busy} onClick={() => void dismissTravel()}>
            Stay
          </button>
        </div>
      )}
      <ol className="adv-scenes">
        {adv.scenes.map((s) => (
          <li key={s.id} className={`${s.id === adv.scene?.id ? "cur" : ""}${adv.visited.includes(s.id) ? " seen" : ""}${nextIds.has(s.id) ? " next" : ""}`}>
            <span>{s.title}</span>
            {s.id !== adv.scene?.id && (
              <button type="button" className="secondary" disabled={busy} onClick={() => go(s.id)} title={cur?.next.find((n) => n.scene === s.id)?.when ?? "Jump to this scene"}>
                {nextIds.has(s.id) ? "Go →" : "Go"}
              </button>
            )}
          </li>
        ))}
      </ol>
      {msg && (
        <p className="muted adv-msg" role="status">
          {msg}
        </p>
      )}
    </details>
  );
}
