import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mockUsdAbi } from "@catraca/shared/abis";
import { ANVIL_KEYS, type Chain, startChain } from "@catraca/shared/testing/chain";
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { migrate } from "../db/schema";
import { createIndexer, type LogHandler } from "./indexer";

/** Test-only handler: mirrors MockUSD Transfer logs into a scratch table with an idempotent upsert. */
function transferHandler(address: `0x${string}`): LogHandler {
  return {
    address,
    abi: mockUsdAbi,
    setup: (db) => {
      db.run(
        "CREATE TABLE IF NOT EXISTS t_transfers (tx TEXT, idx INTEGER, to_addr TEXT, value TEXT, time INTEGER, PRIMARY KEY (tx, idx))",
      );
    },
    onLog: (db, log) => {
      if (log.eventName !== "Transfer") return;
      const args = log.args as { to: string; value: bigint };
      db.run("INSERT OR REPLACE INTO t_transfers VALUES (?, ?, ?, ?, ?)", [
        log.transactionHash,
        log.logIndex,
        args.to,
        args.value.toString(),
        log.timestamp,
      ]);
    },
  };
}

describe("indexer", () => {
  let chain: Chain;
  const wallet = (key: `0x${string}` = ANVIL_KEYS.relayer) =>
    createWalletClient({ account: privateKeyToAccount(key), transport: http(chain.rpcUrl) });
  const client = () => createPublicClient({ transport: http(chain.rpcUrl) });

  async function faucet(key?: `0x${string}`) {
    const hash = await wallet(key).writeContract({
      chain: null,
      address: chain.deployments.usd,
      abi: mockUsdAbi,
      functionName: "faucet",
    });
    await client().waitForTransactionReceipt({ hash });
  }

  beforeAll(async () => {
    chain = await startChain();
  });
  afterAll(async () => {
    await chain?.stop();
  });

  test("indexes logs, then resumes from the stored cursor after restart", async () => {
    const db = new Database(":memory:");
    migrate(db);
    const make = () =>
      createIndexer({
        db,
        client: client(),
        fromBlock: BigInt(chain.deployments.startBlock),
        handlers: [transferHandler(chain.deployments.usd)],
      });
    await faucet();
    const first = make();
    await first.tick();
    expect(db.query("SELECT COUNT(*) AS n FROM t_transfers").get()).toEqual({ n: 1 });
    const cursor = first.status().indexedBlock;
    expect(cursor).toBe(await client().getBlockNumber());

    await faucet();
    const second = make(); // fresh instance, same DB
    expect(second.status().indexedBlock).toBe(cursor);
    await second.tick();
    expect(db.query("SELECT COUNT(*) AS n FROM t_transfers").get()).toEqual({ n: 2 });
    const row = db.query("SELECT time FROM t_transfers LIMIT 1").get() as { time: number };
    expect(row.time).toBeGreaterThan(0);
  });

  test("re-processing the same range is idempotent", async () => {
    const db = new Database(":memory:");
    migrate(db);
    const idx = createIndexer({
      db,
      client: client(),
      fromBlock: BigInt(chain.deployments.startBlock),
      handlers: [transferHandler(chain.deployments.usd)],
    });
    await idx.tick();
    const n1 = db.query("SELECT COUNT(*) AS n FROM t_transfers").get();
    idx.resetCursor(BigInt(chain.deployments.startBlock));
    await idx.tick();
    expect(db.query("SELECT COUNT(*) AS n FROM t_transfers").get()).toEqual(n1);
  });

  test("status reports lag between indexed and head block", async () => {
    const db = new Database(":memory:");
    migrate(db);
    const idx = createIndexer({ db, client: client(), fromBlock: 0n, handlers: [] });
    await idx.refreshHead();
    const before = idx.status();
    expect(before.headBlock).toBeGreaterThan(0n);
    expect(before.lag).toBe(before.headBlock - before.indexedBlock);
    await idx.tick();
    expect(idx.status().lag).toBe(0n);
  });

  test("sees a new block on the very next tick (no cached head)", async () => {
    const db = new Database(":memory:");
    migrate(db);
    const c = client();
    const idx = createIndexer({
      db,
      client: c,
      fromBlock: 0n,
      handlers: [transferHandler(chain.deployments.usd)],
    });
    await idx.tick();
    const before = db.query("SELECT COUNT(*) AS n FROM t_transfers").get() as { n: number };
    await faucet(ANVIL_KEYS.deployer);
    await idx.tick();
    expect(db.query("SELECT COUNT(*) AS n FROM t_transfers").get()).toEqual({ n: before.n + 1 });
  });

  test("with confirmations: 3, the newest 3 blocks wait until 3 more blocks are mined", async () => {
    const db = new Database(":memory:");
    migrate(db);
    const c = client();
    const idx = createIndexer({
      db,
      client: c,
      fromBlock: BigInt(chain.deployments.startBlock),
      handlers: [transferHandler(chain.deployments.usd)],
      confirmations: 3,
    });
    const mine = (n: number) =>
      c.request({ method: "anvil_mine" as never, params: [`0x${n.toString(16)}`] as never });
    // Earlier tests' blocks are confirmed first, so only the new transfer is pending below.
    await mine(3);
    await idx.tick();
    const count = () => (db.query("SELECT COUNT(*) AS n FROM t_transfers").get() as { n: number }).n;
    const before = count();
    await faucet(ANVIL_KEYS.bundler);
    const mined = await c.getBlockNumber({ cacheTime: 0 });
    await idx.tick();
    expect(count()).toBe(before);
    expect(idx.status().indexedBlock).toBe(mined - 3n);
    await mine(2);
    await idx.tick();
    expect(count()).toBe(before);
    await mine(1);
    await idx.tick();
    expect(count()).toBe(before + 1);
    expect(idx.status().indexedBlock).toBe(mined);
  });

  test("migrations are idempotent and versioned", () => {
    const db = new Database(":memory:");
    migrate(db);
    migrate(db);
    const v = db.query("PRAGMA user_version").get() as { user_version: number };
    expect(v.user_version).toBeGreaterThan(0);
    for (const t of [
      "events",
      "tickets",
      "sales",
      "listings",
      "scanners",
      "admissions",
      "duplicates",
      "delegations",
      "sponsored_ops",
    ]) {
      expect(db.query("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t)).toBeTruthy();
    }
  });
});
