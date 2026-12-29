import type { Database } from "bun:sqlite";
import { catracaEventsAbi } from "@catraca/shared/abis";
import type { Deployments } from "@catraca/shared/config";
import type { Hex, PublicClient } from "viem";
import type { DemoSettings } from "./demo/settings";
import type { Activity } from "./demo/showcase";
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
  /** Key that submits bundles (anvil dev account #1 locally). */
  bundlerKey?: Hex;
  /** Public-demo settings; `null`/absent locally. */
  demo?: DemoSettings | null;
  /** Last visitor request; showcase events are only created while visitors are active (demo). */
  activity?: Activity;
  /** Only this browser origin may call the API; `null`/absent allows any. */
  corsOrigin?: string | null;
  /** `CatracaEvents.SETTLEMENT()` of this deployment, in seconds. */
  settlement: number;
  /** Override "now" for tests; defaults to latest block time. */
  now?: () => Promise<number>;
};

export async function chainNow(ctx: AppContext): Promise<number> {
  if (ctx.now) return ctx.now();
  return Number((await ctx.client.getBlock({ blockTag: "latest" })).timestamp);
}

/** Read the deployment's settlement period (1 day locally, minutes in the public demo). */
export async function readSettlement(client: PublicClient, d: Deployments): Promise<number> {
  return Number(
    await client.readContract({ address: d.events, abi: catracaEventsAbi, functionName: "SETTLEMENT" }),
  );
}
