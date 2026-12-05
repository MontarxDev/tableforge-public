import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";

/** Ship the item illustrations with the client so the app's offline sheet shows them with no host. */
function offlineItemArt(): Plugin {
  const src = path.resolve(__dirname, "../../data/art/items");
  return {
    name: "tf-offline-item-art",
    apply: "build",
    writeBundle(opts) {
      const out = path.resolve(opts.dir ?? "dist", "offline-art/items");
      if (!fs.existsSync(src)) return;
      fs.mkdirSync(out, { recursive: true });
      for (const f of fs.readdirSync(src)) if (f.endsWith(".webp")) fs.copyFileSync(path.join(src, f), path.join(out, f));
    },
  };
}

export default defineConfig({
  plugins: [react(), offlineItemArt()],
  server: {
    port: 5173,
    proxy: {
      "/api": process.env.TF_API_PROXY ?? "http://127.0.0.1:8787",
    },
  },
});
