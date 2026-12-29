import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, http, parseEther, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { catracaEventsAbi, entryPointAbi } from "../packages/shared/src/abis";
import { type Chain, startChain } from "../packages/shared/src/testing/chain";
import { demoDeploy } from "./demo-deploy";

describe("demo:deploy", () => {
  let chain: Chain;
  const client = () => createPublicClient({ transport: http(chain.rpcUrl) });

  beforeAll(async () => {
    chain = await startChain();
  }, 60_000);
  afterAll(async () => {
    await chain?.stop();
  });

  test("deploys with a 600 s settlement and a 0.01 ETH paymaster deposit, and writes the file", async () => {
    const key = generatePrivateKey();
    await client().request({
      method: "anvil_setBalance" as never,
      params: [privateKeyToAccount(key).address, toHex(parseEther("1"))] as never,
    });
    // Foundry may only write into deployments/ (fs_permissions); the test-* files there are gitignored.
    const out = join(import.meta.dir, "..", "deployments", `test-demo-${chain.port}.json`);
    const d = await demoDeploy({ rpcUrl: chain.rpcUrl, operatorKey: key, outPath: out });
    const file = JSON.parse(readFileSync(out, "utf8"));
    expect(file.chainId).toBe(31337);
    expect(file.startBlock).toBeGreaterThan(0);
    expect(file.events.toLowerCase()).toBe(d.events.toLowerCase());
    const c = client();
    expect(
      await c.readContract({ address: d.events, abi: catracaEventsAbi, functionName: "SETTLEMENT" }),
    ).toBe(600n);
    expect(
      await c.readContract({
        address: d.entryPoint,
        abi: entryPointAbi,
        functionName: "balanceOf",
        args: [d.paymaster],
      }),
    ).toBe(parseEther("0.01"));
    rmSync(out, { force: true });
  }, 120_000);

  test("refuses when the operator can't cover the deposit and gas, and says how to get test ETH", async () => {
    const key = generatePrivateKey();
    // Just under the 0.012 ETH needed (0.01 deposit + 0.002 gas reserve).
    await client().request({
      method: "anvil_setBalance" as never,
      params: [privateKeyToAccount(key).address, toHex(parseEther("0.0119"))] as never,
    });
    const out = join(import.meta.dir, "..", "deployments", "test-demo-refused.json");
    await expect(demoDeploy({ rpcUrl: chain.rpcUrl, operatorKey: key, outPath: out })).rejects.toThrow(
      /faucet/i,
    );
  });
});
