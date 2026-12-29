import { Database } from "bun:sqlite";
import { ANVIL_KEYS, type Chain } from "@catraca/shared/testing/chain";
import { createPublicClient, http, type PublicClient } from "viem";
import { createApp } from "./app";
import { type AppContext, readSettlement } from "./context";
import { migrate } from "./db/schema";
import { buildHandlers } from "./indexer/handlers";
import { createIndexer } from "./indexer/indexer";

export type TestApp = AppContext & {
  app: ReturnType<typeof createApp>;
  /** Serve the app on a free port (bundler at `${url}/rpc`). */
  serve: () => { url: string; stop: () => void };
  /** Index everything up to the current head. */
  sync: () => Promise<void>;
  get: <T = any>(path: string) => Promise<{ status: number; body: T }>;
};

/** API wired to an ephemeral chain with an in-memory read model. Tests drive `indexer.tick()` themselves. */
export async function createTestApp(chain: Chain, overrides: Partial<AppContext> = {}): Promise<TestApp> {
  const db = new Database(":memory:");
  migrate(db);
  const client = createPublicClient({ transport: http(chain.rpcUrl) }) as PublicClient;
  const indexer = createIndexer({
    db,
    client,
    fromBlock: BigInt(chain.deployments.startBlock),
    handlers: buildHandlers(chain.deployments),
  });
  const ctx: AppContext = {
    db,
    deployments: chain.deployments,
    client,
    indexer,
    rpcUrl: chain.rpcUrl,
    publicRpcUrl: chain.rpcUrl,
    publicApiUrl: "http://127.0.0.1:8787",
    relayerKey: ANVIL_KEYS.relayer,
    settlement: await readSettlement(client, chain.deployments),
    ...overrides,
  };
  const app = createApp(ctx);
  return {
    ...ctx,
    app,
    serve: () => {
      const server = Bun.serve({ port: 0, fetch: app.fetch });
      return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
    },
    sync: async () => {
      await indexer.tick();
    },
    get: async (path) => {
      const res = await app.request(path);
      return { status: res.status, body: await res.json() };
    },
  };
}
