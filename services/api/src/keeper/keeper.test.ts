import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mockUsdAbi } from "@catraca/shared/abis";
import { tokenIdOf } from "@catraca/shared/actions";
import { type Chain, startChain } from "@catraca/shared/testing/chain";
import { type Scenario, scenario } from "@catraca/shared/testing/scenario";
import type { Address } from "viem";
import { createTestApp, type TestApp } from "../testing";
import { startKeeper } from "./keeper";

describe("keeper", () => {
  let chain: Chain;
  let t: TestApp;
  let s: Scenario;
  let server: { url: string; stop: () => void };

  const balance = (a: Address) =>
    s.client.readContract({ address: s.d.usd, abi: mockUsdAbi, functionName: "balanceOf", args: [a] });

  beforeAll(async () => {
    chain = await startChain();
    t = await createTestApp(chain);
    server = t.serve();
    s = scenario({ rpcUrl: chain.rpcUrl, bundlerUrl: `${server.url}/rpc`, deployments: chain.deployments });
  }, 60_000);
  afterAll(async () => {
    server?.stop();
    await chain?.stop();
  });

  async function runKeeper(times = 5) {
    const keeper = startKeeper(t);
    for (let i = 0; i < times; i++) {
      await t.sync();
      await keeper.tick();
    }
    await t.sync();
  }

  test("a cancelled event is fully refunded without any holder action", async () => {
    const org = await s.organizer(21n);
    const a = await s.account(22n);
    const b = await s.account(23n);
    const { id } = await s.createEvent(org, { supply: 120 });
    await a.send(s.actions.buyTickets(s.d, id, 3, 50_000_000n));
    await b.send(s.actions.buyTickets(s.d, id, 2, 50_000_000n));
    await a.send(s.actions.list(s.d, tokenIdOf(id, 1n), 55_000_000n));
    const [aBefore, bBefore] = [await balance(a.address), await balance(b.address)];
    await org.send(s.actions.cancelEvent(s.d, id));

    await runKeeper();

    expect((await balance(a.address)) - aBefore).toBe(150_000_000n);
    expect((await balance(b.address)) - bBefore).toBe(100_000_000n);
    const tickets = [
      ...(await t.get(`/accounts/${a.address}/tickets`)).body,
      ...(await t.get(`/accounts/${b.address}/tickets`)).body,
    ];
    expect(tickets).toHaveLength(5);
    expect(tickets.every((x: { state: string }) => x.state === "refunded")).toBe(true);
    const ev = (await t.get(`/events/${id}`)).body;
    expect(ev.phase).toBe("Cancelled");
    expect(ev.refunded).toBe(5);
    expect(ev.proceedsHeld).toBe("0");
    expect((await t.get(`/events/${id}/listings`)).body).toEqual([]);
  }, 120_000);

  test("open listings are returned to sellers after doors open", async () => {
    const org = await s.organizer(31n);
    const a = await s.account(32n);
    const { id, cfg } = await s.createEvent(org);
    await a.send(s.actions.buyTickets(s.d, id, 2, 50_000_000n));
    await a.send(s.actions.list(s.d, tokenIdOf(id, 1n), 50_000_000n));
    await a.send(s.actions.list(s.d, tokenIdOf(id, 2n), 50_000_000n));
    await s.warpTo(cfg.doorsOpen);

    await runKeeper();

    const tickets = (await t.get(`/accounts/${a.address}/tickets`)).body;
    expect(tickets.map((x: { state: string }) => x.state)).toEqual(["held", "held"]);
    expect((await t.get(`/events/${id}/listings`)).body).toEqual([]);
  }, 120_000);
});
