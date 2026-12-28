import { describe, expect, test } from "bun:test";
import { formatUsd, maxResalePrice, parseUsd, resaleFee, sellerProceeds } from "./money";

describe("money math", () => {
  test("max resale = face * (1 + cap), floored", () => {
    expect(maxResalePrice(50_000_000n, 1000)).toBe(55_000_000n);
    expect(maxResalePrice(1n, 1000)).toBe(1n); // 1.1 floors to 1
    expect(maxResalePrice(33n, 1500)).toBe(37n); // 37.95 floors to 37
    expect(maxResalePrice(50_000_000n, 0)).toBe(50_000_000n);
    expect(maxResalePrice(50_000_000n, 10_000)).toBe(100_000_000n);
  });

  test("fee floors, seller gets the rest", () => {
    expect(resaleFee(55_000_000n, 500)).toBe(2_750_000n);
    expect(sellerProceeds(55_000_000n, 500)).toBe(52_250_000n);
    expect(resaleFee(19n, 500)).toBe(0n); // 0.95 floors to 0
    expect(sellerProceeds(19n, 500)).toBe(19n);
  });

  test("fee + proceeds always equals price", () => {
    for (const [price, bps] of [
      [1n, 1],
      [999_999n, 2000],
      [123_456_789n, 777],
    ] as const) {
      expect(resaleFee(price, bps) + sellerProceeds(price, bps)).toBe(price);
    }
  });

  test("rejects out-of-range basis points", () => {
    expect(() => maxResalePrice(1n, -1)).toThrow();
    expect(() => maxResalePrice(1n, 10_001)).toThrow();
    expect(() => resaleFee(1n, 2001)).toThrow();
  });

  test("format and parse mUSD with 6 decimals", () => {
    expect(formatUsd(52_250_000n)).toBe("52.25");
    expect(formatUsd(50_000_000n)).toBe("50.00");
    expect(formatUsd(1n)).toBe("0.000001");
    expect(parseUsd("52.25")).toBe(52_250_000n);
    expect(parseUsd("50")).toBe(50_000_000n);
    expect(() => parseUsd("1.0000001")).toThrow();
    expect(() => parseUsd("abc")).toThrow();
  });
});
