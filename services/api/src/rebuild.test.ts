import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { tokenIdOf } from "@catraca/shared/actions";
import { type Chain, startChain } from "@catraca/shared/testing/chain";
import { type Scenario, scenario } from "@catraca/shared/testing/scenario";
import { createTestApp, type TestApp } from "./testing";

/** FR-012: the read model is only a cache of chain logs; a host restart with an empty disk loses nothing. */
describe("rebuild from chain logs", () => {
  let chain: Chain;
  let t: TestApp;
  let s: Scenario;
  let server: { url: string; stop: () => void };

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

  test("a new app with an empty database serves identical events, tickets, resales and dashboard", async () => {
    const org = await s.organizer(51n);
    const a = await s.account(52n);
    const b = await s.account(53n);
    const { id } = await s.createEvent(org, { supply: 20 });
    const { id: cancelled } = await s.createEvent(org, { supply: 5 });
    await a.send(s.actions.buyTickets(s.d, id, 3, 50_000_000n));
    await b.send(s.actions.buyTickets(s.d, cancelled, 1, 50_000_000n));
    await a.send(s.actions.list(s.d, tokenIdOf(id, 1n), 55_000_000n));
    await b.send(s.actions.buyListing(s.d, tokenIdOf(id, 1n), 55_000_000n));
    await a.send(s.actions.list(s.d, tokenIdOf(id, 2n), 52_000_000n));
    await org.send(s.actions.cancelEvent(s.d, cancelled));
    await t.sync();

    const paths = [
      "/events",
      `/events/${id}`,
      `/events/${cancelled}`,
      `/events/${id}/listings`,
      `/events/${id}/resales`,
      `/accounts/${a.address}/tickets`,
      `/accounts/${b.address}/tickets`,
      `/organizer/${org.address}/events`,
      `/organizer/${org.address}/events/${id}/dashboard`,
    ];
    const snapshot = async (app: TestApp) =>
      Promise.all(paths.map(async (p) => ({ p, ...(await app.get(p)) })));
    const before = await snapshot(t);
    expect(before.every((r) => r.status === 200)).toBe(true);

    const fresh = await createTestApp(chain);
    await fresh.sync();
    expect(await snapshot(fresh)).toEqual(before);
  }, 120_000);
});
