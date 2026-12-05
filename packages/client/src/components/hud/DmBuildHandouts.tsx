import { useEffect, useState } from "react";
import { api } from "../../api";
import { handoutBus } from "../handouts/handoutBus";
import type { HandoutView } from "../handouts/types";

export function DmBuildHandouts(props: { campaignId: string }) {
  const [list, setList] = useState<HandoutView[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = () => {
    void api<{ handouts: HandoutView[] }>(`/api/campaigns/${props.campaignId}/handouts`)
      .then((r) => setList(r.handouts ?? []))
      .catch(() => undefined);
  };
  useEffect(() => {
    reload();
    return handoutBus.subscribe(reload);
  }, [props.campaignId]);

  return (
    <div className="dm-build-strip dm-build-handouts" data-testid="dm-build-handouts">
      <span className="dm-build-lbl">Handouts</span>
      {list.map((h) => (
        <button
          key={h.id}
          type="button"
          className={`dm-build-theme${h.shownOnTable ? " on" : ""}`}
          disabled={busy}
          title={h.shownOnTable ? "On the table — click to hide" : "Show on the table"}
          onClick={() => {
            setBusy(true);
            void api(`/api/campaigns/${props.campaignId}/handouts/${h.id}/table`, { method: "POST", body: JSON.stringify({ show: !h.shownOnTable }) })
              .then(() => handoutBus.poke())
              .finally(() => setBusy(false));
          }}
        >
          {h.title}
        </button>
      ))}
      <input className="dm-build-stage-name" value={title} maxLength={100} placeholder="Letter title" aria-label="Handout title" onChange={(e) => setTitle(e.target.value)} />
      <input className="dm-build-stage-name" value={body} maxLength={6000} placeholder="Write a letter…" aria-label="Handout body" onChange={(e) => setBody(e.target.value)} />
      <button
        type="button"
        disabled={busy || !body.trim()}
        onClick={() => {
          setBusy(true);
          void api(`/api/campaigns/${props.campaignId}/handouts`, {
            method: "POST",
            body: JSON.stringify({ kind: "letter", title: title.trim() || undefined, body: body.trim(), everyone: true }),
          })
            .then(() => {
              setTitle("");
              setBody("");
              handoutBus.poke();
            })
            .finally(() => setBusy(false));
        }}
      >
        Save letter
      </button>
      <span className="dm-build-trigger-preview">Kept in the journal. Use a rule to show one at the right moment.</span>
    </div>
  );
}
