import { copyFileSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

/** `VITE_BASE=/catraca/` builds for GitHub Pages; "/" everywhere else. */
const base = process.env.VITE_BASE ?? "/";

/** Static hosts serve 404.html for unknown paths: make it the app, so deep links work. */
function spaFallback(): Plugin {
  let outDir = "dist";
  return {
    name: "catraca-spa-fallback",
    apply: "build",
    configResolved: (c) => {
      outDir = c.build.outDir;
    },
    closeBundle: () => copyFileSync(join(outDir, "index.html"), join(outDir, "404.html")),
  };
}

export default defineConfig({
  base,
  plugins: [
    spaFallback(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      // The service worker caches the app shell so tickets (rotating QR) and the gate scanner work offline.
      devOptions: { enabled: process.env.PWA_DEV === "1", type: "module", navigateFallback: "index.html" },
      workbox: { navigateFallback: `${base}index.html`, globPatterns: ["**/*.{js,css,html,svg,png,woff2}"] },
      manifest: {
        name: "Catraca",
        short_name: "Catraca",
        description: "Fair tickets with a resale price cap",
        theme_color: "#0f172a",
        background_color: "#0f172a",
        display: "standalone",
        start_url: base,
        scope: base,
        icons: [{ src: `${base}icon.svg`, sizes: "any", type: "image/svg+xml", purpose: "any" }],
      },
    }),
  ],
  server: { host: "localhost", port: 5173 },
  preview: { host: "localhost", port: 5173 },
});
