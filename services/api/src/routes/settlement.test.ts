import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Chain, startChain } from "@catraca/shared/testing/chain";
import { type Scenario, scenario } from "@catraca/shared/testing/scenario";
import { createTestApp, type TestApp } from "../testing";

/** The demo deploys with a 10-minute settlement; the API must follow the chain, not a constant. */
describe("settlement period comes from the deployment", () => {
  let chain: Chain;
  let t: TestApp;
  let s: Scenario;
  let server: { url: string; stop: () => void };

  beforeAll(async () => {
    chain = await startChain({ settlementSeconds: 600 });
    t = await createTestApp(chain);
    server = t.serve();
    s = scenario({ rpcUrl: chain.rpcUrl, bundlerUrl: `${server.url}/rpc`, deployments: chain.deployments });
  }, 120_000);
  afterAll(async () => {
    server?.stop();
    await chain?.stop();
  });

  test("an event is Settled and withdrawable 600 s after it ends", async () => {
    const org = await s.organizer(81n);
    const fan = await s.account(82n);
    const ev = await s.createEvent(org);
    await fan.send(s.actions.buyTickets(s.d, ev.id, 1, ev.cfg.faceValue));

    await s.warpTo(Number(ev.cfg.end) + 599);
    await t.sync();
    expect((await t.get(`/events/${ev.id}`)).body.phase).toBe("Ended");

    await s.warpTo(Number(ev.cfg.end) + 600);
    await t.sync();
    expect((await t.get(`/events/${ev.id}`)).body.phase).toBe("Settled");
    await org.send(s.actions.withdraw(s.d, ev.id));
    await t.sync();
    const dash = await t.get(`/organizer/${org.address}/events/${ev.id}/dashboard`);
    expect(dash.body.event).toMatchObject({ phase: "Settled", withdrawn: true, proceedsHeld: "0" });
  }, 120_000);
});
