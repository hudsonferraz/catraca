import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createPublicClient, http } from "viem";
import { type Chain, startChain } from "./chain";

describe("test chain harness", () => {
  let chain: Chain;
  beforeAll(async () => {
    chain = await startChain();
  });
  afterAll(async () => {
    await chain?.stop();
  });

  test("deploys the stack with code at every core address", async () => {
    const client = createPublicClient({ transport: http(chain.rpcUrl) });
    expect(await client.getChainId()).toBe(31337);
    const d = chain.deployments;
    for (const a of [
      d.entryPoint,
      d.factory,
      d.paymaster,
      d.usd,
      d.ticket,
      d.events,
      d.marketplace,
      d.gate,
    ]) {
      expect(((await client.getCode({ address: a })) ?? "0x").length).toBeGreaterThan(2);
    }
  });
});
