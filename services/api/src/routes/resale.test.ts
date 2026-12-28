import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { tokenIdOf } from "@catraca/shared/actions";
import { type Chain, startChain } from "@catraca/shared/testing/chain";
import { type Scenario, scenario } from "@catraca/shared/testing/scenario";
import { createTestApp, type TestApp } from "../testing";

describe("listings and resales routes", () => {
  let chain: Chain;
  let t: TestApp;
  let s: Scenario;
  let server: { url: string; stop: () => void };
  let eventId: bigint;
  let seller: Awaited<ReturnType<Scenario["account"]>>;
  let buyer: Awaited<ReturnType<Scenario["account"]>>;

  beforeAll(async () => {
    chain = await startChain();
    t = await createTestApp(chain);
    server = t.serve();
    s = scenario({ rpcUrl: chain.rpcUrl, bundlerUrl: `${server.url}/rpc`, deployments: chain.deployments });
    const org = await s.organizer(11n);
    seller = await s.account(12n);
    buyer = await s.account(13n);
    ({ id: eventId } = await s.createEvent(org));
    await seller.send(s.actions.buyTickets(s.d, eventId, 3, 50_000_000n));
    await seller.send(s.actions.list(s.d, tokenIdOf(eventId, 1n), 55_000_000n));
    await seller.send(s.actions.list(s.d, tokenIdOf(eventId, 2n), 40_000_000n));
    await seller.send(s.actions.list(s.d, tokenIdOf(eventId, 3n), 45_000_000n));
    await seller.send(s.actions.cancelListing(s.d, tokenIdOf(eventId, 3n)));
    await buyer.send(s.actions.buyListing(s.d, tokenIdOf(eventId, 1n), 55_000_000n));
    await t.sync();
  }, 120_000);
  afterAll(async () => {
    server?.stop();
    await chain?.stop();
  });

  test("GET /events/:id/listings shows open listings only, without addresses", async () => {
    const { body } = await t.get(`/events/${eventId}/listings`);
    expect(body).toEqual([
      { tokenId: String(tokenIdOf(eventId, 2n)), price: "40000000", listedAt: expect.any(Number) },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/0x[0-9a-f]{40}/i);
  });

  test("GET /events/:id/resales shows price, fee, cap and time, without addresses", async () => {
    const { body } = await t.get(`/events/${eventId}/resales`);
    expect(body).toEqual([
      {
        tokenId: String(tokenIdOf(eventId, 1n)),
        price: "55000000",
        fee: "2750000",
        maxAllowed: "55000000",
        withinCap: true,
        time: expect.any(Number),
      },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/0x[0-9a-f]{40}/i);
  });

  test("ticket states: buyer holds the resold ticket, seller sees listed and held", async () => {
    const b = (await t.get(`/accounts/${buyer.address}/tickets`)).body;
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ tokenId: String(tokenIdOf(eventId, 1n)), state: "held" });
    const sl = (await t.get(`/accounts/${seller.address}/tickets`)).body;
    expect(sl.map((x: { state: string; listedPrice: string | null }) => [x.state, x.listedPrice])).toEqual([
      ["listed", "40000000"],
      ["held", null],
    ]);
  });

  test("event counts are unchanged by resale", async () => {
    expect((await t.get(`/events/${eventId}`)).body.sold).toBe(3);
  });
});
