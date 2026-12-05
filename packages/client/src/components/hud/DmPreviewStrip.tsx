export function DmPreviewStrip(props: {
  sending: boolean;
  onSending: (v: boolean) => void;
  playerCount: number;
  viewerLabel?: string;
}) {
  return (
    <div className="dm-preview-strip" data-testid="dm-preview-strip">
      <h1>Player-screen preview</h1>
      <div className="ex">
        Exactly what the table can see. Fog hides anything you have not revealed
        {props.viewerLabel ? ` · ${props.viewerLabel}` : ""}.
      </div>
      <span className="dm-view-meta">Send to players</span>
      <button
        type="button"
        className={`dm-toggle${props.sending ? " on" : ""}`}
        role="switch"
        aria-checked={props.sending}
        data-testid="dm-preview-send"
        onClick={() => props.onSending(!props.sending)}
      >
        <i />
      </button>
      <span className="dm-preview-state">
        {props.sending ? `On · ${props.playerCount} player${props.playerCount === 1 ? " is" : "s are"} watching` : "Off · preview only"}
      </span>
    </div>
  );
}
