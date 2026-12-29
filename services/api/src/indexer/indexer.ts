import type { Database } from "bun:sqlite";
import {
  type Abi,
  type Address,
  decodeEventLog,
  type Hex,
  hexToBigInt,
  type Log,
  type PublicClient,
  toHex,
} from "viem";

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
  /** Topic filter for a contract shared with others (the EntryPoint); queried on its own. */
  topics?: (Hex | null)[];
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
  /** Blocks to stay behind the head, so short reorgs never reach the read model (public networks). */
  confirmations?: number;
  /** How many block timestamps to fetch at once. */
  concurrency?: number;
};

const CURSOR = "indexer.cursor";

/**
 * Polls `eth_getLogs` from the stored cursor into SQLite, `confirmations` blocks behind the head (0 locally,
 * where anvil has no reorgs). Each range commits atomically.
 */
export function createIndexer(opts: IndexerOptions) {
  const { db, client } = opts;
  const chunk = opts.chunkSize ?? 2_000n;
  const confirmations = BigInt(opts.confirmations ?? 0);
  const concurrency = opts.concurrency ?? 8;
  const byAddress = new Map(opts.handlers.map((h) => [h.address.toLowerCase(), h]));
  const plain = opts.handlers.filter((h) => !h.topics);
  const filtered = opts.handlers.filter((h) => h.topics);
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

  /** Timestamps for these blocks: stored ones from the DB, the rest fetched `concurrency` at a time. */
  async function blockTimes(numbers: bigint[]): Promise<Map<bigint, number>> {
    const times = new Map<bigint, number>();
    const missing: bigint[] = [];
    for (const n of new Set(numbers)) {
      const row = db.query("SELECT time FROM blocks WHERE number = ?").get(Number(n)) as {
        time: number;
      } | null;
      if (row) times.set(n, row.time);
      else missing.push(n);
    }
    for (let i = 0; i < missing.length; i += concurrency) {
      const batch = missing.slice(i, i + concurrency);
      const blocks = await Promise.all(batch.map((n) => client.getBlock({ blockNumber: n })));
      for (const b of blocks) times.set(b.number as bigint, Number(b.timestamp));
    }
    return times;
  }

  async function logs(from: bigint, to: bigint): Promise<Log[]> {
    const calls: Promise<Log[]>[] = [];
    if (plain.length)
      calls.push(client.getLogs({ address: plain.map((h) => h.address), fromBlock: from, toBlock: to }));
    for (const h of filtered) {
      calls.push(
        client
          .request({
            method: "eth_getLogs",
            params: [
              { address: h.address, topics: h.topics as Hex[], fromBlock: toHex(from), toBlock: toHex(to) },
            ],
          })
          .then((raw) =>
            (raw as (Omit<Log, "blockNumber" | "logIndex"> & { blockNumber: Hex; logIndex: Hex })[]).map(
              (l) => ({ ...l, blockNumber: hexToBigInt(l.blockNumber), logIndex: Number(l.logIndex) }) as Log,
            ),
          ),
      );
    }
    const all = (await Promise.all(calls)).flat();
    return all.sort((a, b) =>
      a.blockNumber === b.blockNumber
        ? (a.logIndex ?? 0) - (b.logIndex ?? 0)
        : (a.blockNumber ?? 0n) < (b.blockNumber ?? 0n)
          ? -1
          : 1,
    );
  }

  async function refreshHead() {
    head = await client.getBlockNumber({ cacheTime: 0 });
    return head;
  }

  /** Index everything up to `confirmations` blocks behind the head. Returns the number of logs handled. */
  async function tick(): Promise<number> {
    await refreshHead();
    const target = head - confirmations;
    let handled = 0;
    let from = readCursor() + 1n;
    while (from <= target) {
      const to = from + chunk - 1n < target ? from + chunk - 1n : target;
      const raw = await logs(from, to);
      const decoded: { log: IndexedLog; prepared?: unknown }[] = [];
      const parsed: { log: Log; h: LogHandler; ev: { eventName: string; args: unknown } }[] = [];
      for (const log of raw) {
        const h = byAddress.get(log.address.toLowerCase());
        if (!h || log.blockNumber === null) continue;
        try {
          const ev = decodeEventLog({ abi: h.abi as Abi, data: log.data, topics: log.topics });
          parsed.push({ log, h, ev: ev as unknown as { eventName: string; args: unknown } });
        } catch {
          // an event this handler doesn't know
        }
      }
      const times = await blockTimes(parsed.map((p) => p.log.blockNumber as bigint));
      for (const { log, h, ev } of parsed) {
        const indexed: IndexedLog = {
          eventName: ev.eventName,
          args: (ev.args ?? {}) as Record<string, unknown>,
          address: log.address,
          blockNumber: log.blockNumber as bigint,
          transactionHash: log.transactionHash as Hex,
          logIndex: log.logIndex as number,
          timestamp: times.get(log.blockNumber as bigint) as number,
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
    return { indexedBlock, headBlock, lag: headBlock - indexedBlock, confirmations };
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
