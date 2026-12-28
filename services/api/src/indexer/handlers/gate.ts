import type { Database } from "bun:sqlite";
import { catracaGateAbi } from "@catraca/shared/abis";
import type { Address } from "viem";
import type { IndexedLog, LogHandler } from "../indexer";

const lc = (a: unknown) => String(a).toLowerCase();

/** CatracaGate: scanner authorizations, admissions (earliest kept on-chain) and flagged duplicates. */
export function gateHandler(address: Address): LogHandler {
  return {
    address,
    abi: catracaGateAbi,
    onLog: (db: Database, log: IndexedLog) => {
      const a = log.args;
      switch (log.eventName) {
        case "ScannerSet":
          db.run("INSERT OR REPLACE INTO scanners (event_id, scanner, allowed) VALUES (?, ?, ?)", [
            Number(a.eventId),
            lc(a.scanner),
            a.allowed ? 1 : 0,
          ]);
          break;
        case "AdmissionRecorded":
          db.run(
            "INSERT OR REPLACE INTO admissions (token_id, event_id, scanner, time) VALUES (?, ?, ?, ?)",
            [String(a.tokenId), Number(a.eventId), lc(a.scanner), Number(a.time)],
          );
          break;
        case "DuplicateAdmission":
          db.run(
            "INSERT OR REPLACE INTO duplicates (tx_hash, log_index, token_id, event_id, scanner, time, kept_time) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [
              log.transactionHash,
              log.logIndex,
              String(a.tokenId),
              Number(a.eventId),
              lc(a.scanner),
              Number(a.time),
              Number(a.keptTime),
            ],
          );
          break;
      }
    },
  };
}
