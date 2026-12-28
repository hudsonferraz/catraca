/**
 * Move local chain time for demos: `bun run time:doors <eventId>` / `bun run time:end <eventId>`.
 * `end` jumps to the event end; `settle` jumps to end + 24 h. Env RPC_URL (default 127.0.0.1:8545).
 */
import { join } from "node:path";
import { catracaEventsAbi } from "../packages/shared/src/abis";
import { loadDeployments } from "../packages/shared/src/config";

type Phase = "doors" | "end" | "settle";

async function rpc(url: string, method: string, params: unknown[]) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(body.error.message);
  return body.result;
}

export async function advanceTo(rpcUrl: string, target: number): Promise<number> {
  const block = (await rpc(rpcUrl, "eth_getBlockByNumber", ["latest", false])) as { timestamp: string };
  const now = Number(BigInt(block.timestamp));
  const next = Math.max(target, now + 1);
  await rpc(rpcUrl, "evm_setNextBlockTimestamp", [next]);
  await rpc(rpcUrl, "evm_mine", []);
  return next;
}

export async function moveEventTime(
  rpcUrl: string,
  eventsAddress: `0x${string}`,
  eventId: bigint,
  phase: Phase,
) {
  const { createPublicClient, http } = await import("viem");
  const client = createPublicClient({ transport: http(rpcUrl) });
  const ev = (await client.readContract({
    address: eventsAddress,
    abi: catracaEventsAbi,
    functionName: "getEvent",
    args: [eventId],
  })) as { doorsOpen: bigint; end: bigint };
  const target =
    phase === "doors" ? Number(ev.doorsOpen) : phase === "end" ? Number(ev.end) : Number(ev.end) + 86_400;
  return advanceTo(rpcUrl, target);
}

if (import.meta.main) {
  const [phase, id] = process.argv.slice(2);
  if (!["doors", "end", "settle"].includes(phase ?? "") || !id) {
    console.error("usage: bun scripts/time.ts <doors|end|settle> <eventId>");
    process.exit(1);
  }
  const rpcUrl = process.env.RPC_URL ?? "http://127.0.0.1:8545";
  const d = await loadDeployments(
    process.env.DEPLOYMENTS ?? join(import.meta.dir, "..", "deployments", "local.json"),
  );
  const t = await moveEventTime(rpcUrl, d.events, BigInt(id), phase as Phase);
  console.log(`chain time is now ${new Date(t * 1000).toISOString()} (${phase} of event ${id})`);
}
