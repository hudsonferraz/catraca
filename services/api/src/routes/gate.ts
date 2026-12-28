import { catracaAccountAbi, catracaAccountFactoryAbi, catracaGateAbi } from "@catraca/shared/abis";
import { decodeCatracaError } from "@catraca/shared/errors";
import {
  type Delegation,
  type GateSnapshot,
  SNAPSHOT_FRESHNESS,
  snapshotMessage,
  verifyDelegation,
} from "@catraca/shared/gate";
import { Hono } from "hono";
import {
  type Address,
  createWalletClient,
  decodeEventLog,
  encodeFunctionData,
  type Hex,
  http,
  recoverMessageAddress,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { type AppContext, chainNow } from "../context";
import { getEventRow } from "../db/queries";
import { HttpError } from "../http";
import { addressParam, idParam } from "./params";

const isHex = (v: unknown, bytes?: number): v is Hex =>
  typeof v === "string" && /^0x[0-9a-fA-F]*$/.test(v) && (bytes === undefined || v.length === 2 + bytes * 2);

function parseDelegation(b: unknown): Delegation {
  const d = b as Delegation;
  const w = d?.webauthn;
  if (
    !d ||
    !isHex(d.account, 20) ||
    !/^\d+$/.test(String(d.eventId)) ||
    !isHex(d.deviceKey?.x, 32) ||
    !isHex(d.deviceKey?.y, 32) ||
    !Number.isInteger(d.expiresAt) ||
    !w ||
    !isHex(w.authenticatorData) ||
    typeof w.clientDataJSON !== "string" ||
    !isHex(w.r, 32) ||
    !isHex(w.s, 32) ||
    !Number.isInteger(w.challengeIndex) ||
    !Number.isInteger(w.typeIndex)
  ) {
    throw new HttpError(400, "bad_request", "Malformed delegation.");
  }
  return { ...d, eventId: String(d.eventId) };
}

export function gateRoutes(ctx: AppContext) {
  const d = ctx.deployments;
  const passkeys = new Map<string, { qx: Hex; qy: Hex }>();
  const relayer = createWalletClient({
    account: privateKeyToAccount(ctx.relayerKey),
    transport: http(ctx.rpcUrl),
  });

  /** The account's passkey public key, read from the account contract (immutable, so cached). */
  async function passkeyOf(account: Address): Promise<{ qx: Hex; qy: Hex } | null> {
    const key = account.toLowerCase();
    const hit = passkeys.get(key);
    if (hit) return hit;
    const known = await ctx.client.readContract({
      address: d.factory,
      abi: catracaAccountFactoryAbi,
      functionName: "isCatracaAccount",
      args: [account],
    });
    if (!known) return null;
    const [qx, qy] = (await ctx.client.readContract({
      address: account,
      abi: catracaAccountAbi,
      functionName: "signer",
    })) as [Hex, Hex];
    passkeys.set(key, { qx, qy });
    return { qx, qy };
  }

  return new Hono()
    .post("/delegations", async (c) => {
      const del = parseDelegation(await c.req.json().catch(() => null));
      const eventId = idParam(del.eventId);
      const event = getEventRow(ctx.db, eventId);
      if (!event) throw new HttpError(404, "not_found", "Event not found.");
      if (del.expiresAt > event.end)
        throw new HttpError(400, "bad_expiry", "A delegation cannot outlive the event.");
      const account = addressParam(del.account);
      const held = ctx.db
        .query(
          "SELECT COUNT(*) AS n FROM tickets WHERE event_id = ? AND holder = ? AND state IN ('held', 'listed')",
        )
        .get(eventId, account) as { n: number };
      if (held.n === 0) throw new HttpError(403, "not_holder", "This account holds no ticket for the event.");
      const pk = await passkeyOf(del.account);
      if (!pk || !verifyDelegation(del, pk, d.chainId, await chainNow(ctx))) {
        throw new HttpError(400, "bad_signature", "The passkey signature is not valid.");
      }
      ctx.db.run(
        "INSERT OR REPLACE INTO delegations (account, event_id, device_x, device_y, expires_at, webauthn) VALUES (?, ?, ?, ?, ?, ?)",
        [
          account,
          eventId,
          del.deviceKey.x.toLowerCase(),
          del.deviceKey.y.toLowerCase(),
          del.expiresAt,
          JSON.stringify(del.webauthn),
        ],
      );
      return c.json({ ok: true }, 201);
    })
    .get("/events/:id/snapshot", async (c) => {
      const eventId = idParam(c.req.param("id"));
      const event = getEventRow(ctx.db, eventId);
      if (!event) throw new HttpError(404, "not_found", "Event not found.");
      const scanner = c.req.header("x-scanner");
      const ts = Number(c.req.header("x-ts"));
      const sig = c.req.header("x-sig");
      if (!scanner || !isHex(scanner, 20) || !Number.isFinite(ts) || !isHex(sig)) {
        throw new HttpError(403, "unauthorized", "Scanner signature required.");
      }
      // Freshness uses wall-clock time: the scanner signs with its own clock (chain time can be warped in demos).
      if (Math.abs(Math.floor(Date.now() / 1000) - ts) > SNAPSHOT_FRESHNESS) {
        throw new HttpError(403, "stale", "Request expired. Check this device's clock.");
      }
      const signer = await recoverMessageAddress({
        message: snapshotMessage(eventId, ts),
        signature: sig,
      }).catch(() => null);
      if (!signer || signer.toLowerCase() !== scanner.toLowerCase())
        throw new HttpError(403, "unauthorized", "Bad scanner signature.");
      const allowed = await ctx.client.readContract({
        address: d.gate,
        abi: catracaGateAbi,
        functionName: "authorized",
        args: [BigInt(eventId), scanner as Address],
      });
      if (!allowed) throw new HttpError(403, "unauthorized", "This scanner is not authorized for the event.");
      const now = await chainNow(ctx);
      if (now < event.doors_open)
        throw new HttpError(409, "too_early", "The holder list is available once doors open.");

      const rows = ctx.db
        .query("SELECT token_id, holder FROM tickets WHERE event_id = ? AND state = 'held' ORDER BY token_id")
        .all(eventId) as { token_id: string; holder: Address }[];
      const dels = ctx.db.query("SELECT * FROM delegations WHERE event_id = ?").all(eventId) as {
        account: string;
        device_x: Hex;
        device_y: Hex;
        expires_at: number;
        webauthn: string;
      }[];
      const holders: GateSnapshot["holders"] = [];
      for (const r of rows) {
        const pk = await passkeyOf(r.holder);
        if (!pk) continue;
        holders.push({
          tokenId: r.token_id,
          account: r.holder,
          qx: pk.qx,
          qy: pk.qy,
          delegations: dels
            .filter((x) => x.account === r.holder.toLowerCase())
            .map((x) => ({
              account: r.holder,
              eventId: String(eventId),
              deviceKey: { x: x.device_x, y: x.device_y },
              expiresAt: x.expires_at,
              webauthn: JSON.parse(x.webauthn),
            })),
        });
      }
      const used = ctx.db.query("SELECT token_id, time FROM admissions WHERE event_id = ?").all(eventId) as {
        token_id: string;
        time: number;
      }[];
      const snap: GateSnapshot = {
        chainId: d.chainId,
        eventId: String(eventId),
        takenAt: now,
        end: event.end,
        cancelled: !!event.cancelled,
        holders,
        used: used.map((u) => ({ tokenId: u.token_id, time: u.time })),
      };
      return c.json(snap);
    })
    .post("/admissions", async (c) => {
      const b = (await c.req.json().catch(() => null)) as {
        eventId?: string;
        tokenIds?: string[];
        times?: number[];
        nonce?: string;
        sig?: Hex;
      } | null;
      if (
        !b ||
        !Array.isArray(b.tokenIds) ||
        !Array.isArray(b.times) ||
        b.tokenIds.length !== b.times.length ||
        !isHex(b.sig)
      ) {
        throw new HttpError(400, "bad_request", "Malformed admissions batch.");
      }
      const args = [
        BigInt(idParam(b.eventId)),
        b.tokenIds.map((x) => BigInt(x)),
        b.times.map((x) => BigInt(x)),
        BigInt(b.nonce ?? "0"),
        b.sig,
      ] as const;
      const data = encodeFunctionData({ abi: catracaGateAbi, functionName: "recordAdmissions", args });
      const sim = (await fetch(ctx.rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [{ from: relayer.account.address, to: d.gate, data }, "latest"],
        }),
      }).then((r) => r.json())) as { error?: { data?: Hex } };
      if (sim.error) {
        const name = decodeCatracaError(sim.error.data)?.name ?? "Failed";
        throw new HttpError(
          name === "ScannerNotAuthorized" || name === "BadSignature" ? 403 : 422,
          name,
          "Admissions rejected.",
        );
      }
      const txHash = await relayer.sendTransaction({ chain: null, to: d.gate, data });
      const receipt = await ctx.client.waitForTransactionReceipt({ hash: txHash, pollingInterval: 100 });
      let recorded = 0;
      let duplicates = 0;
      for (const log of receipt.logs) {
        try {
          const ev = decodeEventLog({ abi: catracaGateAbi, data: log.data, topics: log.topics });
          if (ev.eventName === "AdmissionRecorded") recorded++;
          if (ev.eventName === "DuplicateAdmission") duplicates++;
        } catch {
          // not a gate event
        }
      }
      return c.json({ txHash, recorded, duplicates });
    });
}
