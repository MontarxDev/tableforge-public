export type View = "player" | "table" | "full";

/** Segmented control for which screen this device shows. */
export function ViewSwitcher(props: { view: View; onView: (v: View) => void; isDm: boolean }) {
  const opts: { v: View; label: string; hint: string }[] = [
    { v: "player", label: "Player screen", hint: "Your sheet, dice and chat — made for phones" },
    { v: "table", label: "Table screen", hint: "Shared TV/laptop view: narration, initiative, party" },
    { v: "full", label: props.isDm ? "DM / Full table" : "Full table", hint: props.isDm ? "DM controls on tablet or desktop (alias: ?view=dm)" : "Everything on one big screen" },
  ];
  return (
    <div className="view-switch" role="radiogroup" aria-label="Screen">
      {opts.map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={props.view === o.v} title={o.hint} className={props.view === o.v ? "on" : ""} onClick={() => props.onView(o.v)}>
          <span className="view-switch-long">{o.label}</span>
          <span className="view-switch-short">{o.v === "player" ? "Player" : o.v === "table" ? "Table" : props.isDm ? "DM" : "Full"}</span>
        </button>
      ))}
    </div>
  );
}
