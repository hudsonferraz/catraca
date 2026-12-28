import type { Address, Hex } from "viem";
import { decodeCode, type GateCode, verifyDeviceSignature, windowOf } from "./code";
import { type Delegation, verifyDelegation } from "./delegation";

/** What an authorized scanner downloads at doors-open (GET /events/:id/snapshot). */
export type GateSnapshot = {
  chainId: number;
  eventId: string;
  takenAt: number;
  end: number;
  cancelled: boolean;
  holders: { tokenId: string; account: Address; qx: Hex; qy: Hex; delegations: Delegation[] }[];
  /** Admissions already on-chain. */
  used: { tokenId: string; time: number }[];
};

export type Verdict =
  | "ADMITTED"
  | "MALFORMED"
  | "WRONG_EVENT"
  | "EVENT_CLOSED"
  | "EXPIRED"
  | "NOT_HOLDER"
  | "ALREADY_USED"
  | "REPLAY"
  | "NOT_AUTHORIZED_DEVICE"
  | "BAD_SIGNATURE";

export type VerifyResult = { verdict: Verdict; code?: GateCode; firstAdmittedAt?: number };

/** Scanner-local state, persisted in IndexedDB by the app. */
export type ScannerState = {
  used: Map<string, number>;
  seen: Set<string>;
  holders: Map<string, GateSnapshot["holders"][number]>;
};

export function createState(
  snap: GateSnapshot,
  persisted?: { used?: [string, number][]; seen?: string[] },
): ScannerState {
  const used = new Map<string, number>(snap.used.map((u) => [u.tokenId, u.time]));
  for (const [k, v] of persisted?.used ?? []) if (!used.has(k) || (used.get(k) as number) > v) used.set(k, v);
  return {
    used,
    seen: new Set(persisted?.seen ?? []),
    holders: new Map(snap.holders.map((h) => [h.tokenId, h])),
  };
}

/** Drop snapshot delegations whose passkey signature does not verify (done once, on snapshot load). */
export function verifySnapshot(snap: GateSnapshot, now: number): GateSnapshot {
  return {
    ...snap,
    holders: snap.holders.map((h) => ({
      ...h,
      delegations: h.delegations.filter((d) =>
        verifyDelegation(d, { qx: h.qx, qy: h.qy }, snap.chainId, now),
      ),
    })),
  };
}

export const VERDICT_TEXT: Record<Verdict, string> = {
  ADMITTED: "Admitted",
  MALFORMED: "Not a Catraca code",
  WRONG_EVENT: "Ticket is for another event",
  EVENT_CLOSED: "Event closed",
  EXPIRED: "Code expired - ask for a fresh one",
  NOT_HOLDER: "Not the ticket holder",
  ALREADY_USED: "Already used",
  REPLAY: "Code already scanned",
  NOT_AUTHORIZED_DEVICE: "Phone not authorized for this ticket",
  BAD_SIGNATURE: "Invalid code",
};

/**
 * Offline verification; the first failing check wins (contracts/gate-code.md). Pure: does not mutate state.
 * `now` is wall-clock time (fan and scanner clocks, for the 30 s windows); `chainNow` is ledger time (event end,
 * delegation expiry), which can differ when a demo moves chain time forward.
 */
export function verifyCode(
  text: string,
  snap: GateSnapshot,
  state: ScannerState,
  now: number,
  chainNow: number = now,
): VerifyResult {
  let code: GateCode;
  try {
    code = decodeCode(text.trim());
  } catch {
    return { verdict: "MALFORMED" };
  }
  const tokenId = code.tokenId.toString();
  if (code.eventId.toString() !== snap.eventId || code.tokenId >> 64n !== code.eventId)
    return { verdict: "WRONG_EVENT", code };
  if (snap.cancelled || chainNow >= snap.end) return { verdict: "EVENT_CLOSED", code };
  const diff = code.window - windowOf(now);
  if (diff > 1n || diff < -1n) return { verdict: "EXPIRED", code };
  const holder = state.holders.get(tokenId);
  if (!holder || holder.account.toLowerCase() !== code.account.toLowerCase())
    return { verdict: "NOT_HOLDER", code };
  const usedAt = state.used.get(tokenId);
  if (usedAt !== undefined) return { verdict: "ALREADY_USED", code, firstAdmittedAt: usedAt };
  if (state.seen.has(`${tokenId}:${code.window}`)) return { verdict: "REPLAY", code };

  const sameKey = (d: Delegation) =>
    d.deviceKey.x.toLowerCase() === code.device.x.toLowerCase() &&
    d.deviceKey.y.toLowerCase() === code.device.y.toLowerCase();
  const fromSnapshot = holder.delegations.some(
    (d) =>
      sameKey(d) &&
      d.expiresAt >= chainNow &&
      d.eventId === snap.eventId &&
      d.account.toLowerCase() === holder.account.toLowerCase(),
  );
  const embedded =
    !!code.delegation &&
    sameKey(code.delegation) &&
    code.delegation.eventId === snap.eventId &&
    verifyDelegation(code.delegation, { qx: holder.qx, qy: holder.qy }, snap.chainId, chainNow);
  if (!fromSnapshot && !embedded) return { verdict: "NOT_AUTHORIZED_DEVICE", code };
  if (!verifyDeviceSignature(snap.chainId, code)) return { verdict: "BAD_SIGNATURE", code };
  return { verdict: "ADMITTED", code };
}

/** Mark a verified code as used and seen; returns the admission to queue. */
export function recordAdmission(
  state: ScannerState,
  r: VerifyResult,
  now: number,
): { tokenId: string; time: number } | null {
  if (r.verdict !== "ADMITTED" || !r.code) return null;
  const tokenId = r.code.tokenId.toString();
  state.used.set(tokenId, now);
  state.seen.add(`${tokenId}:${r.code.window}`);
  return { tokenId, time: now };
}
