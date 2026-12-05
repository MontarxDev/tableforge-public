import { generatedIconHref, lookupGeneratedIcon, slugifyIconId } from "./generatedIconMap";
import { Icon, type IconName } from "./Icon";

const FALLBACK: Record<string, IconName> = {
  attack: "attack",
  "ranged-attack": "ranged",
  "off-hand-attack": "attack",
  "improvised-attack": "attack",
  "unarmed-strike": "fist",
  "cast-spell": "cast",
  dash: "dash",
  shove: "shove",
  help: "help",
  move: "move",
  jump: "jump",
  hide: "move",
  dodge: "dodge",
  disengage: "sprint",
  "drink-potion": "potion",
  "end-turn": "wait",
  "short-rest": "rest",
  "long-rest": "camp",
  ready: "reaction",
  "hold-turn": "wait",
};

export function HotbarIcon(props: { id: string; label?: string; className?: string; size?: 64 | 128 }) {
  const href = generatedIconHref(props.id, props.size ?? 64);
  const info = lookupGeneratedIcon(props.id);
  const alt = props.label ?? info?.name ?? "";
  if (href) {
    return <img className={`tf-hotbar-icon${props.className ? ` ${props.className}` : ""}`} src={href} alt={alt} draggable={false} />;
  }
  const fb = FALLBACK[slugifyIconId(props.id)] ?? "attack";
  return <Icon name={fb} className={`tf-hotbar-icon tf-hotbar-icon--fallback${props.className ? ` ${props.className}` : ""}`} title={alt || undefined} />;
}

export function hotbarSlotClass(on?: boolean, extra?: string): string {
  return `tf-hotbar-slot${on ? " on" : ""}${extra ? ` ${extra}` : ""}`;
}
