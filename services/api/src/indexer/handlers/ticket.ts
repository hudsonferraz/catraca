import type { Database } from "bun:sqlite";
import { catracaTicketAbi } from "@catraca/shared/abis";
import { eventOfToken } from "@catraca/shared/actions";
import { type Address, zeroAddress } from "viem";
import type { IndexedLog, LogHandler } from "../indexer";

const lc = (a: unknown) => String(a).toLowerCase();

/**
 * CatracaTicket: ownership. A ticket in marketplace custody is "listed" (holder stays the seller), a burned
 * ticket is "refunded", anything else is "held" by its owner.
 */
export function ticketHandler(address: Address, marketplace: Address): LogHandler {
  const market = marketplace.toLowerCase();
  return {
    address,
    abi: catracaTicketAbi,
    onLog: (db: Database, log: IndexedLog) => {
      const a = log.args;
      if (log.eventName === "Attended") {
        db.run("UPDATE tickets SET attended = 1, admitted_at = ? WHERE token_id = ?", [
          Number(a.time),
          String(a.tokenId),
        ]);
        return;
      }
      if (log.eventName !== "Transfer") return;
      const tokenId = String(a.tokenId);
      const from = lc(a.from);
      const to = lc(a.to);
      if (from === zeroAddress) {
        db.run(
          `INSERT INTO tickets (token_id, event_id, owner, holder, state) VALUES (?, ?, ?, ?, 'held')
           ON CONFLICT(token_id) DO UPDATE SET owner = excluded.owner, holder = excluded.holder, state = 'held'`,
          [tokenId, Number(eventOfToken(BigInt(tokenId))), to, to],
        );
      } else if (to === zeroAddress) {
        db.run("UPDATE tickets SET owner = ?, state = 'refunded' WHERE token_id = ?", [zeroAddress, tokenId]);
      } else if (to === market) {
        db.run("UPDATE tickets SET owner = ?, holder = ?, state = 'listed' WHERE token_id = ?", [
          to,
          from,
          tokenId,
        ]);
      } else {
        db.run("UPDATE tickets SET owner = ?, holder = ?, state = 'held' WHERE token_id = ?", [
          to,
          to,
          tokenId,
        ]);
      }
    },
  };
}
