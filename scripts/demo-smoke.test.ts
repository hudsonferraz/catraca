import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Chain, startChain } from "../packages/shared/src/testing/chain";
import { runtimeSettings } from "../services/api/src/demo/settings";
import { createActivity } from "../services/api/src/demo/showcase";
import { createTestApp, type TestApp } from "../services/api/src/testing";
import { smoke } from "./demo-smoke";

describe("demo:smoke", () => {
  let chain: Chain;
  let t: TestApp;
  let api: { url: string; stop: () => void };
  let web: ReturnType<typeof Bun.serve>;
  let page = '<!doctype html><html><body><div id="root"></div></body></html>';
  const activity = createActivity();

  beforeAll(async () => {
    chain = await startChain();
    t = await createTestApp(chain, { demo: runtimeSettings({ DEMO: "1" }).demo, activity });
    await t.sync();
    api = t.serve();
    web = Bun.serve({
      port: 0,
      fetch: () => new Response(page, { headers: { "content-type": "text/html" } }),
    });
  }, 60_000);
  afterAll(async () => {
    api?.stop();
    web?.stop(true);
    await chain?.stop();
  });

  const webUrl = () => `http://127.0.0.1:${web.port}/catraca/`;

  test("passes against a healthy demo API and web page, without counting as a visitor", async () => {
    expect(await smoke({ apiUrl: api.url, webUrl: webUrl(), chainId: 31337 })).toEqual([]);
    expect(activity.active()).toBe(false);
  });

  test("fails on the wrong chain, a missing web page, or an API that isn't in demo mode", async () => {
    expect((await smoke({ apiUrl: api.url, webUrl: webUrl(), chainId: 84532 })).join()).toMatch(/chain/);
    const local = (await createTestApp(chain)).serve();
    expect((await smoke({ apiUrl: local.url, webUrl: webUrl(), chainId: 31337 })).join()).toMatch(/demo/);
    local.stop();
    page = "nope";
    expect((await smoke({ apiUrl: api.url, webUrl: webUrl(), chainId: 31337 })).join()).toMatch(/web/i);
    page = '<!doctype html><html><body><div id="root"></div></body></html>';
    expect((await smoke({ apiUrl: "http://127.0.0.1:9", webUrl: webUrl(), chainId: 31337 })).join()).toMatch(
      /health/,
    );
  });

  test("fails when /health says ok: false (funds low)", async () => {
    const low = await createTestApp(chain, {
      demo: runtimeSettings({ DEMO: "1", DEMO_LOW_OPERATOR_WEI: (10n ** 30n).toString() }).demo,
    });
    await low.sync();
    const s = low.serve();
    expect((await smoke({ apiUrl: s.url, webUrl: webUrl(), chainId: 31337 })).join()).toMatch(/not ok/);
    s.stop();
  });
});
