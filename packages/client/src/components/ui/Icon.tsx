import type { CSSProperties, HTMLAttributes } from "react";

/** Friendly names → files in /icons (game-icons CC BY 3.0, or a small original SVG). */
export const ICON_HREF: Record<string, string> = {
  attack: "/icons/lorc__broadsword.svg",
  sword: "/icons/lorc__broadsword.svg",
  "pointy-sword": "/icons/lorc__pointy-sword.svg",
  ranged: "/icons/lorc__bowman.svg",
  bowman: "/icons/lorc__bowman.svg",
  shove: "/icons/delapouite__push.svg",
  help: "/icons/lorc__hand.svg",
  hand: "/icons/lorc__hand.svg",
  dash: "/icons/lorc__sprint.svg",
  sprint: "/icons/lorc__sprint.svg",
  run: "/icons/lorc__run.svg",
  jump: "/icons/lorc__arrow-dunk.svg",
  move: "/icons/lorc__wingfoot.svg",
  dodge: "/icons/lorc__magic-shield.svg",
  shield: "/icons/lorc__magic-shield.svg",
  cast: "/icons/lorc__magic-swirl.svg",
  spell: "/icons/lorc__magic-swirl.svg",
  staff: "/icons/lorc__wizard-staff.svg",
  d20: "/icons/delapouite__dice-twenty-faces-twenty.svg",
  dice: "/icons/delapouite__perspective-dice-six-faces-random.svg",
  combat: "/icons/lorc__crossed-swords.svg",
  fire: "/icons/lorc__fire-ray.svg",
  fireball: "/icons/lorc__fireball.svg",
  cold: "/icons/lorc__ice-bolt.svg",
  frozen: "/icons/lorc__frozen-orb.svg",
  lightning: "/icons/lorc__lightning-tree.svg",
  thunder: "/icons/lorc__sonic-boom.svg",
  fist: "/icons/lorc__fist.svg",
  rest: "/icons/lorc__sleepy.svg",
  camp: "/icons/delapouite__camping-tent.svg",
  campfire: "/icons/lorc__campfire.svg",
  journal: "/icons/lorc__scroll-unfurled.svg",
  sheet: "/icons/tf-sheet.svg",
  book: "/icons/lorc__burning-book.svg",
  wait: "/icons/lorc__hourglass.svg",
  reaction: "/icons/lorc__stopwatch.svg",
  potion: "/icons/caro-asercion__round-potion.svg",
  close: "/icons/close.svg",
  ruler: "/icons/ruler.svg",
};

export type IconName = keyof typeof ICON_HREF;

type Props = {
  name: IconName | string;
  className?: string;
  title?: string;
} & Omit<HTMLAttributes<HTMLSpanElement>, "className" | "title" | "children">;

/** CSS-mask icon. Icon-only buttons that wrap this still need an aria-label on the button. */
export function Icon({ name, className, title, style, ...rest }: Props) {
  const href = ICON_HREF[name] ?? ICON_HREF.help;
  const merged: CSSProperties = { ...(style ?? {}), ["--i" as string]: `url("${href}")` };
  return (
    <span
      className={["tf-icon", className].filter(Boolean).join(" ")}
      style={merged}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      {...rest}
    />
  );
}

export function iconUrl(name: string): string {
  return ICON_HREF[name] ?? ICON_HREF.help;
}
