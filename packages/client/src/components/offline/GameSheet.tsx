import { useEffect, useMemo, useRef, useState } from "react";
import { stashFromGame } from "./bridge";
import { offlineSheet as O, offlinePlay as P } from "@tableforge/shared";
import { api } from "../../api";
import { PlaySheet, type RollOutcome, type SheetRoll } from "./PlaySheet";
import type { RollRequest, RollResult } from "../phone/PlayerScreen";
import "./offline.css";

/**
 * The phone character sheet inside a DM's game. Two-way sync:
 * - game → sheet: HP, conditions and loot the DM hands out (merged on every table update);
 * - sheet → game: every change is PUT to the host, which re-derives the numbers with the same engine.
 * Rolls go to the table (dice animation for everyone, initiative into the turn order).
 */
export function GameSheet(props: { characterId: string; sheet: any; sessionId?: string | null; onRoll: (r: RollRequest) => Promise<RollResult | null>; onSheetChanged: () => void }) {
  const c = useMemo(() => P.mergeFromHost(props.sheet.offlineSheet as O.OfflineCharacter, props.sheet), [props.sheet]);
  const [state, setState] = useState("Synced with the table");
  // Hand the newest table state to the phone's offline copy (applied when leaving the game / next launch).
  useEffect(() => { void stashFromGame(props.characterId, props.sheet).catch(() => {}); }, [props.characterId, props.sheet]);
  const timer = useRef<any>(null);
  const save = (n: O.OfflineCharacter) => {
    const e = O.validateCharacter(n);
    if (e.length) return e;
    clearTimeout(timer.current);
    setState("Saving…");
    timer.current = setTimeout(() => {
      api(`/api/characters/${props.characterId}/offline-sheet`, { method: "PUT", body: JSON.stringify({ offlineSheet: n, sessionId: props.sessionId ?? undefined }) })
        .then(() => { setState("Synced with the table"); props.onSheetChanged(); })
        .catch((er: any) => setState(`Not synced: ${er.message}`));
    }, 400);
    return [];
  };
  const roll = async (r: SheetRoll): Promise<RollOutcome | null> => {
    const sgn = (n: number) => (n ? (n > 0 ? `+${n}` : `${n}`) : "");
    const req: RollRequest = r.kind === "d20"
      ? r.rollKind === "initiative" ? { kind: "initiative", mode: r.mode, label: r.label } : { kind: "dice", expr: `1d20${sgn(r.modifier)}`, mode: r.mode, label: r.label }
      : { kind: "dice", expr: `${r.crit ? r.dice.replace(/(\d*)d(\d+)/g, (_, n, s) => `${2 * Number(n || 1)}d${s}`) : r.dice}${sgn(r.modifier)}`, label: r.label };
    const out = await props.onRoll(req);
    return out?.roll ? { label: r.label, total: out.roll.total, text: out.text, nat20: out.roll.nat20, nat1: out.roll.nat1 } : null;
  };
  return <div className="oc-ingame" data-testid="oc-ingame"><PlaySheet c={c} save={save} roll={roll} syncLabel={state} /></div>;
}
