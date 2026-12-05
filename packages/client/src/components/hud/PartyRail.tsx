import { resolvePortraitUrl } from "@tableforge/shared";
import "./party-rail.css";

export type PartyRailMember = {
  id: string;
  name: string;
  sheet?: {
    portraitUrl?: string | null;
    speciesSlug?: string | null;
    raceSlug?: string | null;
    classSlug?: string | null;
    currentHp?: number | null;
    maxHp?: number | null;
  } | null;
};


/** Match the current turn back to a party sheet (by character id or name). */
export function currentPartyIds(
  party: Array<{ id: string; name: string }>,
  combat: { combatants?: Array<{ id?: string; characterId?: string; name?: string; current?: boolean }>; turnIndex?: number } | null | undefined,
): string[] {
  const cs = combat?.combatants ?? [];
  const active = cs.filter((c, i) => c.current || (typeof combat?.turnIndex === "number" && i === combat.turnIndex));
  const ids: string[] = [];
  for (const c of active) {
    for (const p of party) {
      if (p.id === c.id || p.id === c.characterId || (c.name && p.name === c.name)) {
        if (!ids.includes(p.id)) ids.push(p.id);
      }
    }
  }
  return ids;
}

export function partyRailHp(member: PartyRailMember): { text: string; pct: number; tone: "ok" | "bloodied" | "down" } | null {
  const cur = member.sheet?.currentHp;
  const max = member.sheet?.maxHp;
  if (cur == null || max == null || max <= 0) return null;
  const pct = Math.max(0, Math.min(100, (cur / max) * 100));
  const tone = cur <= 0 ? "down" : pct <= 50 ? "bloodied" : "ok";
  return { text: `${cur}/${max}`, pct, tone };
}

export function PartyRail(props: {
  party: PartyRailMember[];
  myId?: string | null;
  currentIds?: Iterable<string> | null;
}) {
  const current = new Set(props.currentIds ?? []);
  if (!props.party.length) return null;
  return (
    <nav className="party-rail" aria-label="Party" data-testid="party-rail">
      {props.party.map((ch) => {
        const url = resolvePortraitUrl({
          portraitUrl: ch.sheet?.portraitUrl,
          speciesSlug: ch.sheet?.speciesSlug,
          raceSlug: ch.sheet?.raceSlug,
          classSlug: ch.sheet?.classSlug,
        });
        const hp = partyRailHp(ch);
        const mine = props.myId === ch.id;
        const on = current.has(ch.id);
        return (
          <div
            key={ch.id}
            className={`party-rail-medallion${mine ? " is-mine" : ""}${on ? " is-current" : ""}${hp?.tone === "down" ? " is-down" : ""}`}
            title={hp ? `${ch.name} · ${hp.text}` : ch.name}
          >
            <span className="party-rail-art">
              <img src={url} alt="" />
              <span className="party-rail-initial" aria-hidden="true">{(ch.name || "?").charAt(0)}</span>
            </span>
            <span className="party-rail-name">{ch.name}</span>
            {hp && (
              <span className={`party-rail-hp tone-${hp.tone}`} aria-label={`${ch.name} hit points ${hp.text}`}>
                <span className="party-rail-hp-bar"><span style={{ width: `${hp.pct}%` }} /></span>
                <span className="party-rail-hp-text">{hp.text}</span>
              </span>
            )}
          </div>
        );
      })}
    </nav>
  );
}
