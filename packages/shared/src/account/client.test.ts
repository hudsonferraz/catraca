import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mockUsdAbi } from "@catraca/shared/abis";
import { type Chain, startChain } from "@catraca/shared/testing/chain";
import { SoftPasskey } from "@catraca/shared/testing/soft-passkey";
import { encodeFunctionData } from "viem";
import { createTestApp } from "../../../../services/api/src/testing";
import { CatracaActionError, createCatracaClient } from "./client";

describe("Catraca smart-account client", () => {
  let chain: Chain;
  let server: ReturnType<typeof Bun.serve>;
  let apiUrl: string;

  beforeAll(async () => {
    chain = await startChain();
    const t = await createTestApp(chain);
    server = Bun.serve({ port: 0, fetch: t.app.fetch });
    apiUrl = `http://127.0.0.1:${server.port}`;
  });
  afterAll(async () => {
    server?.stop(true);
    await chain?.stop();
  });

  const faucet = () => ({
    to: chain.deployments.usd,
    data: encodeFunctionData({ abi: mockUsdAbi, functionName: "faucet" }),
  });

  test("address is counterfactual and matches the deployed account", async () => {
    const key = new SoftPasskey(77n);
    const c = await createCatracaClient({
      rpcUrl: chain.rpcUrl,
      bundlerUrl: `${apiUrl}/rpc`,
      deployments: chain.deployments,
      signer: key,
    });
    const before = c.address;
    expect(await c.isDeployed()).toBe(false);
    await c.send([faucet()]);
    expect(await c.isDeployed()).toBe(true);
    expect(c.address).toBe(before);
  });

  test("sends a batched faucet call gaslessly", async () => {
    const key = new SoftPasskey(78n);
    const c = await createCatracaClient({
      rpcUrl: chain.rpcUrl,
      bundlerUrl: `${apiUrl}/rpc`,
      deployments: chain.deployments,
      signer: key,
    });
    const r = await c.send([faucet(), faucet()]);
    expect(r.success).toBe(true);
    const bal = await c.publicClient.readContract({
      address: chain.deployments.usd,
      abi: mockUsdAbi,
      functionName: "balanceOf",
      args: [c.address],
    });
    expect(bal).toBe(1_000_000_000n);
    expect(await c.publicClient.getBalance({ address: c.address })).toBe(0n);
  });

  test("contract refusals surface as named errors with a friendly message", async () => {
    const key = new SoftPasskey(79n);
    const c = await createCatracaClient({
      rpcUrl: chain.rpcUrl,
      bundlerUrl: `${apiUrl}/rpc`,
      deployments: chain.deployments,
      signer: key,
    });
    await c.send([faucet(), faucet()]);
    const err = await c.send([faucet()]).catch((e) => e);
    expect(err).toBeInstanceOf(CatracaActionError);
    expect(err.code).toBe("FaucetLimit");
    expect(err.message).toMatch(/demo money/i);
  });

  test("bundler unreachable gives a retryable error", async () => {
    const key = new SoftPasskey(80n);
    const c = await createCatracaClient({
      rpcUrl: chain.rpcUrl,
      bundlerUrl: "http://127.0.0.1:1/rpc",
      deployments: chain.deployments,
      signer: key,
    });
    const err = await c.send([faucet()]).catch((e) => e);
    expect(err).toBeInstanceOf(CatracaActionError);
    expect(err.code).toBe("Unavailable");
    expect(err.message).toMatch(/try again/i);
  });
});
