export type Tray = { x0: number; y0: number; x1: number; y1: number };

/** Upper clamp. Below this the tray is a fraction of the window, so 3440 is larger than 1920. */
export const TRAY_MAX_W = 980;
export const TRAY_MAX_H = 420;

export function trayFor(variant: "tv" | "phone" | "full", w: number, h: number): Tray {
  // The player screen passes "phone" even on a desktop. Only a narrow window gets the small tray.
  const wide = variant !== "phone" || w >= 900;
  const tw = wide ? Math.round(Math.min(Math.max(w * 0.32, 560), TRAY_MAX_W, w - 48)) : Math.min(420, Math.max(280, w - 32));
  const th = wide ? Math.round(Math.min(Math.max(h * 0.3, 300), TRAY_MAX_H)) : Math.min(240, Math.max(180, Math.round(h * 0.32)));
  const cardReserve = wide ? Math.round(Math.min(Math.max(h * 0.28, 240), 460)) : 88;
  const x0 = (w - tw) / 2 / w;
  const y1 = Math.min(wide ? 0.74 : 0.8, (h - cardReserve) / h);
  const y0 = Math.max(0.04, y1 - th / h);
  return { x0, y0, x1: Math.min(0.98, x0 + tw / w), y1 };
}
