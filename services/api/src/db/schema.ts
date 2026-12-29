import type { Database } from "bun:sqlite";

/**
 * Read model mirrored from chain logs (chain is canonical). Amounts are decimal strings in mUSD base units,
 * token ids are decimal strings, addresses are lowercase hex. Each entry runs once, tracked by PRAGMA user_version.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE blocks (number INTEGER PRIMARY KEY, time INTEGER NOT NULL);
  CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    organizer TEXT NOT NULL,
    name TEXT NOT NULL,
    venue TEXT NOT NULL,
    sale_start INTEGER NOT NULL,
    doors_open INTEGER NOT NULL,
    start INTEGER NOT NULL,
    end INTEGER NOT NULL,
    supply INTEGER NOT NULL,
    face TEXT NOT NULL,
    cap_bps INTEGER NOT NULL,
    fee_bps INTEGER NOT NULL,
    limit_per_account INTEGER NOT NULL,
    cancelled INTEGER NOT NULL DEFAULT 0,
    withdrawn INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE tickets (
    token_id TEXT PRIMARY KEY,
    event_id INTEGER NOT NULL,
    owner TEXT NOT NULL,
    holder TEXT NOT NULL,
    state TEXT NOT NULL,
    attended INTEGER NOT NULL DEFAULT 0,
    admitted_at INTEGER
  );
  CREATE INDEX tickets_holder ON tickets (holder);
  CREATE INDEX tickets_event ON tickets (event_id);
  CREATE TABLE sales (
    tx_hash TEXT NOT NULL,
    log_index INTEGER NOT NULL,
    kind TEXT NOT NULL,
    token_id TEXT NOT NULL,
    event_id INTEGER NOT NULL,
    buyer TEXT NOT NULL,
    seller TEXT,
    price TEXT NOT NULL,
    fee TEXT NOT NULL,
    time INTEGER NOT NULL,
    PRIMARY KEY (tx_hash, log_index)
  );
  CREATE INDEX sales_event ON sales (event_id, kind);
  CREATE TABLE listings (
    token_id TEXT PRIMARY KEY,
    event_id INTEGER NOT NULL,
    seller TEXT NOT NULL,
    price TEXT NOT NULL,
    listed_at INTEGER NOT NULL,
    status TEXT NOT NULL
  );
  CREATE INDEX listings_event ON listings (event_id, status);
  CREATE TABLE refunds (
    token_id TEXT PRIMARY KEY,
    event_id INTEGER NOT NULL,
    holder TEXT NOT NULL,
    amount TEXT NOT NULL,
    time INTEGER NOT NULL
  );
  CREATE TABLE scanners (
    event_id INTEGER NOT NULL,
    scanner TEXT NOT NULL,
    allowed INTEGER NOT NULL,
    PRIMARY KEY (event_id, scanner)
  );
  CREATE TABLE admissions (
    token_id TEXT PRIMARY KEY,
    event_id INTEGER NOT NULL,
    scanner TEXT NOT NULL,
    time INTEGER NOT NULL
  );
  CREATE TABLE duplicates (
    tx_hash TEXT NOT NULL,
    log_index INTEGER NOT NULL,
    token_id TEXT NOT NULL,
    event_id INTEGER NOT NULL,
    scanner TEXT NOT NULL,
    time INTEGER NOT NULL,
    kept_time INTEGER NOT NULL,
    PRIMARY KEY (tx_hash, log_index)
  );
  CREATE TABLE delegations (
    account TEXT NOT NULL,
    event_id INTEGER NOT NULL,
    device_x TEXT NOT NULL,
    device_y TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    webauthn TEXT NOT NULL,
    PRIMARY KEY (account, event_id, device_x, device_y)
  );
  `,
  // 2: operations our paymaster sponsored, for the demo's daily budget.
  `
  CREATE TABLE sponsored_ops (
    user_op_hash TEXT PRIMARY KEY,
    sender TEXT NOT NULL,
    paymaster TEXT NOT NULL,
    success INTEGER NOT NULL,
    actual_gas_cost TEXT NOT NULL,
    block_time INTEGER NOT NULL
  );
  CREATE INDEX sponsored_ops_time ON sponsored_ops (block_time);
  `,
];

export function migrate(db: Database): void {
  const { user_version } = db.query("PRAGMA user_version").get() as { user_version: number };
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v] as string);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    })();
  }
}
