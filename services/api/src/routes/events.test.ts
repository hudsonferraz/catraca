import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { tokenIdOf } from "@catraca/shared/actions";
import { type Chain, startChain } from "@catraca/shared/testing/chain";
import { type Scenario, scenario } from "@catraca/shared/testing/scenario";
import { createTestApp, type TestApp } from "../testing";

describe("events and account tickets routes", () => {
  let chain: Chain;
  let t: TestApp;
  let s: Scenario;
  let server: { url: string; stop: () => void };
  let eventId: bigint;
  let fanA: Awaited<ReturnType<Scenario["account"]>>;
  let fanB: Awaited<ReturnType<Scenario["account"]>>;

  beforeAll(async () => {
    chain = await startChain();
    t = await createTestApp(chain);
    server = t.serve();
    s = scenario({ rpcUrl: chain.rpcUrl, bundlerUrl: `${server.url}/rpc`, deployments: chain.deployments });
    const org = await s.organizer(1n);
    fanA = await s.account(2n);
    fanB = await s.account(3n);
    ({ id: eventId } = await s.createEvent(org, { name: "Rock Night", venue: "Arena", supply: 10 }));
    await fanA.send(s.actions.buyTickets(s.d, eventId, 2, 50_000_000n));
    await fanB.send(s.actions.buyTickets(s.d, eventId, 1, 50_000_000n));
    await t.sync();
  }, 120_000);
  afterAll(async () => {
    server?.stop();
    await chain?.stop();
  });

  test("GET /events lists events with phase, counts and rules", async () => {
    const { status, body } = await t.get("/events");
    expect(status).toBe(200);
    expect(body).toHaveLength(1);
    const e = body[0];
    expect(e.id).toBe(String(eventId));
    expect(e.name).toBe("Rock Night");
    expect(e.phase).toBe("OnSale");
    expect(e.sold).toBe(3);
    expect(e.supply).toBe(10);
    expect(e.remaining).toBe(7);
    expect(e.faceValue).toBe("50000000");
    expect(e.markupCapBps).toBe(1000);
    expect(e.resaleFeeBps).toBe(500);
    expect(e.limitPerAccount).toBe(4);
    expect(e.maxResalePrice).toBe("55000000");
  });

  test("GET /events/:id returns full rules and matches the chain", async () => {
    const { body } = await t.get(`/events/${eventId}`);
    const onchain = (await s.client.readContract({
      address: s.d.events,
      abi: (await import("@catraca/shared/abis")).catracaEventsAbi,
      functionName: "getEvent",
      args: [eventId],
    })) as { sold: number; saleStart: bigint; doorsOpen: bigint; end: bigint };
    expect(body.sold).toBe(Number(onchain.sold));
    expect(body.saleStart).toBe(Number(onchain.saleStart));
    expect(body.doorsOpen).toBe(Number(onchain.doorsOpen));
    expect(body.end).toBe(Number(onchain.end));
    expect(body.venue).toBe("Arena");
    expect(body.cancelled).toBe(false);
  });

  test("GET /events/:id for an unknown event is 404", async () => {
    const res = await t.get("/events/999");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("not_found");
  });

  test("GET /accounts/:address/tickets lists held tickets", async () => {
    const { body } = await t.get(`/accounts/${fanA.address}/tickets`);
    expect(body.map((x: { tokenId: string }) => x.tokenId)).toEqual([
      String(tokenIdOf(eventId, 1n)),
      String(tokenIdOf(eventId, 2n)),
    ]);
    expect(body[0]).toMatchObject({
      eventId: String(eventId),
      eventName: "Rock Night",
      state: "held",
      attended: false,
    });
    const b = await t.get(`/accounts/${fanB.address.toLowerCase()}/tickets`);
    expect(b.body).toHaveLength(1);
    expect(b.body[0].tokenId).toBe(String(tokenIdOf(eventId, 3n)));
  });

  test("GET /accounts/:address/tickets rejects a malformed address", async () => {
    const res = await t.get("/accounts/nope/tickets");
    expect(res.status).toBe(400);
  });

  test("phase follows chain time", async () => {
    const ev = (await t.get(`/events/${eventId}`)).body;
    await s.warpTo(ev.doorsOpen);
    expect((await t.get(`/events/${eventId}`)).body.phase).toBe("DoorsOpen");
  });
});
