import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Chain, startChain } from "@catraca/shared/testing/chain";
import { runtimeSettings } from "./demo/settings";
import { createTestApp, type TestApp } from "./testing";

describe("app shell", () => {
  let chain: Chain;
  let t: TestApp;
  beforeAll(async () => {
    chain = await startChain();
    t = await createTestApp(chain);
  });
  afterAll(async () => {
    await chain?.stop();
  });

  test("GET /health reports ok with indexed and head block", async () => {
    await t.indexer.tick();
    const res = await t.app.request("/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.chainId).toBe(31337);
    expect(Number(body.headBlock) - Number(body.indexedBlock)).toBeLessThanOrEqual(2);
  });

  test("GET /config exposes chain, bundler and contract addresses", async () => {
    const body = await (await t.app.request("/config")).json();
    expect(body.chainId).toBe(31337);
    expect(body.bundlerUrl).toEndWith("/rpc");
    expect(body.contracts.factory).toBe(chain.deployments.factory);
  });

  test("unknown routes use the error format", async () => {
    const res = await t.app.request("/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found", message: "No route GET /nope" });
  });

  test("CORS allows the web origin", async () => {
    const res = await t.app.request("/health", { headers: { origin: "http://localhost:5173" } });
    expect(res.headers.get("access-control-allow-origin")).toBeTruthy();
  });

  test("GET /config has demo: null locally", async () => {
    expect((await (await t.app.request("/config")).json()).demo).toBeNull();
  });

  test("demo mode: /config describes the demo and CORS only allows the demo origin", async () => {
    const settings = runtimeSettings({ DEMO: "1", CORS_ORIGIN: "https://me.github.io" });
    const d = await createTestApp(chain, { demo: settings.demo, corsOrigin: settings.corsOrigin });
    const body = await (await d.app.request("/config")).json();
    expect(body.demo).toEqual({
      network: "Base Sepolia",
      explorer: "https://sepolia.basescan.org",
      settlementSeconds: 86_400,
    });
    const ok = await d.app.request("/health", { headers: { origin: "https://me.github.io" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://me.github.io");
    const other = await d.app.request("/health", { headers: { origin: "https://evil.example" } });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("GET /health has no demo section locally", async () => {
    expect((await (await t.app.request("/health")).json()).demo).toBeUndefined();
  });

  test("demo mode: /health reports funds and today's budget, and is not ok when funds are low", async () => {
    await t.indexer.tick();
    const funded = await createTestApp(chain, { demo: runtimeSettings({ DEMO: "1" }).demo });
    await funded.indexer.tick();
    const body = await (await funded.app.request("/health")).json();
    expect(body.ok).toBe(true);
    expect(body.demo.opsCap).toBe(2000);
    expect(typeof body.demo.opsToday).toBe("number");
    for (const k of ["paymasterDeposit", "bundlerBalance", "operatorBalance"]) {
      expect(BigInt(body.demo[k])).toBeGreaterThan(0n);
    }
    expect(body.demo.fundsLow).toBe(false);

    const broke = await createTestApp(chain, {
      demo: runtimeSettings({ DEMO: "1", DEMO_LOW_PAYMASTER_WEI: (10n ** 30n).toString() }).demo,
    });
    await broke.indexer.tick();
    const low = await (await broke.app.request("/health")).json();
    expect(low.demo.fundsLow).toBe(true);
    expect(low.ok).toBe(false);
  });
});
