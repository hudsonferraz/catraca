import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Chain, startChain } from "../packages/shared/src/testing/chain";
import { createTestApp, type TestApp } from "../services/api/src/testing";
import { type SeedResult, seedDemo } from "./seed-demo";

describe("demo seed", () => {
  let chain: Chain;
  let t: TestApp;
  let server: { url: string; stop: () => void };
  let r: SeedResult;

  beforeAll(async () => {
    chain = await startChain();
    t = await createTestApp(chain);
    server = t.serve();
    r = await seedDemo({ rpcUrl: chain.rpcUrl, apiUrl: server.url, deployments: chain.deployments });
    await t.sync();
  }, 300_000);
  afterAll(async () => {
    server?.stop();
    await chain?.stop();
  });

  test("creates an organizer, six fans and three events", () => {
    expect(r.skipped).toBe(false);
    expect(r.fans).toHaveLength(6);
    expect(new Set(r.fans).size).toBe(6);
    expect(r.events.map((e) => e.name)).toEqual([
      "Neon Garden Live",
      "Late Jazz Sessions",
      "Open Air Festival (cancelled)",
    ]);
  });

  test("sales, resales and the cancellation are visible through the API", async () => {
    const [indie, jazz, rain] = r.events;
    const ev = async (id: string) => (await t.get(`/events/${id}`)).body;
    expect(await ev(indie!.id)).toMatchObject({ sold: 12, phase: "OnSale" });
    expect(await ev(jazz!.id)).toMatchObject({ sold: 3, phase: "OnSale" });
    expect(await ev(rain!.id)).toMatchObject({ sold: 3, cancelled: true, phase: "Cancelled" });
    expect((await t.get(`/events/${indie!.id}/resales`)).body).toHaveLength(2);
    expect((await t.get(`/events/${jazz!.id}/resales`)).body).toHaveLength(1);
    expect((await t.get(`/events/${indie!.id}/listings`)).body).toHaveLength(1);
    const dash = (await t.get(`/organizer/${r.organizer}/events/${indie!.id}/dashboard`)).body;
    expect(dash).toMatchObject({ resaleCount: 2, openListings: 1 });
  });

  test("running it again on the same chain changes nothing", async () => {
    const again = await seedDemo({
      rpcUrl: chain.rpcUrl,
      apiUrl: server.url,
      deployments: chain.deployments,
    });
    expect(again.skipped).toBe(true);
    expect(again.events.map((e) => e.id)).toEqual(r.events.map((e) => e.id));
    expect(again.fans).toEqual(r.fans);
  });
});
