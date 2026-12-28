import { createPublicClient, http, type PublicClient } from "viem";
import { type CatracaClient, createCatracaClient } from "../account/client";
import { actions, type EventConfigInput, eventIdFromTx } from "../actions";
import type { Deployments } from "../config";
import { SoftPasskey } from "./soft-passkey";

/** Drives realistic multi-user flows (soft-passkey accounts through the bundler) for tests and the demo seed. */
export function scenario(opts: { rpcUrl: string; bundlerUrl: string; deployments: Deployments }) {
  const d = opts.deployments;
  const client = createPublicClient({ transport: http(opts.rpcUrl) }) as PublicClient;

  async function rpc(method: string, params: unknown[] = []) {
    const res = await fetch(opts.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return ((await res.json()) as { result: unknown }).result;
  }

  async function now(): Promise<number> {
    return Number((await client.getBlock({ blockTag: "latest" })).timestamp);
  }

  async function warpTo(t: number | bigint) {
    const target = Math.max(Number(t), (await now()) + 1);
    await rpc("evm_setNextBlockTimestamp", [target]);
    await rpc("evm_mine");
  }

  async function account(seed: bigint, money = true): Promise<CatracaClient & { key: SoftPasskey }> {
    const key = new SoftPasskey(seed);
    const c = await createCatracaClient({
      rpcUrl: opts.rpcUrl,
      bundlerUrl: opts.bundlerUrl,
      deployments: d,
      signer: key,
    });
    if (money) await c.send([...actions.faucet(d), ...actions.faucet(d)]);
    return Object.assign(c, { key });
  }

  async function defaultConfig(overrides: Partial<EventConfigInput> = {}): Promise<EventConfigInput> {
    const t = BigInt(await now());
    const saleStart = t + 60n;
    const doorsOpen = saleStart + 7n * 86_400n;
    return {
      name: "Test Show",
      venue: "Test Arena",
      saleStart,
      doorsOpen,
      start: doorsOpen + 3_600n,
      end: doorsOpen + 4n * 3_600n,
      supply: 100,
      faceValue: 50_000_000n,
      markupCapBps: 1000,
      resaleFeeBps: 500,
      limitPerAccount: 4,
      ...overrides,
    };
  }

  /** Organizer creates an event; sales are opened (time warped to saleStart) unless `draft`. */
  async function createEvent(org: CatracaClient, overrides: Partial<EventConfigInput> = {}, draft = false) {
    const cfg = await defaultConfig(overrides);
    const r = await org.send(actions.createEvent(d, cfg));
    const id = await eventIdFromTx(client, d.events, r.txHash);
    if (!draft) await warpTo(cfg.saleStart);
    return { id, cfg };
  }

  async function organizer(seed: bigint) {
    const org = await account(seed, false);
    await org.send(actions.becomeOrganizer(d));
    return org;
  }

  return { client, d, rpc, now, warpTo, account, organizer, defaultConfig, createEvent, actions };
}

export type Scenario = ReturnType<typeof scenario>;
