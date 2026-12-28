/**
 * Chain-direct audit (FR-027 / SC-007): recompute an event's figures from raw contract logs and on-chain
 * views, with no Catraca server involved. Anyone with an RPC endpoint can check the organizer dashboard.
 *
 *   bun run audit <eventId>            (env RPC_URL, DEPLOYMENTS)
 */
import { join } from "node:path";
import { createPublicClient, http, type PublicClient } from "viem";
import { catracaEventsAbi, catracaGateAbi, catracaMarketplaceAbi } from "../packages/shared/src/abis";
import { type Deployments, loadDeployments } from "../packages/shared/src/config";

export type AuditReport = {
  eventId: string;
  sold: number;
  remaining: number;
  refunded: number;
  proceedsHeld: string;
  resaleCount: number;
  resaleVolume: string;
  feesEarned: string;
  openListings: number;
  admissions: number;
  duplicates: number;
  /** Differences between what the logs imply and what the contracts report. Empty means consistent. */
  mismatches: string[];
};

export async function audit(client: PublicClient, d: Deployments, eventId: bigint): Promise<AuditReport> {
  const range = { fromBlock: BigInt(d.startBlock), toBlock: "latest" as const };
  const ev = { address: d.events, abi: catracaEventsAbi, args: { eventId }, ...range } as const;
  const mk = { address: d.marketplace, abi: catracaMarketplaceAbi, args: { eventId }, ...range } as const;
  const gt = { address: d.gate, abi: catracaGateAbi, args: { eventId }, ...range } as const;
  const [purchases, refunds, withdrawals, listed, cancelled, resold, returned, admitted, dups] =
    await Promise.all([
      client.getContractEvents({ ...ev, eventName: "TicketPurchased" }),
      client.getContractEvents({ ...ev, eventName: "TicketRefunded" }),
      client.getContractEvents({ ...ev, eventName: "ProceedsWithdrawn" }),
      client.getContractEvents({ ...mk, eventName: "Listed" }),
      client.getContractEvents({ ...mk, eventName: "ListingCancelled" }),
      client.getContractEvents({ ...mk, eventName: "ResaleCompleted" }),
      client.getContractEvents({ ...mk, eventName: "ListingReturned" }),
      client.getContractEvents({ ...gt, eventName: "AdmissionRecorded" }),
      client.getContractEvents({ ...gt, eventName: "DuplicateAdmission" }),
    ]);
  const view = (await client.readContract({
    address: d.events,
    abi: catracaEventsAbi,
    functionName: "getEvent",
    args: [eventId],
  })) as { supply: number; sold: number; faceValue: bigint; proceedsHeld: bigint };
  const openOnChain = Number(
    await client.readContract({
      address: d.marketplace,
      abi: catracaMarketplaceAbi,
      functionName: "openListings",
      args: [eventId],
    }),
  );

  const sold = purchases.length;
  const refunded = refunds.length;
  const paid = purchases.reduce((a, l) => a + (l.args.price as bigint), 0n);
  const refundedAmount = refunds.reduce((a, l) => a + (l.args.amount as bigint), 0n);
  const withdrawn = withdrawals.reduce((a, l) => a + (l.args.amount as bigint), 0n);
  const proceedsHeld = paid - refundedAmount - withdrawn;
  const openListings = listed.length - cancelled.length - resold.length - returned.length;

  const mismatches: string[] = [];
  const check = (what: string, fromLogs: unknown, onChain: unknown) => {
    if (String(fromLogs) !== String(onChain))
      mismatches.push(`${what}: logs say ${fromLogs}, contract says ${onChain}`);
  };
  check("sold", sold, view.sold);
  check("proceedsHeld", proceedsHeld, view.proceedsHeld);
  check("openListings", openListings, openOnChain);
  for (const l of purchases) check(`price of ${l.args.tokenId}`, l.args.price, view.faceValue);

  return {
    eventId: eventId.toString(),
    sold,
    remaining: Number(view.supply) - sold,
    refunded,
    proceedsHeld: proceedsHeld.toString(),
    resaleCount: resold.length,
    resaleVolume: resold.reduce((a, l) => a + (l.args.price as bigint), 0n).toString(),
    feesEarned: resold.reduce((a, l) => a + (l.args.fee as bigint), 0n).toString(),
    openListings,
    admissions: admitted.length,
    duplicates: dups.length,
    mismatches,
  };
}

if (import.meta.main) {
  const id = process.argv[2];
  if (!id || !/^\d+$/.test(id)) {
    console.error("usage: bun scripts/audit.ts <eventId>");
    process.exit(1);
  }
  const rpcUrl = process.env.RPC_URL ?? "http://127.0.0.1:8545";
  const d = await loadDeployments(
    process.env.DEPLOYMENTS ?? join(import.meta.dir, "..", "deployments", "local.json"),
  );
  const client = createPublicClient({ transport: http(rpcUrl) }) as PublicClient;
  const report = await audit(client, d, BigInt(id));
  console.log(JSON.stringify(report, null, 2));
  if (report.mismatches.length > 0) process.exit(2);
}
