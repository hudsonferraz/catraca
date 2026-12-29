import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, http } from "viem";
import { contractsDir } from "../../../../scripts/lib/foundry";
import { catracaEventsAbi } from "../abis";
import { type Chain, deploy, startChain } from "./chain";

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

  test("deploys into a deployments folder that does not exist yet (fresh checkout)", async () => {
    // `deployments/*.json` is gitignored, so a fresh clone has no such folder.
    const dir = join(contractsDir, "..", "deployments", `fresh-${process.pid}-${Date.now()}`);
    expect(existsSync(dir)).toBe(false);
    try {
      const d = await deploy(chain.rpcUrl, join(dir, "out.json"));
      expect(d.chainId).toBe(31337);
      expect(existsSync(join(dir, "out.json"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test("retries on another port when the chosen one is taken", async () => {
    const squatter = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("busy", { status: 503 }),
    });
    const taken = squatter.port as number;
    let other: Chain | undefined;
    try {
      other = await startChain({ port: taken });
      expect(other.port).not.toBe(taken);
      const client = createPublicClient({ transport: http(other.rpcUrl) });
      expect(await client.getChainId()).toBe(31337);
    } finally {
      await other?.stop();
      squatter.stop(true);
    }
  }, 120_000);

  test("deploy-time settings: settlement period", async () => {
    const short = await startChain({ settlementSeconds: 600 });
    try {
      const client = createPublicClient({ transport: http(short.rpcUrl) });
      const read = (c: Chain) =>
        client.readContract({
          address: c.deployments.events,
          abi: catracaEventsAbi,
          functionName: "SETTLEMENT",
        });
      expect(await read(short)).toBe(600n);
      const def = createPublicClient({ transport: http(chain.rpcUrl) });
      expect(
        await def.readContract({
          address: chain.deployments.events,
          abi: catracaEventsAbi,
          functionName: "SETTLEMENT",
        }),
      ).toBe(86_400n);
    } finally {
      await short.stop();
    }
  }, 120_000);
});
