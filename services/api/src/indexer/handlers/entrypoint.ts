import { entryPointAbi } from "@catraca/shared/abis";
import { type Address, encodeEventTopics, type Hex, pad } from "viem";
import type { LogHandler } from "../indexer";

/**
 * `UserOperationEvent`s sponsored by our paymaster. The EntryPoint is shared with every other project on
 * a public network, so the log query is filtered by the indexed `paymaster` topic, and so is the handler.
 */
export function entryPointHandler(entryPoint: Address, paymaster: Address): LogHandler {
  const [selector] = encodeEventTopics({ abi: entryPointAbi, eventName: "UserOperationEvent" });
  const ours = paymaster.toLowerCase();
  return {
    address: entryPoint,
    abi: entryPointAbi,
    topics: [selector as Hex, null, null, pad(ours as Hex).toLowerCase() as Hex],
    onLog: (db, log) => {
      if (log.eventName !== "UserOperationEvent") return;
      const a = log.args as {
        userOpHash: Hex;
        sender: Address;
        paymaster: Address;
        success: boolean;
        actualGasCost: bigint;
      };
      if (a.paymaster.toLowerCase() !== ours) return;
      db.run(
        `INSERT OR IGNORE INTO sponsored_ops (user_op_hash, sender, paymaster, success, actual_gas_cost, block_time)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          a.userOpHash,
          a.sender.toLowerCase(),
          ours,
          a.success ? 1 : 0,
          a.actualGasCost.toString(),
          log.timestamp,
        ],
      );
    },
  };
}
