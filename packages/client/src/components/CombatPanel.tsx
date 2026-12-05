import { useEffect, useRef, useState } from "react";
import type { CombatState as SharedCombat } from "@tableforge/shared";
import { api } from "../api";
import { EconomyPips, type EconomyOp, type EconomyTarget } from "./combat/EconomyPips";
import { SimCombatPanel } from "./combat/SimCombatPanel";

type Combatant = {
  label?: string | null;
  id: string;
  name: string;
  initiative: number;
  /** Absent for foes on player views (DM-only); hpState is always present there. */
  hp: number;
  maxHp: number;
  hpState?: "healthy" | "bloodied" | "down";
  conditions?: string[];
  isPc?: boolean;
  monsterSlug?: string | null;
  creatureType?: string | null;
  artUrl?: string | null;
  displayArtUrl?: string | null;
  used?: SharedCombat["combatants"][number]["used"];
  speedFt?: number;
};

/** Token art (host-resolved), then the name's initials; "?" only when there is nothing at all. */
export function CombatantArt({ url, isPc, name }: { url?: string | null; isPc?: boolean; name?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (url && broken !== url) return <img src={url} alt="" onError={() => setBroken(url)} />;
  const initials = (name ?? "")
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return <div className={`combatant-art-fallback${isPc ? " pc" : ""}`}>{initials || (isPc ? "PC" : "?")}</div>;
}

type CombatState = {
  id: string;
  round: number;
  turnIndex: number;
  status: string;
  combatants: Combatant[];
};

const FOE_PRESETS: { slug: string; name: string; type: string; hp: number; boss?: boolean }[] = [
  { slug: "goblin", name: "Goblin", type: "humanoid", hp: 7 },
  { slug: "goblin-warrior", name: "Goblin Warrior", type: "humanoid", hp: 10 },
  { slug: "goblin-boss", name: "Goblin Boss", type: "humanoid", hp: 21, boss: true },
  { slug: "hobgoblin-captain", name: "Hobgoblin Captain", type: "humanoid", hp: 58, boss: true },
  { slug: "orc", name: "Orc", type: "humanoid", hp: 15 },
  { slug: "skeleton", name: "Skeleton", type: "undead", hp: 13 },
  { slug: "zombie", name: "Zombie", type: "undead", hp: 22 },
  { slug: "wolf", name: "Wolf", type: "beast", hp: 11 },
  { slug: "owlbear", name: "Owlbear", type: "monstrosity", hp: 59 },
  { slug: "ogre", name: "Ogre", type: "giant", hp: 59 },
  { slug: "kobold", name: "Kobold", type: "humanoid", hp: 5 },
  { slug: "bandit", name: "Bandit", type: "humanoid", hp: 11 },
  { slug: "young-red-dragon", name: "Young Red Dragon", type: "dragon", hp: 178 },
  { slug: "adult-red-dragon", name: "Adult Red Dragon", type: "dragon", hp: 256, boss: true },
  { slug: "vampire", name: "Vampire", type: "undead", hp: 195, boss: true },
  { slug: "lich", name: "Lich", type: "undead", hp: 315, boss: true },
];

export function CombatPanel(props: {
  sessionId: string | null;
  character: any | null;
  /** Live combat state from the table stream (AI DM / other screens); keeps this panel in sync. */
  live?: CombatState | null;
  /** Players get a read-only tracker (foe HP as healthy / bloodied / down); only the DM runs the fight. */
  isDm?: boolean;
  /** Movement on the battle map per combatant (feet moved this turn / speed). */
  movement?: Record<string, { movedFt: number; speedFt: number }>;
  campaignId?: string;
  catalogId?: string;
  /** Live simultaneous-plan state from the table stream. */
  simState?: any;
}) {
  const canRun = props.isDm !== false;
  const [combat, setCombat] = useState<CombatState | null>(null);
  useEffect(() => {
    if (props.live) setCombat(props.live);
  }, [props.live]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [foeSlug, setFoeSlug] = useState("goblin");
  const [asBoss, setAsBoss] = useState(false);
  const foePreset = FOE_PRESETS.find((f) => f.slug === foeSlug) ?? FOE_PRESETS[0];
  const bossFlag = asBoss || Boolean(foePreset.boss);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadTarget = useRef<string | null>(null);

  async function start() {
    if (!props.sessionId) return;
    setBusy(true);
    setError("");
    try {
      const sheet = props.character?.sheet ?? props.character;
      const pcName = props.character?.name ?? "Hero";
      const pcHp = sheet?.currentHp ?? 12;
      const pcMax = sheet?.maxHp ?? 12;
      const preset = FOE_PRESETS.find((f) => f.slug === foeSlug) ?? FOE_PRESETS[0];
      const state = await api<CombatState>(`/api/sessions/${props.sessionId}/combat`, {
        method: "POST",
        body: JSON.stringify({
          combatants: [
            {
              id: props.character?.id ?? "pc1",
              name: pcName,
              initiative: 15,
              hp: pcHp,
              maxHp: pcMax,
              isPc: true,
            },
            {
              id: "foe1",
              name: preset.name,
              initiative: 12,
              hp: preset.hp,
              maxHp: preset.hp,
              isPc: false,
              monsterSlug: preset.slug,
              creatureType: preset.type,
              isBoss: bossFlag,
            },
          ],
        }),
      });
      setCombat(state);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  /** Bring the selected foe in mid-fight (reinforcements, or a boss reveal card). */
  async function addFoe() {
    if (!combat) return;
    setBusy(true);
    setError("");
    try {
      const n = combat.combatants.filter((c) => c.monsterSlug === foePreset.slug).length;
      setCombat(
        await api<CombatState>(`/api/combat/${combat.id}/combatants`, {
          method: "POST",
          body: JSON.stringify({
            name: n ? `${foePreset.name} ${n + 1}` : foePreset.name,
            initiative: 10 + Math.floor(Math.random() * 10),
            hp: foePreset.hp,
            maxHp: foePreset.hp,
            monsterSlug: foePreset.slug,
            creatureType: foePreset.type,
            isBoss: bossFlag,
          }),
        }),
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function setHp(combatantId: string, hp: number) {
    if (!combat) return;
    setBusy(true);
    setError("");
    try {
      setCombat(await api<CombatState>(`/api/combat/${combat.id}/hp`, { method: "POST", body: JSON.stringify({ combatantId, hp: Math.max(0, hp) }) }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  /** DM override of the action economy: spend / give back a slot, or grant an extra one. */
  async function economy(combatantId: string, slot: EconomyTarget, op: EconomyOp) {
    if (!combat) return;
    setBusy(true);
    setError("");
    try {
      setCombat(await api<CombatState>(`/api/combat/${combat.id}/economy`, { method: "POST", body: JSON.stringify({ combatantId, slot, op }) }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function nextTurn() {
    if (!combat) return;
    setBusy(true);
    setError("");
    try {
      setCombat(await api(`/api/combat/${combat.id}/next`, { method: "POST" }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!combat) return;
    setBusy(true);
    setError("");
    try {
      setCombat(await api(`/api/combat/${combat.id}/undo`, { method: "POST" }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function end() {
    if (!combat) return;
    setBusy(true);
    setError("");
    try {
      const ended = await api<CombatState>(`/api/combat/${combat.id}/end`, { method: "POST" });
      setCombat(ended);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function pickArt(combatantId: string) {
    uploadTarget.current = combatantId;
    fileRef.current?.click();
  }

  async function onArtFile(file: File | null) {
    if (!file || !combat || !uploadTarget.current) return;
    const combatantId = uploadTarget.current;
    setUploadingId(combatantId);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const state = await api<CombatState>(
        `/api/combat/${combat.id}/combatants/${combatantId}/art`,
        { method: "POST", body: fd },
      );
      setCombat(state);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setUploadingId(null);
      uploadTarget.current = null;
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const active = combat?.status === "active";
  const current = active ? combat!.combatants[combat!.turnIndex] : null;

  return (
    <div className="panel combat-panel">
      <h3>Combat</h3>
      {!canRun && !combat && <p className="muted" style={{ fontSize: "0.9rem" }}>No fight right now. The DM starts combat; initiative shows here.</p>}
      {canRun && (!combat || active) && (
        <>
          {!combat && (
            <p className="muted" style={{ fontSize: "0.9rem" }}>
              Track initiative at the table. Pick an iconic foe — their SRD art appears in the tracker.
            </p>
          )}
          <label>
            Encounter foe
            <select
              className="tf-select"
              value={foeSlug}
              onChange={(e) => setFoeSlug(e.target.value)}
            >
              {FOE_PRESETS.map((f) => (
                <option key={f.slug} value={f.slug}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <div className="row combat-foe-row">
            <label className="row combat-boss-toggle" title="Boss foes get a cinematic reveal card on the table screen">
              <input type="checkbox" checked={bossFlag} disabled={Boolean(foePreset.boss)} onChange={(e) => setAsBoss(e.target.checked)} />
              Boss reveal
            </label>
            {active && (
              <button type="button" className="secondary" onClick={addFoe} disabled={busy}>
                Add to fight
              </button>
            )}
          </div>
        </>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        hidden
        onChange={(e) => onArtFile(e.target.files?.[0] ?? null)}
      />
      {combat && (
        <>
          <p className="muted" style={{ marginBottom: 6 }}>
            Round {combat.round}
            {current ? (
              <>
                {" "}
                · <span className="active-turn">{current.label || current.name}&apos;s turn</span>
              </>
            ) : null}
            {combat.status === "ended" ? " · ended" : ""}
          </p>
          {combat.combatants.map((c, i) => (
            <div
              key={c.id}
              className={`combatant-row${i === combat.turnIndex && active ? " active-turn" : ""}`}
            >
              <div className="combatant-art">
                <CombatantArt url={c.displayArtUrl} isPc={c.isPc} name={c.name} />
              </div>
              <div className="combatant-meta">
                <span>
                  {c.label || c.name} <span className="muted">(init {c.initiative})</span>
                </span>
                {c.hp != null && c.maxHp != null && (canRun || c.isPc) ? (
                  <span>
                    {c.hp}/{c.maxHp} HP
                  </span>
                ) : (
                  <span className={`combat-hp-state ${c.hpState ?? "healthy"}`}>{c.hpState === "down" ? "Down" : c.hpState === "bloodied" ? "Bloodied" : "Healthy"}</span>
                )}
                {active && (
                  <EconomyPips
                    state={combat as unknown as SharedCombat}
                    combatantId={c.id}
                    movement={props.movement?.[c.id] ?? null}
                    canEdit={canRun}
                    busy={busy}
                    onOp={(slot, op) => void economy(c.id, slot, op)}
                  />
                )}
                {active && canRun && (
                  <span className="combat-hp-btns" aria-label={`Adjust ${c.name} HP`}>
                    <button type="button" className="ghost" disabled={busy || c.hp <= 0} onClick={() => setHp(c.id, c.hp - 1)} title="1 damage">
                      −1
                    </button>
                    <button type="button" className="ghost" disabled={busy || c.hp <= 0} onClick={() => setHp(c.id, c.hp - 5)} title="5 damage">
                      −5
                    </button>
                    <button type="button" className="ghost" disabled={busy || c.hp <= 0} onClick={() => setHp(c.id, 0)} title={c.isPc ? "Drop to 0 HP" : "Defeat (killing blow)"}>
                      {c.isPc ? "0" : "✕"}
                    </button>
                  </span>
                )}
                {!c.isPc && active && canRun && (
                  <button
                    type="button"
                    className="ghost combat-art-btn"
                    disabled={uploadingId === c.id || busy}
                    onClick={() => pickArt(c.id)}
                    title="Upload custom enemy art"
                  >
                    {uploadingId === c.id ? "…" : "Art"}
                  </button>
                )}
              </div>
            </div>
          ))}
        </>
      )}

      {active && combat && props.campaignId && (
        <SimCombatPanel
          combatId={combat.id}
          campaignId={props.campaignId}
          isDm={Boolean(props.isDm)}
          myCombatantId={props.character?.id ?? null}
          myName={props.character?.name ?? "Hero"}
          combat={combat}
          character={props.character}
          catalogId={props.catalogId}
          live={props.simState ?? null}
          variant="full"
        />
      )}
      {error && <p className="error">{error}</p>}
      {canRun && <div className="combat-actions">
        {!active && (
          <button
            type="button"
            onClick={start}
            disabled={!props.sessionId || busy}
            title={!props.sessionId ? "Session not ready" : "Start combat"}
          >
            Start combat
          </button>
        )}
        {active && (
          <>
            <button type="button" onClick={nextTurn} disabled={busy}>
              Next turn
            </button>
            <button
              type="button"
              className="secondary"
              onClick={undo}
              disabled={busy}
              title="Undo last combat change"
            >
              Undo
            </button>
            <button type="button" className="ghost" onClick={end} disabled={busy}>
              End
            </button>
          </>
        )}
      </div>}
    </div>
  );
}
