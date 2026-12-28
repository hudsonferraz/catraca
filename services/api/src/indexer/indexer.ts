import type { Database } from "bun:sqlite";
import { type Abi, type Address, decodeEventLog, type Hex, type Log, type PublicClient } from "viem";

export type IndexedLog = {
  eventName: string;
  args: Record<string, unknown>;
  address: Address;
  blockNumber: bigint;
  transactionHash: Hex;
  logIndex: number;
  timestamp: number;
};

/** One contract's log handler. Handlers must write with idempotent upserts keyed by natural ids. */
export type LogHandler = {
  address: Address;
  abi: Abi | readonly unknown[];
  setup?: (db: Database) => void;
  /** Optional async chain reads (outside the write transaction); the result is passed to onLog. */
  prepare?: (log: IndexedLog, client: PublicClient) => Promise<unknown>;
  onLog: (db: Database, log: IndexedLog, prepared?: unknown) => void;
};

export type IndexerOptions = {
  db: Database;
  client: PublicClient;
  fromBlock: bigint;
  handlers: LogHandler[];
  chunkSize?: bigint;
};

const CURSOR = "indexer.cursor";

/** Polls `eth_getLogs` from the stored cursor into SQLite. Local anvil has no reorgs; each range commits atomically. */
export function createIndexer(opts: IndexerOptions) {
  const { db, client } = opts;
  const chunk = opts.chunkSize ?? 2_000n;
  const byAddress = new Map(opts.handlers.map((h) => [h.address.toLowerCase(), h]));
  for (const h of opts.handlers) h.setup?.(db);
  let head = 0n;

  const readCursor = (): bigint => {
    const row = db.query("SELECT value FROM meta WHERE key = ?").get(CURSOR) as { value: string } | null;
    return row ? BigInt(row.value) : opts.fromBlock - 1n;
  };
  const writeCursor = (b: bigint) =>
    db.run(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [CURSOR, b.toString()],
    );

  async function blockTime(n: bigint, cache: Map<bigint, number>): Promise<number> {
    const hit = cache.get(n);
    if (hit !== undefined) return hit;
    const row = db.query("SELECT time FROM blocks WHERE number = ?").get(Number(n)) as {
      time: number;
    } | null;
    if (row) return row.time;
    const t = Number((await client.getBlock({ blockNumber: n })).timestamp);
    cache.set(n, t);
    return t;
  }

  async function refreshHead() {
    head = await client.getBlockNumber({ cacheTime: 0 });
    return head;
  }

  /** Index everything up to the current head. Returns the number of logs handled. */
  async function tick(): Promise<number> {
    await refreshHead();
    let handled = 0;
    let from = readCursor() + 1n;
    while (from <= head) {
      const to = from + chunk - 1n < head ? from + chunk - 1n : head;
      const raw: Log[] = byAddress.size
        ? await client.getLogs({
            address: [...byAddress.values()].map((h) => h.address),
            fromBlock: from,
            toBlock: to,
          })
        : [];
      const times = new Map<bigint, number>();
      const decoded: { log: IndexedLog; prepared?: unknown }[] = [];
      for (const log of raw) {
        const h = byAddress.get(log.address.toLowerCase());
        if (!h || log.blockNumber === null) continue;
        let ev: { eventName: string; args: unknown };
        try {
          ev = decodeEventLog({ abi: h.abi as Abi, data: log.data, topics: log.topics }) as typeof ev;
        } catch {
          continue;
        }
        const indexed: IndexedLog = {
          eventName: ev.eventName,
          args: (ev.args ?? {}) as Record<string, unknown>,
          address: log.address,
          blockNumber: log.blockNumber,
          transactionHash: log.transactionHash as Hex,
          logIndex: log.logIndex as number,
          timestamp: await blockTime(log.blockNumber, times),
        };
        decoded.push({ log: indexed, prepared: await h.prepare?.(indexed, client) });
      }
      db.transaction(() => {
        for (const [n, t] of times)
          db.run("INSERT OR IGNORE INTO blocks (number, time) VALUES (?, ?)", [Number(n), t]);
        for (const { log, prepared } of decoded)
          byAddress.get(log.address.toLowerCase())?.onLog(db, log, prepared);
        writeCursor(to);
      })();
      handled += decoded.length;
      from = to + 1n;
    }
    return handled;
  }

  function status() {
    const indexedBlock = readCursor() < 0n ? 0n : readCursor();
    const headBlock = head > indexedBlock ? head : indexedBlock;
    return { indexedBlock, headBlock, lag: headBlock - indexedBlock };
  }

  /** Poll forever every `intervalMs`; returns a stop function. Errors are logged and retried. */
  function start(intervalMs = 1_000, onTick?: (n: number) => void | Promise<void>) {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      try {
        const n = await tick();
        await onTick?.(n);
      } catch (e) {
        console.error("indexer tick failed:", (e as Error).message);
      }
      if (!stopped) timer = setTimeout(loop, intervalMs);
    };
    void loop();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }

  return { tick, status, start, refreshHead, resetCursor: (b: bigint) => writeCursor(b - 1n) };
}

export type Indexer = ReturnType<typeof createIndexer>;
