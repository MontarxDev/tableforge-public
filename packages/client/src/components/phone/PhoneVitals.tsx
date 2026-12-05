import { useState } from "react";
import { exhaustionEffects, effectiveMaxHp, type ClassResourcePools } from "@tableforge/shared";

const ink = { background: "#1a1206", color: "#fff8e7", border: "3px solid #ffe14a" } as const;
const btn = { minHeight: 48, fontSize: 18, fontWeight: 800, background: "#ffe14a", color: "#1a1206", border: "3px solid #ffe14a" } as const;

export type VitalSheet = {
  currentHp?: number;
  maxHp?: number;
  tempHp?: number;
  hitDie?: number;
  level?: number;
  hitDiceUsed?: number;
  exhaustion?: number;
  deathSaves?: { success?: number; fail?: number; stable?: boolean; dead?: boolean };
  resources?: ClassResourcePools;
  inventory?: { name?: string; requiresAttunement?: boolean; attuned?: boolean; bonusAc?: number }[];
};

/** Temp HP, death saves, hit dice, exhaustion, attunement, and class pools. Large type, high contrast. */
export function PhoneVitals(props: {
  sheet: VitalSheet;
  busy?: boolean;
  note?: string;
  onTemp: (amount: number) => void;
  onDeath: () => void;
  onSpendDie: () => void;
  onExhaust: (level: number) => void;
  onAttune: (index: number, on: boolean) => void;
  onResource: (kind: "channel" | "lay" | "sense" | "cure", amount?: number) => void;
}) {
  const s = props.sheet;
  const [temp, setTemp] = useState("");
  const [lay, setLay] = useState("");
  const ex = Math.max(0, Math.min(6, Math.floor(Number(s.exhaustion ?? 0))));
  const max = effectiveMaxHp(Number(s.maxHp ?? 0), ex);
  const diceLeft = Math.max(0, Number(s.level ?? 1) - Number(s.hitDiceUsed ?? 0));
  const ds = s.deathSaves ?? {};
  const res = s.resources;
  const items = (s.inventory ?? []).map((it, index) => ({ ...it, index })).filter((it) => it.requiresAttunement);
  const attuned = items.filter((it) => it.attuned).length;
  return (
    <section className="ps-vitals" aria-label="Vitals" style={{ ...ink, padding: 14, fontSize: 18 }}>
      <h4 style={{ fontSize: 22, margin: "0 0 8px" }}>Vitals</h4>
      <p style={{ fontSize: 20, margin: "4px 0" }}>
        HP {s.currentHp ?? 0}/{max}
        {ex >= 4 ? " (halved)" : ""} · Temp {s.tempHp ?? 0}
      </p>
      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        <input inputMode="numeric" aria-label="Temporary hit points" value={temp} onChange={(e) => setTemp(e.target.value.replace(/\D/g, "").slice(0, 3))} placeholder="Temp HP" style={{ flex: 1, fontSize: 18, minHeight: 48, background: "#1a1206", color: "#fff8e7", border: "3px solid #ffe14a" }} />
        <button type="button" style={btn} disabled={props.busy || !temp} onClick={() => props.onTemp(Number(temp))}>
          Set temp
        </button>
      </div>
      <p style={{ fontSize: 20 }}>
        Death saves {ds.dead ? "dead" : ds.stable ? "stable" : `${ds.success ?? 0} success, ${ds.fail ?? 0} fail`}
      </p>
      <button type="button" style={{ ...btn, width: "100%", marginBottom: 8 }} disabled={props.busy || Number(s.currentHp) > 0} onClick={props.onDeath}>
        Roll death save
      </button>
      <p style={{ fontSize: 20 }}>
        Hit dice {diceLeft}d{s.hitDie ?? 8} left
      </p>
      <button type="button" style={{ ...btn, width: "100%", marginBottom: 8 }} disabled={props.busy || diceLeft <= 0} onClick={props.onSpendDie}>
        Spend a Hit Die
      </button>
      <p style={{ fontSize: 20 }}>Exhaustion {ex}</p>
      <ul style={{ margin: "4px 0 8px", paddingLeft: 18 }}>
        {exhaustionEffects(ex).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        <button type="button" style={btn} disabled={props.busy || ex <= 0} onClick={() => props.onExhaust(ex - 1)}>
          Less
        </button>
        <button type="button" style={btn} disabled={props.busy || ex >= 6} onClick={() => props.onExhaust(ex + 1)}>
          More
        </button>
      </div>
      {(res?.channelDivinity.max ?? 0) > 0 && (
        <button type="button" style={{ ...btn, width: "100%", marginBottom: 8 }} disabled={props.busy || res!.channelDivinity.used >= res!.channelDivinity.max} onClick={() => props.onResource("channel")}>
          Channel Divinity {res!.channelDivinity.max - res!.channelDivinity.used}/{res!.channelDivinity.max}
        </button>
      )}
      {(res?.layOnHands.max ?? 0) > 0 && (
        <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
          <input inputMode="numeric" aria-label="Lay on Hands points" value={lay} onChange={(e) => setLay(e.target.value.replace(/\D/g, "").slice(0, 3))} placeholder="HP" style={{ width: 72, fontSize: 18, minHeight: 48, background: "#1a1206", color: "#fff8e7", border: "3px solid #ffe14a" }} />
          <button type="button" style={btn} disabled={props.busy} onClick={() => props.onResource("lay", Number(lay || 0))}>
            Lay on Hands {res!.layOnHands.left}
          </button>
          <button type="button" style={btn} disabled={props.busy} onClick={() => props.onResource("cure", 5)}>
            Cure (5)
          </button>
        </div>
      )}
      {(res?.divineSense.max ?? 0) > 0 && (
        <button type="button" style={{ ...btn, width: "100%", marginBottom: 8 }} disabled={props.busy || res!.divineSense.used >= res!.divineSense.max} onClick={() => props.onResource("sense")}>
          Divine Sense {res!.divineSense.max - res!.divineSense.used}/{res!.divineSense.max}
        </button>
      )}
      <p style={{ fontSize: 20 }}>Attuned {attuned}/3</p>
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {items.map((it) => (
          <li key={it.index}>
            <label style={{ display: "flex", gap: 8, alignItems: "center", minHeight: 48, fontSize: 18 }}>
              <input type="checkbox" checked={!!it.attuned} onChange={(e) => props.onAttune(it.index, e.target.checked)} />
              {it.name}
              {it.bonusAc ? ` +${it.bonusAc}` : ""}
            </label>
          </li>
        ))}
      </ul>
      {props.note && <p role="status">{props.note}</p>}
    </section>
  );
}
