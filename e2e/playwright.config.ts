import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

/** E2E runs its own stack on separate ports so it never touches `bun run dev`. */
export const E2E = {
  anvilPort: 8645,
  apiPort: 8887,
  webPort: 5273,
  get rpcUrl() {
    return `http://127.0.0.1:${this.anvilPort}`;
  },
  get apiUrl() {
    return `http://127.0.0.1:${this.apiPort}`;
  },
  get webUrl() {
    return `http://localhost:${this.webPort}`;
  },
  deployments: join(import.meta.dirname, "..", "deployments", "e2e.json"),
};

const root = join(import.meta.dirname, "..");

export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: { baseURL: E2E.webUrl, trace: "retain-on-failure", ...devices["Desktop Chrome"] },
  webServer: [
    {
      command: "bun scripts/dev.ts",
      cwd: root,
      url: `${E2E.apiUrl}/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      env: {
        ANVIL_PORT: String(E2E.anvilPort),
        API_PORT: String(E2E.apiPort),
        DEV_NO_WEB: "1",
        DEPLOYMENTS: E2E.deployments,
        DB_PATH: join(root, "data", "e2e.sqlite"),
      },
    },
    {
      // Production build + preview so the service worker (offline app shell) is active.
      command: `bunx vite build && bunx vite preview --port ${E2E.webPort} --strictPort`,
      cwd: join(root, "apps", "web"),
      url: E2E.webUrl,
      timeout: 180_000,
      reuseExistingServer: false,
      env: { VITE_API_URL: E2E.apiUrl },
    },
  ],
});
