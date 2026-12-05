import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Store shell: ships the built @tableforge/client web UI.
 * Remote play is the point — after Connect, the WebView navigates to the DM's
 * HTTPS tunnel (allowNavigation). Bundled localhost is only the Connect / Home screen.
 */
const config: CapacitorConfig = {
  appId: "com.montarx.tableforge",
  appName: "Tableforge",
  webDir: "../client/dist",
  server: {
    // Allow navigating from the bundled Connect screen onto quick tunnels / named hosts.
    allowNavigation: [
      "*.trycloudflare.com",
      "*.tableforge.local",
      // LAN / emulator hosts (the "Local network" switch in Connect gates http to these).
      "*.local",
      "localhost",
      "10.*.*.*",
      "192.168.*.*",
      "172.*.*.*",
    ],
    // Cleartext LAN only when the player enables "Local network" in Connect;
    // Android still needs usesCleartextTraffic behind that product flavor / network security config.
    // http:// is allowed only for LAN hosts the player opts into (Connect → "Local network").
    cleartext: true,
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      backgroundColor: "#1a1410",
    },
  },
  android: {
    // The bundled shell (https://localhost) talks to LAN / emulator hosts over http:// after the
    // player picks a private host or turns on "Local network"; tunnels stay HTTPS.
    allowMixedContent: true,
    backgroundColor: "#1a1410",
  },
  ios: {
    contentInset: "automatic",
    backgroundColor: "#1a1410",
    scheme: "Tableforge",
  },
};

export default config;
