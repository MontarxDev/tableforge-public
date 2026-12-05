import { useEffect, useState } from "react";
import { DEFAULT_TABLE_SETTINGS, HOUSE_RULE_LABELS, xpForLevel, type HouseRules, type TableSettings } from "@tableforge/shared";
import { api } from "../../api";
import "./growth.css";

/** DM: grant levels (milestone) or quick-level, award XP to the party, and set the table's growth rules. */
export function DmGrowthPanel(props: { campaignId: string; sessionId: string | null; selected: any | null; party: any[]; onRefresh: () => void; onStatus: (msg: string, err?: boolean) => void }) {
  const [settings, setSettings] = useState<TableSettings>(DEFAULT_TABLE_SETTINGS);
  const [xp, setXp] = useState("");
  const [split, setSplit] = useState(false);
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    void api<{ settings: TableSettings }>(`/api/campaigns/${props.campaignId}/settings`)
      .then((r) => setSettings(r.settings))
      .catch(() => {});
  }, [props.campaignId]);

  const call = async (fn: () => Promise<string>) => {
    try {
      props.onStatus(await fn());
      props.onRefresh();
    } catch (e: any) {
      props.onStatus(e.message, true);
    }
  };
  const sel = props.selected;
  const pending = Number(sel?.sheet?.pendingLevels ?? 0);
  const level = Number(sel?.sheet?.level ?? 1);

  async function save(patch: Partial<TableSettings>) {
    const next = { ...settings, ...patch };
    setSettings(next);
    await call(async () => {
      const r = await api<{ settings: TableSettings }>(`/api/campaigns/${props.campaignId}/settings`, { method: "PUT", body: JSON.stringify(patch) });
      setSettings(r.settings);
      return "Table rules saved";
    });
  }

  return (
    <div className="dm-growth">
      {sel && (
        <div className="dm-action-row">
          <button
            type="button"
            title="Milestone: the player levels up in their own wizard (HP roll, features, subclass, feats, spells)"
            disabled={level + pending >= 20}
            onClick={() =>
              call(async () => {
                const r = await api<{ text: string }>(`/api/characters/${sel.id}/level-up/grant`, { method: "POST", body: JSON.stringify({ levels: 1, sessionId: props.sessionId }) });
                return r.text;
              })
            }
          >
            Grant a level{pending ? ` (${pending} waiting)` : ""}
          </button>
          <button
            type="button"
            className="secondary"
            title="Skip the wizard: average HP and default choices (first subclass, +2 primary ability)"
            onClick={() =>
              call(async () => {
                const r = await api<{ sheet: any; gain: number }>(`/api/characters/${sel.id}/level-up`, { method: "POST", body: JSON.stringify({ sessionId: props.sessionId }) });
                return `${sel.name} is now level ${r.sheet.level} (+${r.gain} HP)`;
              })
            }
          >
            Quick level-up
          </button>
        </div>
      )}
      <div className="dm-xp">
        <label>
          Award XP
          <input inputMode="numeric" value={xp} onChange={(e) => setXp(e.target.value.replace(/[^\d]/g, ""))} placeholder="e.g. 450" aria-label="XP amount" />
        </label>
        <label>
          Reason
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Defeated the ogre" maxLength={80} />
        </label>
        <label className="check-row">
          <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />
          <span>Split across the party</span>
        </label>
        <button
          type="button"
          disabled={!Number(xp)}
          onClick={() =>
            call(async () => {
              const r = await api<{ text: string }>(`/api/campaigns/${props.campaignId}/xp`, { method: "POST", body: JSON.stringify({ amount: Number(xp), split, reason: reason || undefined, sessionId: props.sessionId }) });
              setXp("");
              setReason("");
              return r.text;
            })
          }
        >
          Award to party
        </button>
        {settings.advancement === "xp" && sel && (
          <small className="muted">
            {sel.name}: {Number(sel.sheet?.xp ?? 0).toLocaleString()} / {xpForLevel(Math.min(20, level + 1)).toLocaleString()} XP
          </small>
        )}
      </div>
      <details className="dm-rules" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
        <summary>Table rules — advancement & character creation</summary>
        <label className="dm-toggle" data-testid="show-dc-toggle">
          <input type="checkbox" checked={settings.showDc} onChange={(e) => void save({ showDc: e.target.checked })} /> Show DCs on players' roll cards
        </label>
        <div className="muted srd-summary">House rules (tactical-RPG-style; all off = 5e 2014 RAW)</div>
        {(Object.keys(HOUSE_RULE_LABELS) as (keyof HouseRules)[]).map((k) => (
          <label key={k} className="dm-toggle" data-testid={`house-${k}`}>
            <input type="checkbox" checked={Boolean(settings.houseRules?.[k])} onChange={(e) => void save({ houseRules: { ...settings.houseRules, [k]: e.target.checked } })} /> {HOUSE_RULE_LABELS[k]}
          </label>
        ))}
        <label>
          Advancement
          <select className="tf-select" value={settings.advancement} onChange={(e) => void save({ advancement: e.target.value as any })}>
            <option value="milestone">Milestone (DM grants levels)</option>
            <option value="xp">Experience points (SRD advancement table)</option>
          </select>
        </label>
        <label>
          New characters start at level
          <select className="tf-select" value={settings.startingLevel} onChange={(e) => void save({ startingLevel: Number(e.target.value) })}>
            {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <div className="muted srd-summary">Ability score methods</div>
        <div className="srd-chips">
          {(["standard", "pointbuy", "roll"] as const).map((m) => {
            const on = settings.abilityMethods.includes(m);
            return (
              <button
                key={m}
                type="button"
                className="srd-chip"
                aria-pressed={on}
                onClick={() => void save({ abilityMethods: on ? settings.abilityMethods.filter((x) => x !== m) : [...settings.abilityMethods, m] })}
              >
                {m === "standard" ? "Standard array" : m === "pointbuy" ? "Point buy" : "Roll 4d6"}
              </button>
            );
          })}
        </div>
        <label>
          Merchants buy at
          <select className="tf-select" value={String(settings.sellRate)} onChange={(e) => void save({ sellRate: Number(e.target.value) })}>
            {[0.25, 0.5, 0.75, 1].map((r) => (
              <option key={r} value={r}>
                {Math.round(r * 100)}% of list price{r === 0.5 ? " (SRD)" : ""}
              </option>
            ))}
          </select>
        </label>
      </details>
    </div>
  );
}

/** "Level up ready" call to action (player phone + desktop sheet). */
export function LevelUpBanner(props: { pending: number; level: number; onOpen: () => void }) {
  if (!props.pending) return null;
  return (
    <button type="button" className="lu-banner" onClick={props.onOpen}>
      <span className="lu-star" aria-hidden>
        ✦
      </span>
      <span>
        <strong>Level {props.level + 1} awaits</strong>
        <small>{props.pending > 1 ? `${props.pending} level-ups ready — ` : ""}Tap to grow your hero</small>
      </span>
    </button>
  );
}
