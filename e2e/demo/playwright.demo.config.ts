import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * The public-demo build on its own stack: API with DEMO=1 and a 10-minute settlement, web built for
 * GitHub Pages (`/catraca/`, VITE_DEMO=1). Separate ports and config so its per-IP limits never
 * touch the main E2E specs (all local requests share one IP).
 */
export const DEMO_E2E = {
  anvilPort: 8646,
  apiPort: 8888,
  webPort: 5274,
  base: "/catraca/",
  get rpcUrl() {
    return `http://127.0.0.1:${this.anvilPort}`;
  },
  get apiUrl() {
    return `http://127.0.0.1:${this.apiPort}`;
  },
};

const root = join(import.meta.dirname, "..", "..");

export default defineConfig({
  testDir: ".",
  testMatch: /.*\.demo\.ts/,
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${DEMO_E2E.webPort}`,
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: [
    {
      command: "bun scripts/dev.ts",
      cwd: root,
      url: `${DEMO_E2E.apiUrl}/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      env: {
        ANVIL_PORT: String(DEMO_E2E.anvilPort),
        API_PORT: String(DEMO_E2E.apiPort),
        DEV_NO_WEB: "1",
        DEPLOYMENTS: join(root, "deployments", "e2e-demo.json"),
        DB_PATH: join(root, "data", "e2e-demo.sqlite"),
        SETTLEMENT_SECONDS: "600",
        DEMO: "1",
        DEMO_NETWORK: "Base Sepolia",
        // Every request here comes from 127.0.0.1: keep the abuse limits out of the way.
        DEMO_OPS_PER_DAY: "100000",
        DEMO_IP_OPS: "100000",
        DEMO_IP_ACCOUNTS: "100000",
        DEMO_IP_CLAIMS: "100000",
        DEMO_SENDER_OPS: "100000",
        CONFIRMATIONS: "0",
        POLL_MS: "1000",
        DEMO_LOW_PAYMASTER_WEI: "0",
        DEMO_LOW_BUNDLER_WEI: "0",
        DEMO_LOW_OPERATOR_WEI: "0",
      },
    },
    {
      command: `bunx vite build --outDir dist-demo && bunx vite preview --outDir dist-demo --port ${DEMO_E2E.webPort} --strictPort`,
      cwd: join(root, "apps", "web"),
      url: `http://localhost:${DEMO_E2E.webPort}${DEMO_E2E.base}`,
      timeout: 180_000,
      reuseExistingServer: false,
      env: { VITE_API_URL: DEMO_E2E.apiUrl, VITE_BASE: DEMO_E2E.base, VITE_DEMO: "1" },
    },
  ],
});
