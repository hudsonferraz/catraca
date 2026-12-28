import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Chain, startChain } from "@catraca/shared/testing/chain";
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
});
