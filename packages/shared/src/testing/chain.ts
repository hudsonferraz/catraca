import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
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

/** Resolves true once the RPC answers, false if the process exits first or the timeout passes. */
async function waitForRpc(
  url: string,
  proc: { exitCode: number | null },
  timeoutMs = 15_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && proc.exitCode === null) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await Bun.sleep(100);
  }
  return false;
}

/** Random port below the OS ephemeral ranges (Linux 32768+, Windows 49152+), so it rarely collides. */
const randomPort = () => 10_000 + Math.floor(Math.random() * 20_000);
const ATTEMPTS = 5;

/** Deploy-time settings (see contracts/script/Deploy.s.sol); omitted ones keep the local defaults. */
export type DeploySettings = { settlementSeconds?: number; paymasterDeposit?: bigint; privateKey?: Hex };

export async function deploy(
  rpcUrl: string,
  outPath: string,
  settings: DeploySettings = {},
): Promise<Deployments> {
  // Foundry only writes into folders that exist; `deployments/` is not in a fresh checkout.
  mkdirSync(dirname(outPath), { recursive: true });
  const r = Bun.spawnSync(
    [
      foundryBin("forge"),
      "script",
      "script/Deploy.s.sol",
      "--broadcast",
      "--rpc-url",
      rpcUrl,
      "--private-key",
      settings.privateKey ?? ANVIL_KEYS.deployer,
      "--slow",
    ],
    {
      cwd: contractsDir,
      env: { ...process.env, DEPLOYMENTS_OUT: outPath, ...deployEnv(settings) },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  if (r.exitCode !== 0) throw new Error(`deploy failed:\n${r.stdout.toString()}\n${r.stderr.toString()}`);
  return loadDeployments(outPath);
}

/** Start an ephemeral anvil (osaka, random port), deploy the stack and return its addresses. */
function deployEnv(s: DeploySettings): Record<string, string> {
  const env: Record<string, string> = {};
  if (s.settlementSeconds !== undefined) env.SETTLEMENT_SECONDS = String(s.settlementSeconds);
  if (s.paymasterDeposit !== undefined) env.PAYMASTER_DEPOSIT = s.paymasterDeposit.toString();
  return env;
}

export async function startChain(
  opts: { blockTime?: number; port?: number } & Omit<DeploySettings, "privateKey"> = {},
): Promise<Chain> {
  let lastError = "";
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const port = attempt === 0 && opts.port ? opts.port : randomPort();
    const args = ["--hardfork", "osaka", "--port", String(port), "--silent", "--chain-id", "31337"];
    if (opts.blockTime) args.push("--block-time", String(opts.blockTime));
    const proc = Bun.spawn([foundryBin("anvil"), ...args], { stdout: "ignore", stderr: "pipe" });
    const rpcUrl = `http://127.0.0.1:${port}`;
    if (!(await waitForRpc(rpcUrl, proc))) {
      // Port taken or anvil crashed: keep its reason and try another port.
      proc.kill();
      await proc.exited;
      lastError = `port ${port}: ${(await new Response(proc.stderr).text()).trim() || "no response"}`;
      continue;
    }
    const deploymentsPath = join(contractsDir, "..", "deployments", `test-${port}.json`);
    try {
      const deployments = await deploy(rpcUrl, deploymentsPath, opts);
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
  throw new Error(`anvil did not start after ${ATTEMPTS} attempts (last: ${lastError})`);
}
