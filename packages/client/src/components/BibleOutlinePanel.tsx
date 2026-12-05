export function BibleOutlinePanel(props: {
  outline: string;
  bible: string;
  onOutline: (v: string) => void;
  onBible: (v: string) => void;
  /** The bible only reaches the AI in the human-bible / co-pilot modes. */
  showBible?: boolean;
}) {
  return (
    <div className="row">
      <div className="col">
        <label>
          Outline
          <textarea
            rows={6}
            style={{ width: "100%" }}
            value={props.outline}
            onChange={(e) => props.onOutline(e.target.value)}
            placeholder={"Optional — one beat per line, e.g.\n1. A stranger at the Yawning Portal\n2. The road to the old mine\n3. Goblins in the ruins"}
          />
        </label>
      </div>
      {props.showBible !== false && (
      <div className="col">
        <label>
          Campaign bible
          <textarea
            rows={6}
            style={{ width: "100%" }}
            value={props.bible}
            onChange={(e) => props.onBible(e.target.value)}
            placeholder={"Canon the AI must honor, e.g.\nThe mayor is secretly a doppelganger.\nThe old mine is cursed."}
          />
        </label>
      </div>
      )}
    </div>
  );
}
