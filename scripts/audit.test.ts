import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { tokenIdOf } from "../packages/shared/src/actions";
import { admissionsTypedData } from "../packages/shared/src/gate";
import { type Chain, startChain } from "../packages/shared/src/testing/chain";
import { type Scenario, scenario } from "../packages/shared/src/testing/scenario";
import { createTestApp, type TestApp } from "../services/api/src/testing";
import { audit } from "./audit";

const FIELDS = [
  "sold",
  "remaining",
  "refunded",
  "proceedsHeld",
  "resaleCount",
  "resaleVolume",
  "feesEarned",
  "openListings",
  "admissions",
] as const;

describe("chain-direct audit", () => {
  let chain: Chain;
  let t: TestApp;
  let s: Scenario;
  let server: { url: string; stop: () => void };
  let org: Awaited<ReturnType<Scenario["organizer"]>>;
  let live: bigint;
  let cancelled: bigint;

  beforeAll(async () => {
    chain = await startChain();
    t = await createTestApp(chain);
    server = t.serve();
    s = scenario({ rpcUrl: chain.rpcUrl, bundlerUrl: `${server.url}/rpc`, deployments: chain.deployments });
    org = await s.organizer(71n);
    const [a, b, c] = await Promise.all([72n, 73n, 74n].map((k) => s.account(k)));
    const scanner = privateKeyToAccount(generatePrivateKey());

    // Cancelled event: 3 sold, one of them listed, two refunds claimed, one still pending.
    cancelled = (await s.createEvent(org, { supply: 10 })).id;
    await a!.send(s.actions.buyTickets(s.d, cancelled, 3, 50_000_000n));
    await a!.send(s.actions.list(s.d, tokenIdOf(cancelled, 1n), 52_000_000n));
    await org.send(s.actions.cancelEvent(s.d, cancelled));
    await a!.send(s.actions.claimRefund(s.d, tokenIdOf(cancelled, 1n)));
    await a!.send(s.actions.claimRefund(s.d, tokenIdOf(cancelled, 2n)));

    // Live event: sales, resales, an open listing, a cancelled listing, admissions with a duplicate.
    const ev = await s.createEvent(org, { supply: 20 });
    live = ev.id;
    await a!.send(s.actions.buyTickets(s.d, live, 4, 50_000_000n));
    await b!.send(s.actions.buyTickets(s.d, live, 2, 50_000_000n));
    await a!.send(s.actions.list(s.d, tokenIdOf(live, 1n), 54_000_000n));
    await a!.send(s.actions.list(s.d, tokenIdOf(live, 2n), 55_000_000n));
    await a!.send(s.actions.list(s.d, tokenIdOf(live, 3n), 51_000_000n));
    await a!.send(s.actions.cancelListing(s.d, tokenIdOf(live, 3n)));
    await c!.send(s.actions.buyListing(s.d, tokenIdOf(live, 1n), 54_000_000n));
    await org.send(s.actions.setScanner(s.d, live, scanner.address, true));
    await s.warpTo(ev.cfg.doorsOpen - 60n);
    const now = BigInt(await s.now());
    const ids = [tokenIdOf(live, 5n), tokenIdOf(live, 5n)];
    const times = [now, now + 5n];
    const sig = await scanner.signTypedData(
      admissionsTypedData({ chainId: 31337, gate: s.d.gate, eventId: live, tokenIds: ids, times, nonce: 9n }),
    );
    const res = await t.app.request("/admissions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        eventId: String(live),
        tokenIds: ids.map(String),
        times: times.map(Number),
        nonce: "9",
        sig,
      }),
    });
    expect(res.status).toBe(200);
    await t.sync();
  }, 180_000);

  afterAll(async () => {
    server?.stop();
    await chain?.stop();
  });

  for (const which of ["live", "cancelled"] as const) {
    test(`${which} event: audit from logs matches the dashboard and the contracts`, async () => {
      const id = which === "live" ? live : cancelled;
      const report = await audit(s.client as PublicClient, s.d, id);
      expect(report.mismatches).toEqual([]);
      const { status, body } = await t.get(`/organizer/${org.address}/events/${id}/dashboard`);
      expect(status).toBe(200);
      for (const f of FIELDS) expect({ [f]: report[f] }).toEqual({ [f]: body[f] });
      expect(report.duplicates).toBe(body.duplicates.length);
    });
  }

  test("figures are the expected ones", async () => {
    const r = await audit(s.client as PublicClient, s.d, live);
    expect(r).toMatchObject({
      sold: 6,
      resaleCount: 1,
      resaleVolume: "54000000",
      openListings: 1,
      admissions: 1,
      duplicates: 1,
    });
    const c = await audit(s.client as PublicClient, s.d, cancelled);
    expect(c).toMatchObject({ sold: 3, refunded: 2, proceedsHeld: "50000000", openListings: 0 });
  });
});
