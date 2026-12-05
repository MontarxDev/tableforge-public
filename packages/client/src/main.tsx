import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme/tokens.css";
import "./theme/surfaces.css";
import "./theme/stage.css";
import "./components/ui/icon.css";
import "./components/ui/hotbar.css";
import "./components/hud/sheet-gilded.css";
import { MapLab } from "./pages/MapLab";
import { DualTablePage } from "./pages/DualTablePage";
import "./styles.css";
import { installArtRewriter } from "./art-src";
import "./theme-parchment.css";
import { applyTextSize, readTextSize } from "./textSize";

installArtRewriter();
applyTextSize(readTextSize());

const tableScreen = window.location.pathname.match(/^\/table\/([^/]+)\/?$/);
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {tableScreen ? <DualTablePage campaignId={decodeURIComponent(tableScreen[1]!)} /> : window.location.pathname === "/maplab" ? <MapLab /> : <App />}
  </React.StrictMode>,
);

/** Register the PWA service worker (shell cache only; APIs stay network). */
if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* offline / private / unsupported — play still works without SW */
    });
  });
}
