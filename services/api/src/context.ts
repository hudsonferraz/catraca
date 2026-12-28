import type { Database } from "bun:sqlite";
import type { Deployments } from "@catraca/shared/config";
import type { Hex, PublicClient } from "viem";
import type { Indexer } from "./indexer/indexer";

/** Everything a route needs. Built once in main.ts (or a test) and passed to createApp. */
export type AppContext = {
  db: Database;
  deployments: Deployments;
  client: PublicClient;
  indexer: Indexer;
  /** RPC URL the server uses. */
  rpcUrl: string;
  /** RPC URL the browser should use (may differ from the server's). */
  publicRpcUrl: string;
  publicApiUrl: string;
  /** Key that relays admissions and runs the keeper (anvil dev account #2). */
  relayerKey: Hex;
  /** Override "now" for tests; defaults to latest block time. */
  now?: () => Promise<number>;
};

export async function chainNow(ctx: AppContext): Promise<number> {
  if (ctx.now) return ctx.now();
  return Number((await ctx.client.getBlock({ blockTag: "latest" })).timestamp);
}
