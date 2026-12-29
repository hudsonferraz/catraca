import { type Address, decodeAbiParameters, decodeFunctionData, type Hex, toFunctionSelector } from "viem";
import type { DemoSettings } from "./settings";

export type LimitReason = "ip_limit" | "account_limit" | "claim_limit" | "sender_limit" | "daily_budget";

export const LIMIT_MESSAGES: Record<LimitReason, string> = {
  ip_limit: "Demo limit reached for your network today. Please try again tomorrow.",
  account_limit: "Too many new accounts from your network today. Please try again tomorrow.",
  claim_limit: "Demo money limit reached for your network today. Please try again tomorrow.",
  sender_limit: "This account has reached today's demo limit. Please try again tomorrow.",
  daily_budget: "The demo has used up today's free transactions. Please try again tomorrow.",
};

/** What a user operation costs against the limits. */
export type OpKind = { sender: string; newAccount: boolean; claim: boolean };

const executeAbi = [
  {
    type: "function",
    name: "execute",
    stateMutability: "payable",
    inputs: [
      { name: "mode", type: "bytes32" },
      { name: "executionData", type: "bytes" },
    ],
    outputs: [],
  },
] as const;
const CALLS = [
  {
    type: "tuple[]",
    components: [
      { name: "target", type: "address" },
      { name: "value", type: "uint256" },
      { name: "callData", type: "bytes" },
    ],
  },
] as const;
const FAUCET = toFunctionSelector("faucet()");

/** A factory means a new account; an ERC-7821 batch with `faucet()` on the demo dollar is a money claim. */
export function classifyOp(
  op: { sender: Address; factory?: Address | null; callData: Hex },
  usd: Address,
): OpKind {
  let claim = false;
  try {
    const { args } = decodeFunctionData({ abi: executeAbi, data: op.callData });
    const [calls] = decodeAbiParameters(CALLS, args[1]);
    claim = calls.some(
      (c) => c.target.toLowerCase() === usd.toLowerCase() && c.callData.slice(0, 10).toLowerCase() === FAUCET,
    );
  } catch {
    // not a batch: counts as an ordinary op
  }
  return { sender: op.sender.toLowerCase(), newAccount: !!op.factory, claim };
}

const utcDay = (ms: number) => Math.floor(ms / 86_400_000);

/**
 * In-memory per-day counters (reset at UTC midnight and on restart). The daily cap also counts
 * the indexed `UserOperationEvent` rows, so a restart doesn't hand out a fresh budget: used =
 * max(indexed at the day's first check + ops taken since, indexed now).
 */
export function createLimiter(
  limits: DemoSettings["limits"],
  opts: { opsToday: () => number; clock?: () => number },
) {
  const clock = opts.clock ?? Date.now;
  let day = utcDay(clock());
  /** Today's indexed ops when counting started (ops from before a restart); read lazily. */
  let base: number | null = null;
  let total = 0;
  let ips = new Map<string, { ops: number; accounts: number; claims: number }>();
  let senders = new Map<string, number>();

  function roll() {
    const today = utcDay(clock());
    if (today === day) return;
    day = today;
    base = null;
    total = 0;
    ips = new Map();
    senders = new Map();
  }

  function check(k: OpKind, ip: string): LimitReason | null {
    roll();
    const indexed = opts.opsToday();
    base ??= indexed;
    if (Math.max(base + total, indexed) >= limits.opsPerDay) return "daily_budget";
    const c = ips.get(ip) ?? { ops: 0, accounts: 0, claims: 0 };
    if (c.ops >= limits.ipOps) return "ip_limit";
    if ((senders.get(k.sender) ?? 0) >= limits.senderOps) return "sender_limit";
    if (k.newAccount && c.accounts >= limits.ipAccounts) return "account_limit";
    if (k.claim && c.claims >= limits.ipClaims) return "claim_limit";
    return null;
  }

  /** Check, and count the op when it is allowed. */
  function take(k: OpKind, ip: string): LimitReason | null {
    const r = check(k, ip);
    if (r) return r;
    const c = ips.get(ip) ?? { ops: 0, accounts: 0, claims: 0 };
    c.ops++;
    if (k.newAccount) c.accounts++;
    if (k.claim) c.claims++;
    ips.set(ip, c);
    senders.set(k.sender, (senders.get(k.sender) ?? 0) + 1);
    total++;
    return null;
  }

  return { check, take };
}

export type Limiter = ReturnType<typeof createLimiter>;
