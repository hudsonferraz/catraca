import { describe, expect, test } from "bun:test";
import { mockUsdAbi } from "@catraca/shared/abis";
import { encodeBatch } from "@catraca/shared/account/client";
import { type Address, encodeFunctionData } from "viem";
import { classifyOp, createLimiter, LIMIT_MESSAGES } from "./limits";
import type { DemoSettings } from "./settings";

const USD = "0x00000000000000000000000000000000000000aa" as Address;
const OTHER = "0x00000000000000000000000000000000000000bb" as Address;
const FACTORY = "0x00000000000000000000000000000000000000cc" as Address;
const faucet = encodeFunctionData({ abi: mockUsdAbi, functionName: "faucet" });

const limits: DemoSettings["limits"] = {
  opsPerDay: 100,
  ipOps: 60,
  ipAccounts: 3,
  ipClaims: 4,
  senderOps: 40,
};
const DAY = 86_400_000;

function setup(opsToday = 0) {
  let now = Date.UTC(2026, 11, 29, 12);
  let indexed = opsToday;
  const limiter = createLimiter(limits, { clock: () => now, opsToday: () => indexed });
  return {
    limiter,
    at: (t: number) => {
      now = t;
    },
    now: () => now,
    setIndexed: (n: number) => {
      indexed = n;
    },
  };
}

const sender = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const op = (n: number, over: { newAccount?: boolean; claim?: boolean } = {}) => ({
  sender: sender(n),
  newAccount: over.newAccount ?? false,
  claim: over.claim ?? false,
});

/** Take `n` ops; return the reason of the first refusal, or null. */
function takeMany(
  l: ReturnType<typeof createLimiter>,
  n: number,
  ip: string,
  mk: (i: number) => ReturnType<typeof op>,
) {
  for (let i = 0; i < n; i++) {
    const r = l.take(mk(i), ip);
    if (r) return { at: i + 1, reason: r };
  }
  return null;
}

describe("classifyOp", () => {
  test("a factory means a new account; a faucet call to the demo dollar means a money claim", () => {
    const claim = encodeBatch([{ to: USD, data: faucet }]);
    expect(classifyOp({ sender: sender(1), factory: FACTORY, callData: claim }, USD)).toEqual({
      sender: sender(1),
      newAccount: true,
      claim: true,
    });
    expect(
      classifyOp(
        { sender: sender(1), factory: null, callData: encodeBatch([{ to: OTHER, data: faucet }]) },
        USD,
      ),
    ).toMatchObject({ newAccount: false, claim: false });
    expect(classifyOp({ sender: sender(1), callData: "0xdeadbeef" }, USD)).toMatchObject({ claim: false });
  });
});

describe("limiter", () => {
  test("the 61st op from one network address is refused; another address is unaffected", () => {
    const { limiter } = setup();
    expect(takeMany(limiter, 61, "1.1.1.1", (i) => op(i))).toEqual({ at: 61, reason: "ip_limit" });
    expect(limiter.take(op(999), "2.2.2.2")).toBeNull();
  });

  test("the 4th new account from one network address is refused", () => {
    const { limiter } = setup();
    expect(takeMany(limiter, 4, "1.1.1.1", (i) => op(i, { newAccount: true }))).toEqual({
      at: 4,
      reason: "account_limit",
    });
  });

  test("the 5th demo-money claim from one network address is refused", () => {
    const { limiter } = setup();
    expect(takeMany(limiter, 5, "1.1.1.1", (i) => op(i, { claim: true }))).toEqual({
      at: 5,
      reason: "claim_limit",
    });
  });

  test("the 41st op from one account is refused, even from different addresses", () => {
    const { limiter } = setup();
    for (let i = 0; i < 40; i++) expect(limiter.take(op(7), `10.0.0.${i}`)).toBeNull();
    expect(limiter.take(op(7), "10.0.1.1")).toBe("sender_limit");
  });

  test("past the daily cap everyone is refused, counting indexed ops", () => {
    const { limiter, setIndexed } = setup(99);
    expect(limiter.take(op(1), "1.1.1.1")).toBeNull();
    expect(limiter.take(op(2), "2.2.2.2")).toBe("daily_budget");
    setIndexed(100);
    expect(limiter.take(op(3), "3.3.3.3")).toBe("daily_budget");
  });

  test("counters reset at UTC midnight", () => {
    const { limiter, at, now } = setup();
    takeMany(limiter, 60, "1.1.1.1", (i) => op(i));
    expect(limiter.take(op(100), "1.1.1.1")).toBe("ip_limit");
    at(Date.UTC(2026, 11, 30, 0, 0, 0));
    expect(now() - Date.UTC(2026, 11, 29, 12)).toBe(DAY / 2);
    expect(limiter.take(op(100), "1.1.1.1")).toBeNull();
  });

  test("check does not count; only take does", () => {
    const { limiter } = setup();
    for (let i = 0; i < 100; i++) expect(limiter.check(op(1), "1.1.1.1")).toBeNull();
    expect(takeMany(limiter, 40, "1.1.1.1", () => op(1))).toBeNull();
  });

  test("each reason has friendly text", () => {
    for (const r of ["ip_limit", "account_limit", "claim_limit", "sender_limit", "daily_budget"] as const) {
      expect(LIMIT_MESSAGES[r]).toMatch(/try again/i);
    }
  });
});
