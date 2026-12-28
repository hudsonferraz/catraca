import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { catracaEventsAbi, catracaMarketplaceAbi, catracaTicketAbi } from "@catraca/shared/abis";
import { tokenIdOf } from "@catraca/shared/actions";
import { admissionsTypedData } from "@catraca/shared/gate";
import { type Chain, startChain } from "@catraca/shared/testing/chain";
import { type Scenario, scenario } from "@catraca/shared/testing/scenario";
import { parseAbiItem } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createTestApp, type TestApp } from "../testing";

describe("organizer dashboard", () => {
  let chain: Chain;
  let t: TestApp;
  let s: Scenario;
  let server: { url: string; stop: () => void };
  let eventId: bigint;
  let org: Awaited<ReturnType<Scenario["account"]>>;
  const scannerA = privateKeyToAccount(generatePrivateKey());
  const scannerB = privateKeyToAccount(generatePrivateKey());

  beforeAll(async () => {
    chain = await startChain();
    t = await createTestApp(chain);
    server = t.serve();
    s = scenario({ rpcUrl: chain.rpcUrl, bundlerUrl: `${server.url}/rpc`, deployments: chain.deployments });
    org = await s.organizer(51n);
    const fans = await Promise.all([52n, 53n, 54n, 55n, 56n, 57n].map((k) => s.account(k)));
    const ev = await s.createEvent(org, { supply: 60, limitPerAccount: 10 });
    eventId = ev.id;
    // 50 primary sales: fans 0..4 buy 10 each.
    for (let i = 0; i < 5; i++) await fans[i]!.send(s.actions.buyTickets(s.d, eventId, 10, 50_000_000n));
    // 12 listings, 10 resold to fan 5 (who holds 0 and has limit 10) at varying prices.
    for (let i = 0; i < 12; i++) {
      const owner = fans[Math.floor(i / 3)]!;
      const serial = BigInt(Math.floor(i / 3) * 10 + (i % 3) + 1);
      await owner.send(s.actions.list(s.d, tokenIdOf(eventId, serial), BigInt(45_000_000 + i * 900_000)));
    }
    for (let i = 0; i < 10; i++) {
      const serial = BigInt(Math.floor(i / 3) * 10 + (i % 3) + 1);
      await fans[5]!.send(
        s.actions.buyListing(s.d, tokenIdOf(eventId, serial), BigInt(45_000_000 + i * 900_000)),
      );
    }
    // Two scanners admit; one ticket twice (duplicate).
    await org.send([
      ...s.actions.setScanner(s.d, eventId, scannerA.address, true),
      ...s.actions.setScanner(s.d, eventId, scannerB.address, true),
    ]);
    await s.warpTo(ev.cfg.doorsOpen);
    const now = BigInt(await s.now());
    const relay = async (acct: typeof scannerA, ids: bigint[], times: bigint[], nonce: bigint) => {
      const sig = await acct.signTypedData(
        admissionsTypedData({ chainId: 31337, gate: s.d.gate, eventId, tokenIds: ids, times, nonce }),
      );
      const res = await t.app.request("/admissions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          eventId: String(eventId),
          tokenIds: ids.map(String),
          times: times.map(Number),
          nonce: String(nonce),
          sig,
        }),
      });
      expect(res.status).toBe(200);
    };
    await relay(scannerA, [tokenIdOf(eventId, 40n), tokenIdOf(eventId, 41n)], [now, now + 2n], 1n);
    await relay(scannerB, [tokenIdOf(eventId, 40n)], [now + 30n], 1n);
    await t.sync();
  }, 180_000);
  afterAll(async () => {
    server?.stop();
    await chain?.stop();
  });

  test("every figure matches the chain", async () => {
    const { status, body } = await t.get(`/organizer/${org.address}/events/${eventId}/dashboard`);
    expect(status).toBe(200);
    const onchain = (await s.client.readContract({
      address: s.d.events,
      abi: catracaEventsAbi,
      functionName: "getEvent",
      args: [eventId],
    })) as {
      sold: number;
      supply: number;
      proceedsHeld: bigint;
    };
    const resales = await s.client.getLogs({
      address: s.d.marketplace,
      event: parseAbiItem(
        "event ResaleCompleted(uint64 indexed eventId, uint256 indexed tokenId, address seller, address indexed buyer, uint256 price, uint256 fee)",
      ),
      args: { eventId },
      fromBlock: 0n,
    });
    const volume = resales.reduce((a, l) => a + (l.args.price as bigint), 0n);
    const fees = resales.reduce((a, l) => a + (l.args.fee as bigint), 0n);
    const open = await s.client.readContract({
      address: s.d.marketplace,
      abi: catracaMarketplaceAbi,
      functionName: "openListings",
      args: [eventId],
    });
    let attended = 0;
    for (let i = 1n; i <= BigInt(onchain.sold); i++) {
      if (
        await s.client.readContract({
          address: s.d.ticket,
          abi: catracaTicketAbi,
          functionName: "attended",
          args: [tokenIdOf(eventId, i)],
        })
      )
        attended++;
    }

    expect(body.sold).toBe(Number(onchain.sold));
    expect(body.sold).toBe(50);
    expect(body.remaining).toBe(Number(onchain.supply) - Number(onchain.sold));
    expect(body.proceedsHeld).toBe(onchain.proceedsHeld.toString());
    expect(body.resaleCount).toBe(10);
    expect(body.resaleVolume).toBe(volume.toString());
    expect(body.feesEarned).toBe(fees.toString());
    expect(body.openListings).toBe(Number(open));
    expect(body.openListings).toBe(2);
    expect(body.admissions).toBe(attended);
    expect(body.admissions).toBe(2);
    expect(body.duplicates).toHaveLength(1);
    expect(body.duplicates[0]).toMatchObject({ tokenId: String(tokenIdOf(eventId, 40n)) });
    expect(body.scanners.map((x: { address: string }) => x.address).sort()).toEqual(
      [scannerA.address, scannerB.address].map((a) => a.toLowerCase()).sort(),
    );
  });

  test("another account cannot open the dashboard", async () => {
    const res = await t.get(`/organizer/0x${"ab".repeat(20)}/events/${eventId}/dashboard`);
    expect(res.status).toBe(403);
  });
});
