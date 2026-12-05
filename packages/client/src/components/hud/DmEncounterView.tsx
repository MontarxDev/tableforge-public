import { useState } from "react";
import { api } from "../../api";
import { CombatantArt } from "../CombatPanel";
import { DmOverridePanel } from "../table-rules/DmOverridePanel";

type Combatant = {
  id: string;
  name: string;
  initiative: number;
  hp: number;
  maxHp: number;
  hpState?: "healthy" | "bloodied" | "down";
  conditions?: string[];
  isPc?: boolean;
  monsterSlug?: string | null;
  creatureType?: string | null;
  artUrl?: string | null;
  displayArtUrl?: string | null;
  ac?: number | null;
  label?: string | null;
};

type CombatState = {
  id: string;
  round: number;
  turnIndex: number;
  status: string;
  combatants: Combatant[];
};

const FOE_PRESETS: { slug: string; name: string; type: string; hp: number }[] = [
  { slug: "goblin", name: "Goblin", type: "humanoid", hp: 7 },
  { slug: "wolf", name: "Wolf", type: "beast", hp: 11 },
  { slug: "bandit", name: "Watch Guard", type: "humanoid", hp: 11 },
  { slug: "goblin-boss", name: "Goblin Boss", type: "humanoid", hp: 21 },
];

export function clampHp(hp: number, maxHp: number): number {
  if (!Number.isFinite(hp)) return 0;
  return Math.max(0, Math.min(maxHp, Math.round(hp)));
}

