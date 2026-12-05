import { apiUrl, isCrossOriginApi } from "./api";

/** True when this page is the app's bundled shell (offline Home / Characters), not a DM's host. */
function onBundledShell(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as any).Capacitor?.isNativePlatform?.();
  const h = window.location.hostname;
  return Boolean(cap) && (h === "localhost" || h === "127.0.0.1" || h === "");
}

/**
 * Resolve a packaged-art path for <img>/CSS. Item art ships inside the app (/offline-art/items) so the
 * offline sheet shows it with no host; everything else goes to the connected host's origin.
 */
export function artSrc(path: string): string {
  if (!path || /^(https?:|data:|blob:)/i.test(path)) return path;
  const item = path.match(/^\/api\/art\/items\/([A-Za-z0-9_.,-]+\.webp)$/);
  if (item && onBundledShell()) return `/offline-art/items/${item[1]}`;
  if (path.startsWith("/api/") && isCrossOriginApi()) return apiUrl(path);
  return path;
}

const URL_IN_CSS = /url\((["']?)(\/api\/[^"')]+)\1\)/g;
/**
 * Many components use relative /api/art/… paths. When the page and the API are on different origins
 * (the app's bundled shell talking to a host), rewrite them as they render so the art still loads.
 */
export function installArtRewriter(doc: Document = document): () => void {
  const fixEl = (el: Element) => {
    if (el instanceof HTMLImageElement) {
      const s = el.getAttribute("src");
      if (s && s.startsWith("/api/")) { const n = artSrc(s); if (n !== s) el.setAttribute("src", n); }
    }
    const st = el.getAttribute("style");
    if (st && st.includes("url(") && st.includes("/api/")) {
      const n = st.replace(URL_IN_CSS, (_m, q, p) => `url(${q}${artSrc(p)}${q})`);
      if (n !== st) el.setAttribute("style", n);
    }
  };
  const sweep = (root: Element) => { fixEl(root); root.querySelectorAll("img[src^='/api/'], [style*='/api/']").forEach(fixEl); };
  if (!(onBundledShell() || isCrossOriginApi())) return () => {};
  sweep(doc.documentElement);
  const mo = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "attributes") fixEl(m.target as Element);
      else m.addedNodes.forEach((n) => { if (n.nodeType === 1) sweep(n as Element); });
    }
  });
  mo.observe(doc.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "style"] });
  return () => mo.disconnect();
}
