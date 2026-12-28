import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      // The service worker caches the app shell so tickets (rotating QR) and the gate scanner work offline.
      devOptions: { enabled: process.env.PWA_DEV === "1", type: "module", navigateFallback: "index.html" },
      workbox: { navigateFallback: "/index.html", globPatterns: ["**/*.{js,css,html,svg,png,woff2}"] },
      manifest: {
        name: "Catraca",
        short_name: "Catraca",
        description: "Fair tickets with a resale price cap",
        theme_color: "#0f172a",
        background_color: "#0f172a",
        display: "standalone",
        start_url: "/",
        icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
      },
    }),
  ],
  server: { host: "localhost", port: 5173 },
  preview: { host: "localhost", port: 5173 },
});
