import { catracaEventsAbi, catracaMarketplaceAbi } from "@catraca/shared/abis";
import { createWalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { type AppContext, chainNow } from "../context";
import { type EventRow, phaseAt } from "../db/queries";
import { createShowcaser } from "../demo/showcase";
import { rpcTransport } from "../rpc";

const BATCH = 50;

/**
 * Background jobs run after each indexer tick, from the platform relayer account (anvil dev #2):
 * - cancelled events: `processRefunds` until every holder is refunded (FR-020);
 * - events past doors-open: `returnListings` until no listing is open (FR-017).
 * - demo only, while visitors are active: keep a showcase event on sale or announced (FR-005).
 * Refunds and listing returns are permissionless on-chain; the keeper only makes them automatic.
 */
export function startKeeper(ctx: AppContext) {
  const wallet = createWalletClient({
    account: privateKeyToAccount(ctx.relayerKey),
    transport: rpcTransport(ctx.rpcUrl),
  });
  const d = ctx.deployments;
  const showcaser = ctx.demo ? createShowcaser(ctx, wallet) : null;
  let running = false;

  async function send(
    address: `0x${string}`,
    abi: typeof catracaEventsAbi | typeof catracaMarketplaceAbi,
    functionName: string,
    id: number,
  ) {
    const hash = await wallet.writeContract({
      chain: null,
      address,
      abi: abi as typeof catracaEventsAbi,
      functionName: functionName as "processRefunds",
      args: [BigInt(id), BATCH],
    });
    await ctx.client.waitForTransactionReceipt({ hash, pollingInterval: 100 });
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      const now = await chainNow(ctx);
      const rows = ctx.db.query("SELECT * FROM events").all() as EventRow[];
      for (const e of rows) {
        const phase = phaseAt(e, now, ctx.settlement);
        if (phase === "Cancelled") {
          const pending = await ctx.client.readContract({
            address: d.events,
            abi: catracaEventsAbi,
            functionName: "refundsPending",
            args: [BigInt(e.id)],
          });
          if (pending) await send(d.events, catracaEventsAbi, "processRefunds", e.id);
        } else if (phase !== "Draft" && phase !== "OnSale") {
          const open = await ctx.client.readContract({
            address: d.marketplace,
            abi: catracaMarketplaceAbi,
            functionName: "openListings",
            args: [BigInt(e.id)],
          });
          if (open > 0) await send(d.marketplace, catracaMarketplaceAbi, "returnListings", e.id);
        }
      }
    } catch (err) {
      console.error("keeper tick failed:", (err as Error).message);
    }
    try {
      if (showcaser && ctx.activity?.active()) await showcaser.ensure(await chainNow(ctx));
    } catch (err) {
      console.error("showcase failed:", (err as Error).message);
    } finally {
      running = false;
    }
  }

  return { tick };
}
