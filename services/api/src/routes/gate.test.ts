import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { catracaTicketAbi } from "@catraca/shared/abis";
import { tokenIdOf } from "@catraca/shared/actions";
import { admissionsTypedData, SoftDeviceKey, signDelegation, snapshotMessage } from "@catraca/shared/gate";
import { type Chain, startChain } from "@catraca/shared/testing/chain";
import { type Scenario, scenario } from "@catraca/shared/testing/scenario";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createTestApp, type TestApp } from "../testing";

describe("gate routes", () => {
  let chain: Chain;
  let t: TestApp;
  let s: Scenario;
  let server: { url: string; stop: () => void };
  let eventId: bigint;
  let end: number;
  let doorsOpen: number;
  let org: Awaited<ReturnType<Scenario["account"]>>;
  let fan: Awaited<ReturnType<Scenario["account"]>>;
  let outsider: Awaited<ReturnType<Scenario["account"]>>;
  const scanner = privateKeyToAccount(generatePrivateKey());
  const stranger = privateKeyToAccount(generatePrivateKey());
  const device = new SoftDeviceKey(4242n);

  const post = async (path: string, body: unknown) => {
    const res = await t.app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };

  async function snapshotAs(acct = scanner, ts = Math.floor(Date.now() / 1000)) {
    const sig = await acct.signMessage({ message: snapshotMessage(eventId, ts) });
    const res = await t.app.request(`/events/${eventId}/snapshot`, {
      headers: { "x-scanner": acct.address, "x-ts": String(ts), "x-sig": sig },
    });
    return { status: res.status, body: (await res.json()) as any };
  }

  const delegationFor = (who: typeof fan, overrides: { expiresAt?: number } = {}) =>
    signDelegation(
      {
        chainId: 31337,
        account: who.address,
        eventId,
        deviceKey: device.publicKey,
        expiresAt: overrides.expiresAt ?? end,
      },
      (c) => who.key.sign(c),
    );

  beforeAll(async () => {
    chain = await startChain();
    t = await createTestApp(chain);
    server = t.serve();
    s = scenario({ rpcUrl: chain.rpcUrl, bundlerUrl: `${server.url}/rpc`, deployments: chain.deployments });
    org = await s.organizer(41n);
    fan = await s.account(42n);
    outsider = await s.account(43n);
    const ev = await s.createEvent(org);
    eventId = ev.id;
    end = Number(ev.cfg.end);
    doorsOpen = Number(ev.cfg.doorsOpen);
    await fan.send(s.actions.buyTickets(s.d, eventId, 2, 50_000_000n));
    await org.send(s.actions.setScanner(s.d, eventId, scanner.address, true));
    await t.sync();
  }, 120_000);
  afterAll(async () => {
    server?.stop();
    await chain?.stop();
  });

  test("POST /delegations accepts a holder's passkey-signed delegation", async () => {
    const res = await post("/delegations", await delegationFor(fan));
    expect(res.status).toBe(201);
  });

  test("POST /delegations rejects a non-holder", async () => {
    const res = await post("/delegations", await delegationFor(outsider));
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("not_holder");
  });

  test("POST /delegations rejects a signature from another passkey", async () => {
    const forged = await signDelegation(
      { chainId: 31337, account: fan.address, eventId, deviceKey: device.publicKey, expiresAt: end },
      (c) => outsider.key.sign(c),
    );
    const res = await post("/delegations", forged);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("bad_signature");
  });

  test("POST /delegations rejects expiry beyond the event end", async () => {
    const res = await post("/delegations", await delegationFor(fan, { expiresAt: end + 1 }));
    expect(res.status).toBe(400);
  });

  test("snapshot: 409 before doors open", async () => {
    expect((await snapshotAs()).status).toBe(409);
  });

  test("snapshot: 403 for unauthorized or stale requests", async () => {
    await s.warpTo(doorsOpen);
    expect((await snapshotAs(stranger)).status).toBe(403);
    expect((await snapshotAs(scanner, Math.floor(Date.now() / 1000) - 600)).status).toBe(403);
    const ts = Math.floor(Date.now() / 1000);
    const sig = await stranger.signMessage({ message: snapshotMessage(eventId, ts) });
    const res = await t.app.request(`/events/${eventId}/snapshot`, {
      headers: { "x-scanner": scanner.address, "x-ts": String(ts), "x-sig": sig },
    });
    expect(res.status).toBe(403);
  });

  test("snapshot: holders with passkeys and verified delegations", async () => {
    const { status, body } = await snapshotAs();
    expect(status).toBe(200);
    expect(body.eventId).toBe(String(eventId));
    expect(body.end).toBe(end);
    expect(body.cancelled).toBe(false);
    expect(body.holders).toHaveLength(2);
    const h = body.holders[0];
    expect(h.account.toLowerCase()).toBe(fan.address.toLowerCase());
    expect(h.qx).toBe(fan.key.publicKey.x);
    expect(h.delegations).toHaveLength(1);
    expect(h.delegations[0].deviceKey).toEqual(device.publicKey);
    expect(body.used).toEqual([]);
  });

  test("POST /admissions relays a scanner-signed batch and reports duplicates", async () => {
    const tokenIds = [tokenIdOf(eventId, 1n), tokenIdOf(eventId, 2n)];
    const now = await s.now();
    const times = [BigInt(now), BigInt(now + 1)];
    const sig = await scanner.signTypedData(
      admissionsTypedData({ chainId: 31337, gate: s.d.gate, eventId, tokenIds, times, nonce: 1n }),
    );
    const res = await post("/admissions", {
      eventId: String(eventId),
      tokenIds: tokenIds.map(String),
      times: times.map(Number),
      nonce: "1",
      sig,
    });
    expect(res.status).toBe(200);
    expect(res.body.recorded).toBe(2);
    expect(res.body.duplicates).toBe(0);
    expect(res.body.txHash).toMatch(/^0x/);
    expect(
      await s.client.readContract({
        address: s.d.ticket,
        abi: catracaTicketAbi,
        functionName: "attended",
        args: [tokenIds[0]!],
      }),
    ).toBe(true);

    const sig2 = await scanner.signTypedData(
      admissionsTypedData({
        chainId: 31337,
        gate: s.d.gate,
        eventId,
        tokenIds: [tokenIds[0]!],
        times: [BigInt(now + 50)],
        nonce: 2n,
      }),
    );
    const dup = await post("/admissions", {
      eventId: String(eventId),
      tokenIds: [String(tokenIds[0])],
      times: [now + 50],
      nonce: "2",
      sig: sig2,
    });
    expect(dup.body).toMatchObject({ recorded: 0, duplicates: 1 });

    await t.sync();
    const snap = (await snapshotAs()).body;
    expect(snap.used.map((u: { tokenId: string }) => u.tokenId).sort()).toEqual(tokenIds.map(String).sort());
    const tickets = (await t.get(`/accounts/${fan.address}/tickets`)).body;
    expect(tickets.every((x: { attended: boolean; state: string }) => x.attended && x.state === "used")).toBe(
      true,
    );
  });

  test("POST /admissions from an unauthorized scanner is 403", async () => {
    const tokenIds = [tokenIdOf(eventId, 1n)];
    const sig = await stranger.signTypedData(
      admissionsTypedData({ chainId: 31337, gate: s.d.gate, eventId, tokenIds, times: [1n], nonce: 1n }),
    );
    const res = await post("/admissions", {
      eventId: String(eventId),
      tokenIds: tokenIds.map(String),
      times: [1],
      nonce: "1",
      sig,
    });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("ScannerNotAuthorized");
  });
});
