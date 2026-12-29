import type { Database } from "bun:sqlite";
import { entryPointAbi } from "@catraca/shared/abis";
import { ANVIL_KEYS } from "@catraca/shared/testing/chain";
import { privateKeyToAccount } from "viem/accounts";
import type { AppContext } from "../context";

const DAY_S = 86_400;

/** Operations our paymaster sponsored since the start of the current UTC day (indexed rows). */
export function opsToday(db: Database, nowMs: number = Date.now()): number {
  const dayStart = Math.floor(nowMs / 1000 / DAY_S) * DAY_S;
  return (
    db.query("SELECT COUNT(*) AS n FROM sponsored_ops WHERE block_time >= ?").get(dayStart) as { n: number }
  ).n;
}

/** Funds and budget for `/health` on the public demo (data-model.md, "Demo status"). */
export async function demoStatus(ctx: AppContext) {
  const demo = ctx.demo;
  if (!demo) return null;
  const d = ctx.deployments;
  const bundler = privateKeyToAccount(ctx.bundlerKey ?? ANVIL_KEYS.bundler).address;
  const operator = privateKeyToAccount(ctx.relayerKey).address;
  const [paymasterDeposit, bundlerBalance, operatorBalance] = await Promise.all([
    ctx.client.readContract({
      address: d.entryPoint,
      abi: entryPointAbi,
      functionName: "balanceOf",
      args: [d.paymaster],
    }),
    ctx.client.getBalance({ address: bundler }),
    ctx.client.getBalance({ address: operator }),
  ]);
  const low = demo.lowFunds;
  return {
    opsToday: opsToday(ctx.db),
    opsCap: demo.limits.opsPerDay,
    paymasterDeposit,
    bundlerBalance,
    operatorBalance,
    fundsLow:
      paymasterDeposit < low.paymaster || bundlerBalance < low.bundler || operatorBalance < low.operator,
  };
}
