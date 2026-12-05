import { useState, type ReactNode } from "react";
import { spellMechanics, type SpellEntity, type SpellcastingProfile } from "@tableforge/shared";
import { SpellText } from "./SpellText";
import { RichText } from "../rules/RuleHelp";
import { cap, ordinal } from "./spellData";

/** One spell, collapsed to a tappable row; expands to the full SRD entry with computed numbers. */
export function SpellCard(props: {
  spell: SpellEntity;
  profile?: SpellcastingProfile | null;
  /** Level to compute damage/healing at (upcast preview). */
  castLevel?: number;
  badges?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  dimmed?: boolean;
  defaultOpen?: boolean;
  note?: string | null;
}) {
  const [open, setOpen] = useState(Boolean(props.defaultOpen));
  const s = props.spell;
  const d = s.data ?? {};
  const lvl = Number(d.level ?? 0);
  const m = spellMechanics(s, props.castLevel ?? lvl, props.profile ?? undefined);
  const p = props.profile;
  const time = String(d.castingTime ?? "").split(",")[0];
  return (
    <article className={`sb-card school-${d.school ?? "none"}${open ? " open" : ""}${props.dimmed ? " dimmed" : ""}`}>
      <div className="sb-card-row">
        <button type="button" className="sb-card-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <span className="sb-card-name">{s.name}</span>
          <span className="sb-card-sub">
            {time}
            {d.concentration && <abbr className="sb-tag" title="Concentration">C</abbr>}
            {d.ritual && <abbr className="sb-tag" title="Ritual">R</abbr>}
            {m.damage && <span className="sb-dmg">{m.damage}{m.damageType ? ` ${m.damageType}` : ""}</span>}
            {m.heal && <span className="sb-dmg heal">♥ {m.heal}</span>}
          </span>
          {props.badges && <span className="sb-card-badges">{props.badges}</span>}
        </button>
        {props.actions && <div className="sb-card-actions">{props.actions}</div>}
      </div>
      {props.note && <div className="sb-card-note">{props.note}</div>}
      {open && (
        <div className="sb-card-body">
          <div className="sb-school">
            {lvl === 0 ? `${cap(d.school)} cantrip` : `${ordinal(lvl)}-level ${d.school}`}
            {(d.classes ?? []).length > 0 && <span className="muted"> · {(d.classes as string[]).map(cap).join(", ")}</span>}
          </div>
          <dl className="sb-meta">
            <div><dt>Casting time</dt><dd>{d.castingTime}{d.ritual ? " (ritual)" : ""}</dd></div>
            <div><dt>Range</dt><dd>{d.range}</dd></div>
            <div><dt>Components</dt><dd>{(d.components ?? []).join(", ")}{d.material ? ` (${String(d.material).replace(/\.$/, "")})` : ""}</dd></div>
            <div><dt>Duration</dt><dd>{d.concentration && !/concentration/i.test(d.duration) ? "Concentration, " : ""}{d.duration}</dd></div>
          </dl>
          {p && (m.attack || m.save || m.damage || m.heal) && (
            <div className="sb-numbers">
              {m.attack && p.attackBonus != null && <span><b>+{p.attackBonus}</b> spell attack</span>}
              {m.save && p.saveDC != null && <span><b>DC {p.saveDC}</b> {m.save.toUpperCase()} save</span>}
              {m.damage && <span><b>{m.damage}</b> {m.damageType ?? ""} damage{props.castLevel && props.castLevel > lvl ? ` at ${ordinal(props.castLevel)}` : ""}</span>}
              {m.heal && <span><b>{m.heal}</b> healing{props.castLevel && props.castLevel > lvl ? ` at ${ordinal(props.castLevel)}` : ""}</span>}
            </div>
          )}
          {s.textMarkdown && <SpellText markdown={s.textMarkdown} renderPlain={(chunk) => <RichText text={chunk} maxPerKey={8} />} />}
          {d.page && <div className="sb-cite">{d.source} p.{d.page}</div>}
          {props.footer}
        </div>
      )}
    </article>
  );
}
