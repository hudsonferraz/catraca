import { rmSync } from "node:fs";
import { join } from "node:path";
import type { Hex } from "viem";
import { contractsDir, foundryBin } from "../../../../scripts/lib/foundry";
import { type Deployments, loadDeployments } from "../config";

/** Anvil's public dev keys (never real funds). #0 deploys, #1 submits bundles, #2 relays/keeps. */
export const ANVIL_KEYS = {
  deployer: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  bundler: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  relayer: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
} as const satisfies Record<string, Hex>;

export type Chain = {
  rpcUrl: string;
  port: number;
  deployments: Deployments;
  deploymentsPath: string;
  stop: () => Promise<void>;
};

async function waitForRpc(url: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await Bun.sleep(100);
  }
  throw new Error(`anvil did not start at ${url}`);
}

export async function deploy(rpcUrl: string, outPath: string): Promise<Deployments> {
  const r = Bun.spawnSync(
    [
      foundryBin("forge"),
      "script",
      "script/Deploy.s.sol",
      "--broadcast",
      "--rpc-url",
      rpcUrl,
      "--private-key",
      ANVIL_KEYS.deployer,
      "--slow",
    ],
    { cwd: contractsDir, env: { ...process.env, DEPLOYMENTS_OUT: outPath }, stdout: "pipe", stderr: "pipe" },
  );
  if (r.exitCode !== 0) throw new Error(`deploy failed:\n${r.stdout.toString()}\n${r.stderr.toString()}`);
  return loadDeployments(outPath);
}

/** Start an ephemeral anvil (osaka, random port), deploy the stack and return its addresses. */
export async function startChain(opts: { blockTime?: number } = {}): Promise<Chain> {
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const args = ["--hardfork", "osaka", "--port", String(port), "--silent", "--chain-id", "31337"];
  if (opts.blockTime) args.push("--block-time", String(opts.blockTime));
  const proc = Bun.spawn([foundryBin("anvil"), ...args], { stdout: "ignore", stderr: "ignore" });
  const rpcUrl = `http://127.0.0.1:${port}`;
  const deploymentsPath = join(contractsDir, "..", "deployments", `test-${port}.json`);
  try {
    await waitForRpc(rpcUrl);
    const deployments = await deploy(rpcUrl, deploymentsPath);
    return {
      rpcUrl,
      port,
      deployments,
      deploymentsPath,
      stop: async () => {
        proc.kill();
        await proc.exited;
        rmSync(deploymentsPath, { force: true });
      },
    };
  } catch (e) {
    proc.kill();
    throw e;
  }
}
