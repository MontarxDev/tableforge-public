import { useEffect, useState } from "react";
import { api } from "../../api";
import type { RollRequest } from "../phone/PlayerScreen";

type Attack = { slug: string; name: string; proficient: boolean };

/**
 * One tap for a proficient skill, a proficient attack, or a spell the character already has.
 * The host applies the modifier. Secret sends the result only to the DM, or to the roller and the DM.
 */
export function QuickActions(props: { sheet: any; characterId: string; onRoll: (r: RollRequest) => Promise<unknown> }) {
  const [audience, setAudience] = useState<"" | "dm" | "self">("");
  const [busy, setBusy] = useState("");
  const [attacks, setAttacks] = useState<Attack[]>([]);
  const skills = (Array.isArray(props.sheet?.skills) ? props.sheet.skills : []).slice(0, 8) as string[];
  const spells = (Array.isArray(props.sheet?.spells) ? props.sheet.spells : []).slice(0, 6) as string[];
  useEffect(() => {
    let live = true;
    api<{ attacks: Attack[] }>(`/api/characters/${props.characterId}/attacks`)
      .then((r) => live && setAttacks((r.attacks ?? []).filter((a) => a.proficient).slice(0, 4)))
      .catch(() => live && setAttacks([]));
    return () => {
      live = false;
    };
  }, [props.characterId]);
  if (!skills.length && !spells.length && !attacks.length) return null;
  async function go(id: string, roll: RollRequest) {
    setBusy(id);
    try {
      await props.onRoll({ ...roll, ...(audience ? { audience } : {}) });
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="ps-quick" aria-label="Quick actions">
      <h4>Quick</h4>
      <label className="check-row">
        <span>Secret roll</span>
        <select className="tf-select" value={audience} onChange={(e) => setAudience(e.target.value as typeof audience)} aria-label="Who sees the roll">
          <option value="">Everyone</option>
          <option value="self">Me and the DM</option>
          <option value="dm">DM only</option>
        </select>
      </label>
      <div className="ps-quick-row">
        {skills.map((sk) => (
          <button key={sk} type="button" disabled={busy !== ""} onClick={() => void go(sk, { kind: "skill", skill: sk })}>
            {busy === sk ? "…" : sk}
          </button>
        ))}
        {attacks.map((a) => (
          <button key={a.slug} type="button" disabled={busy !== ""} onClick={() => void go(a.slug, { kind: "weapon_attack", weapon: a.slug })}>
            {busy === a.slug ? "…" : a.name}
          </button>
        ))}
        {spells.map((sp) => (
          <button key={sp} type="button" className="secondary" disabled={busy !== ""} onClick={() => void go(sp, { kind: "spell_attack", spell: sp })}>
            {busy === sp ? "…" : sp}
          </button>
        ))}
      </div>
    </section>
  );
}
