import type { Database } from "bun:sqlite";
import { catracaMarketplaceAbi } from "@catraca/shared/abis";
import type { Address } from "viem";
import type { IndexedLog, LogHandler } from "../indexer";

const lc = (a: unknown) => String(a).toLowerCase();

/** CatracaMarketplace: listings and resale history. */
export function marketplaceHandler(address: Address): LogHandler {
  return {
    address,
    abi: catracaMarketplaceAbi,
    onLog: (db: Database, log: IndexedLog) => {
      const a = log.args;
      const tokenId = String(a.tokenId);
      switch (log.eventName) {
        case "Listed":
          db.run(
            "INSERT OR REPLACE INTO listings (token_id, event_id, seller, price, listed_at, status) VALUES (?, ?, ?, ?, ?, 'open')",
            [tokenId, Number(a.eventId), lc(a.seller), String(a.price), log.timestamp],
          );
          break;
        case "ListingCancelled":
          db.run("UPDATE listings SET status = 'cancelled' WHERE token_id = ?", [tokenId]);
          break;
        case "ListingReturned":
          db.run("UPDATE listings SET status = 'returned' WHERE token_id = ?", [tokenId]);
          break;
        case "ResaleCompleted":
          db.run("UPDATE listings SET status = 'sold' WHERE token_id = ?", [tokenId]);
          db.run(
            `INSERT OR REPLACE INTO sales (tx_hash, log_index, kind, token_id, event_id, buyer, seller, price, fee, time)
             VALUES (?, ?, 'resale', ?, ?, ?, ?, ?, ?, ?)`,
            [
              log.transactionHash,
              log.logIndex,
              tokenId,
              Number(a.eventId),
              lc(a.buyer),
              lc(a.seller),
              String(a.price),
              String(a.fee),
              log.timestamp,
            ],
          );
          break;
      }
    },
  };
}
