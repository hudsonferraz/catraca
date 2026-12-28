import type { Database } from "bun:sqlite";
import { catracaEventsAbi } from "@catraca/shared/abis";
import type { Address, PublicClient } from "viem";
import type { IndexedLog, LogHandler } from "../indexer";

type EventView = {
  organizer: Address;
  name: string;
  venue: string;
  saleStart: bigint;
  doorsOpen: bigint;
  start: bigint;
  end: bigint;
  supply: number;
  faceValue: bigint;
  markupCapBps: number;
  resaleFeeBps: number;
  limitPerAccount: number;
};

const lc = (a: unknown) => String(a).toLowerCase();

/** CatracaEvents: event rules, primary sales, cancellation, refunds, withdrawals. */
export function eventsHandler(address: Address): LogHandler {
  return {
    address,
    abi: catracaEventsAbi,
    prepare: async (log: IndexedLog, client: PublicClient) => {
      if (log.eventName !== "EventCreated" && log.eventName !== "EventUpdated") return undefined;
      return client.readContract({
        address,
        abi: catracaEventsAbi,
        functionName: "getEvent",
        args: [log.args.eventId as bigint],
        blockNumber: log.blockNumber,
      });
    },
    onLog: (db: Database, log: IndexedLog, prepared?: unknown) => {
      const a = log.args;
      switch (log.eventName) {
        case "EventCreated":
        case "EventUpdated": {
          const e = prepared as EventView;
          db.run(
            `INSERT INTO events (id, organizer, name, venue, sale_start, doors_open, start, end, supply, face, cap_bps, fee_bps, limit_per_account, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, venue = excluded.venue, sale_start = excluded.sale_start,
               doors_open = excluded.doors_open, start = excluded.start, end = excluded.end, supply = excluded.supply,
               face = excluded.face, cap_bps = excluded.cap_bps, fee_bps = excluded.fee_bps,
               limit_per_account = excluded.limit_per_account`,
            [
              Number(a.eventId),
              lc(e.organizer),
              e.name,
              e.venue,
              Number(e.saleStart),
              Number(e.doorsOpen),
              Number(e.start),
              Number(e.end),
              Number(e.supply),
              e.faceValue.toString(),
              Number(e.markupCapBps),
              Number(e.resaleFeeBps),
              Number(e.limitPerAccount),
              log.timestamp,
            ],
          );
          break;
        }
        case "TicketPurchased":
          db.run(
            `INSERT OR REPLACE INTO sales (tx_hash, log_index, kind, token_id, event_id, buyer, seller, price, fee, time)
             VALUES (?, ?, 'primary', ?, ?, ?, NULL, ?, '0', ?)`,
            [
              log.transactionHash,
              log.logIndex,
              String(a.tokenId),
              Number(a.eventId),
              lc(a.buyer),
              String(a.price),
              log.timestamp,
            ],
          );
          break;
        case "EventCancelled":
          db.run("UPDATE events SET cancelled = 1 WHERE id = ?", [Number(a.eventId)]);
          break;
        case "TicketRefunded":
          db.run(
            "INSERT OR REPLACE INTO refunds (token_id, event_id, holder, amount, time) VALUES (?, ?, ?, ?, ?)",
            [String(a.tokenId), Number(a.eventId), lc(a.holder), String(a.amount), log.timestamp],
          );
          db.run("UPDATE tickets SET holder = ? WHERE token_id = ?", [lc(a.holder), String(a.tokenId)]);
          break;
        case "ProceedsWithdrawn":
          db.run("UPDATE events SET withdrawn = 1 WHERE id = ?", [Number(a.eventId)]);
          break;
      }
    },
  };
}
