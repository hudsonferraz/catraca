import { Database } from "bun:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadDeployments } from "@catraca/shared/config";
import { createPublicClient, type PublicClient } from "viem";
import { createApp } from "./app";
import { type AppContext, readSettlement } from "./context";
import { migrate } from "./db/schema";
import { assertKeysFor, runtimeSettings } from "./demo/settings";
import { createActivity } from "./demo/showcase";
import { buildHandlers } from "./indexer/handlers";
import { createIndexer } from "./indexer/indexer";
import { startKeeper } from "./keeper/keeper";
import { publicRpcUrl, rpcTransport } from "./rpc";

const root = join(import.meta.dir, "..", "..", "..");
const port = Number(process.env.PORT ?? 8787);
const settings = runtimeSettings(process.env);
const rpcUrl = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const deploymentsPath = process.env.DEPLOYMENTS ?? join(root, "deployments", "local.json");
const dbPath = process.env.DB_PATH ?? join(root, "data", "catraca.sqlite");

const deployments = await loadDeployments(deploymentsPath);
assertKeysFor(settings, deployments.chainId);
mkdirSync(dirname(dbPath), { recursive: true });
const client = createPublicClient({ transport: rpcTransport(rpcUrl) }) as PublicClient;
// Anvil redeploys to the same addresses, so identify the chain by its first block hash instead.
const chainKey = (await client.getBlock({ blockNumber: 1n }).catch(() => null))?.hash ?? deployments.factory;

/** Open the read model; a different chain means the old read model is discarded. */
function openDb(): Database {
  const db = new Database(dbPath);
  db.exec("PRAGMA journal_mode = WAL");
  migrate(db);
  const stored = db.query("SELECT value FROM meta WHERE key = 'chain.key'").get() as { value: string } | null;
  if (!stored || stored.value === chainKey) return db;
  db.close();
  for (const suffix of ["", "-wal", "-shm"]) rmSync(dbPath + suffix, { force: true });
  return openDb();
}
const db = openDb();
db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('chain.key', ?)", [chainKey]);

const indexer = createIndexer({
  db,
  client,
  fromBlock: BigInt(deployments.startBlock),
  handlers: buildHandlers(deployments),
  confirmations: settings.confirmations,
  chunkSize: BigInt(settings.logChunk),
});

const ctx: AppContext = {
  db,
  deployments,
  client,
  indexer,
  rpcUrl,
  publicRpcUrl: publicRpcUrl(rpcUrl, process.env.PUBLIC_RPC_URL),
  publicApiUrl: process.env.PUBLIC_API_URL ?? `http://127.0.0.1:${port}`,
  relayerKey: settings.relayerKey,
  bundlerKey: settings.bundlerKey,
  demo: settings.demo,
  activity: settings.demo ? createActivity() : undefined,
  corsOrigin: settings.corsOrigin,
  settlement: await readSettlement(client, deployments),
};

const app = createApp(ctx);
const keeper = startKeeper(ctx);
indexer.start(settings.pollMs, () => keeper.tick());

Bun.serve({ port, hostname: settings.host, fetch: app.fetch });
console.log(`catraca api on http://${settings.host}:${port} (rpc ${rpcUrl})`);
