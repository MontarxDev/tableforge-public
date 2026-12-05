import { parsePortableInvite, inviteJoinHref } from "@tableforge/shared";
import { setApiOrigin } from "./api";

/** Best-effort Capacitor detection without a hard dependency in the web build. */
export function isNativeShell(): boolean {
  try {
    return Boolean((window as any).Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

/**
 * True inside the Tableforge app's WebView on any origin. After Connect the WebView shows the DM's host
 * page, where Capacitor's JS runtime isn't loaded but the native message bridge (androidBridge) still is.
 */
export function inAppWebView(): boolean {
  try {
    return isNativeShell() || typeof (window as any).androidBridge?.postMessage === "function";
  } catch {
    return false;
  }
}

/**
 * Wire Capacitor App plugin deep links (tableforge://… and https://…/j/…).
 * Safe no-op on plain web / PWA.
 */
export async function bindNativeDeepLinks(handler: (href: string) => void): Promise<void> {
  if (!isNativeShell()) return;
  try {
    const mod = await (window as any).Capacitor?.Plugins;
    const App = mod?.App;
    if (!App?.addListener) return;
    App.addListener("appUrlOpen", (data: { url?: string }) => {
      if (data?.url) handler(data.url);
    });
    // Cold start
    const launch = await App.getLaunchUrl?.();
    if (launch?.url) handler(launch.url);
  } catch {
    /* plugin optional at runtime until sync */
  }
}

/** Apply a deep-link / invite URL: persist origin and return join href or null. */
export function applyDeepLinkInvite(raw: string): { origin: string; code: string; href: string } | null {
  try {
    const inv = parsePortableInvite(raw);
    if (!inv.origin || !inv.code) return null;
    setApiOrigin(inv.origin);
    const href = inviteJoinHref(inv);
    if (!href) return null;
    return { origin: inv.origin, code: inv.code, href };
  } catch {
    return null;
  }
}