export function DmEncounterView(props: {
  campaignId: string;
  sessionId: string | null;
  combat: CombatState | null;
  onCombat: (s: CombatState) => void;
  party: { id: string; name: string; sheet?: any }[];
}) {
  const combat = props.combat && props.combat.status === "active" ? props.combat : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  /* Keep official combatant order: turnIndex indexes this array, not a re-sorted copy. */
  const rows = combat?.combatants ?? [];
  const current = typeof combat?.turnIndex === "number" ? rows[combat.turnIndex] ?? null : null;
  const picked = rows.find((c) => c.id === (selected ?? current?.id)) ?? null;

  async function setHp(id: string, hp: number, maxHp: number) {
    if (!combat) return;
    setBusy(true);
    setError("");
    try {
      const next = await api<CombatState>(`/api/combat/${combat.id}/hp`, {
        method: "POST",
        body: JSON.stringify({ combatantId: id, hp: clampHp(hp, maxHp) }),
      });
      props.onCombat(next);
    } catch (e: any) {
      setError(e.message ?? "Could not change hit points");
    } finally {
      setBusy(false);
    }
  }

  async function addFoe(slug: string) {
    if (!combat) return;
    const preset = FOE_PRESETS.find((f) => f.slug === slug) ?? FOE_PRESETS[0]!;
    setBusy(true);
    setError("");
    try {
      const n = combat.combatants.filter((c) => c.monsterSlug === preset.slug).length;
      const next = await api<CombatState>(`/api/combat/${combat.id}/combatants`, {
        method: "POST",
        body: JSON.stringify({
          name: n ? `${preset.name} ${n + 1}` : preset.name,
          rollInitiative: true,
          hp: preset.hp,
          maxHp: preset.hp,
          monsterSlug: preset.slug,
          creatureType: preset.type,
        }),
      });
      props.onCombat(next);
    } catch (e: any) {
      setError(e.message ?? "Could not add a creature");
    } finally {
      setBusy(false);
    }
  }

  function acOf(c: Combatant): string {
    if (typeof c.ac === "number") return String(c.ac);
    const sheet = props.party.find((p) => p.id === c.id)?.sheet;
    const ac = sheet?.armorClass ?? sheet?.ac;
    return typeof ac === "number" ? String(ac) : "—";
  }

  return (
    <div className="dm-view-page" data-testid="dm-view-page-encounter">
      <div className="dm-enc-grid">
        <section className="dm-enc-list">
          <div className="dm-enc-head">
            <h1>Encounter</h1>
            <div className="dm-view-meta">
              {combat
                ? `Round ${combat.round} · ${rows.length} in the fight${current ? ` · ${current.name} is up` : ""}`
                : "No fight is active yet"}
            </div>
          </div>
          {error && <p className="error">{error}</p>}
          {!combat && <p className="dm-view-meta">Start a fight from the Battle view, then come back here to track every creature.</p>}
          {rows.map((c) => {
            const pct = c.maxHp > 0 ? Math.round((c.hp / c.maxHp) * 100) : 0;
            return (
              <div
                key={c.id}
                className={`dm-enc-row${picked?.id === c.id ? " on" : ""}`}
                data-testid="dm-enc-row"
                onClick={() => setSelected(c.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelected(c.id);
                  }
                }}
              >
                <div className="dm-enc-init">{c.initiative}</div>
                <CombatantArt url={c.displayArtUrl ?? c.artUrl} isPc={c.isPc} name={c.name} />
                <div>
                  <div className="dm-enc-name">{c.name}</div>
                  <div className="dm-enc-sub">{c.isPc ? "Player" : c.creatureType || c.monsterSlug || "Foe"}</div>
                </div>
                <div className="dm-enc-hp">
                  <div style={{ display: "flex", justifyContent: "space-between", font: "600 12px/1 var(--tf-font-ui, sans-serif)", color: "var(--tf-c-vellum-dim, #B9A886)", marginBottom: 4 }}>
                    <span>
                      {c.hp} / {c.maxHp}
                    </span>
                  </div>
                  <div className="dm-hp-bar">
                    <i style={{ width: `${pct}%` }} />
                  </div>
                </div>
                <div className="dm-enc-ac" style={{ font: "800 1.2rem/1 var(--tf-font-ui, sans-serif)", textAlign: "center" }}>
                  {acOf(c)}
                </div>
                <div className="dm-enc-cond">
                  {(c.conditions ?? []).map((cond) => (
                    <span key={cond} className="dm-chip">
                      {cond}
                    </span>
                  ))}
                  {c.hpState === "bloodied" && <span className="dm-chip">Bloodied</span>}
                  {c.hpState === "down" && <span className="dm-chip">Down</span>}
                </div>
                <div className="dm-enc-quick" onClick={(e) => e.stopPropagation()}>
                  <button type="button" className="dm-qb dmg" disabled={busy || !combat} onClick={() => setHp(c.id, c.hp - 1, c.maxHp)}>
                    −1
                  </button>
                  <button type="button" className="dm-qb dmg" disabled={busy || !combat} onClick={() => setHp(c.id, c.hp - 5, c.maxHp)}>
                    −5
                  </button>
                  <button type="button" className="dm-qb heal" disabled={busy || !combat} onClick={() => setHp(c.id, c.hp + 5, c.maxHp)}>
                    +5
                  </button>
                </div>
              </div>
            );
          })}
          {combat && (
            <div className="dm-enc-add">
              <span className="dm-view-meta">Add to fight</span>
              {FOE_PRESETS.map((f) => (
                <button key={f.slug} type="button" className="dm-qb" disabled={busy} onClick={() => addFoe(f.slug)} data-testid={`dm-enc-add-${f.slug}`}>
                  {f.name}
                </button>
              ))}
            </div>
          )}
        </section>
        <div className="dm-enc-map" data-testid="dm-enc-map" />
        <aside className="dm-enc-side">
          {picked ? (
            <>
              <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 12 }}>
                <div style={{ width: 72, height: 72, overflow: "hidden", borderRadius: "50%" }}>
                  <CombatantArt url={picked.displayArtUrl ?? picked.artUrl} isPc={picked.isPc} name={picked.name} />
                </div>
                <div>
                  <div className="dm-enc-name">{picked.name}</div>
                  <div className="dm-enc-sub">Selected</div>
                </div>
              </div>
              <p>
                {picked.hp} / {picked.maxHp} HP · AC {acOf(picked)}
              </p>
            </>
          ) : (
            <p className="dm-view-meta">Select a creature to inspect it.</p>
          )}
          <DmOverridePanel
            campaignId={props.campaignId}
            sessionId={props.sessionId}
            characters={props.party.map((p) => ({ id: p.id, name: p.name }))}
          />
        </aside>
      </div>
    </div>
  );
}
