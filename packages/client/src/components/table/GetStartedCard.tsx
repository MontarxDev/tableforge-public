/**
 * First thing a new DM sees after "Create & get join code": share the code,
 * make a hero, then begin. Hides once both are done, or when dismissed.
 */
export function shouldShowGetStarted(opts: { needsCharacter: boolean; hasGuests: boolean; dismissed: boolean }): boolean {
  if (opts.dismissed) return false;
  return opts.needsCharacter || !opts.hasGuests;
}

export function GetStartedCard(props: {
  joinCode: string | null;
  needsCharacter: boolean;
  hasGuests: boolean;
  onDismiss: () => void;
  onCreateHero: () => void;
}) {
  if (!shouldShowGetStarted({ needsCharacter: props.needsCharacter, hasGuests: props.hasGuests, dismissed: false })) {
    return null;
  }
  return (
    <section className="get-started" data-testid="get-started" aria-label="Get started">
      <div className="get-started-head">
        <h2>Get started</h2>
        <button type="button" className="stuck-x" aria-label="Dismiss get started" onClick={props.onDismiss}>
          ✕
        </button>
      </div>
      <ol className="get-started-steps">
        <li className={props.joinCode && !props.hasGuests ? "" : props.hasGuests ? "done" : ""}>
          <strong>Share the join code</strong>
          {props.joinCode ? (
            <span>
              {" "}
              Players open the short link or type <code>{props.joinCode}</code> on this PC's address.
            </span>
          ) : (
            <span> A code appears on the join card below.</span>
          )}
        </li>
        <li className={props.needsCharacter ? "" : "done"}>
          <strong>{props.needsCharacter ? "Create your hero" : "Hero ready"}</strong>
          {props.needsCharacter ? (
            <span>
              {" "}
              <button type="button" className="linkish" onClick={props.onCreateHero}>
                Create your character
              </button>
              , pick a ready-made one, or use Quick start below.
            </span>
          ) : (
            <span> You're in the party.</span>
          )}
        </li>
        <li>
          <strong>Begin the adventure</strong>
          <span> Once a hero is at the table, tell them what they see or ask the AI to start.</span>
        </li>
      </ol>
    </section>
  );
}
