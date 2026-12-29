/**
 * `bun run demo:deploy`: deploy the contracts to Base Sepolia from the operator key in `.env.demo`, with the
 * demo's settings (10-minute settlement, 0.01 ETH paymaster deposit: at Base Sepolia gas prices that
 * sponsors thousands of operations, and anyone can top it up), and write
 * deployments/base-sepolia.json (committed, read by the API). Funds nothing else.
 */
import { join } from "node:path";
import { createPublicClient, formatEther, type Hex, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { Deployments } from "../packages/shared/src/config";
import { deploy } from "../packages/shared/src/testing/chain";
import { DEMO_ENV_PATH, demoKeys } from "./demo-keys";

export const DEMO_RPC_URL = "https://base-sepolia-rpc.publicnode.com";
export const DEMO_CHAIN_ID = 84532;
export const DEMO_DEPLOYMENTS = join(import.meta.dir, "..", "deployments", "base-sepolia.json");

export type DemoDeployOptions = {
  rpcUrl: string;
  operatorKey: Hex;
  outPath: string;
  settlementSeconds?: number;
  paymasterDeposit?: bigint;
  /** Kept on top of the deposit for deployment gas. */
  gasReserve?: bigint;
};

export async function demoDeploy(o: DemoDeployOptions): Promise<Deployments> {
  const deposit = o.paymasterDeposit ?? parseEther("0.01");
  const min = deposit + (o.gasReserve ?? parseEther("0.002"));
  const operator = privateKeyToAccount(o.operatorKey).address;
  const balance = await createPublicClient({ transport: http(o.rpcUrl) }).getBalance({ address: operator });
  if (balance < min) {
    throw new Error(
      `The operator ${operator} has ${formatEther(balance)} ETH and needs at least ${formatEther(min)} ` +
        `(${formatEther(deposit)} paymaster deposit + gas). Get Base Sepolia test ETH from a faucet ` +
        "(see docs/deploy-demo.md) and run this again.",
    );
  }
  return deploy(o.rpcUrl, o.outPath, {
    settlementSeconds: o.settlementSeconds ?? 600,
    paymasterDeposit: deposit,
    privateKey: o.operatorKey,
  });
}

if (import.meta.main) {
  const rpcUrl = process.env.DEMO_RPC_URL ?? DEMO_RPC_URL;
  const chainId = await createPublicClient({ transport: http(rpcUrl) }).getChainId();
  if (chainId !== DEMO_CHAIN_ID && process.env.DEMO_ANY_CHAIN !== "1") {
    console.error(`${rpcUrl} is chain ${chainId}, not Base Sepolia (${DEMO_CHAIN_ID}).`);
    process.exit(1);
  }
  const { operatorKey } = demoKeys(DEMO_ENV_PATH);
  try {
    const d = await demoDeploy({ rpcUrl, operatorKey, outPath: DEMO_DEPLOYMENTS });
    console.log(`Deployed to chain ${d.chainId} from block ${d.startBlock}; wrote ${DEMO_DEPLOYMENTS}`);
    console.log(`events ${d.events} · paymaster ${d.paymaster} · entry point ${d.entryPoint}`);
    console.log("Next: commit the deployments file, then set up the API host (docs/deploy-demo.md).");
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
