/** mUSD has 6 decimals; all amounts are bigint base units. Mirrors the on-chain math (floor division). */
export const USD_DECIMALS = 6;
const UNIT = 10n ** BigInt(USD_DECIMALS);
const BPS = 10_000n;

function checkBps(bps: number, max: number, name: string): bigint {
  if (!Number.isInteger(bps) || bps < 0 || bps > max)
    throw new RangeError(`${name} must be an integer 0..${max}`);
  return BigInt(bps);
}

export function maxResalePrice(face: bigint, markupCapBps: number): bigint {
  return (face * (BPS + checkBps(markupCapBps, 10_000, "markupCapBps"))) / BPS;
}

export function resaleFee(price: bigint, resaleFeeBps: number): bigint {
  return (price * checkBps(resaleFeeBps, 2_000, "resaleFeeBps")) / BPS;
}

export function sellerProceeds(price: bigint, resaleFeeBps: number): bigint {
  return price - resaleFee(price, resaleFeeBps);
}

/** "52.25" style display; keeps at least 2 decimals, trims trailing zeros beyond. */
export function formatUsd(amount: bigint): string {
  const neg = amount < 0n;
  const abs = neg ? -amount : amount;
  const whole = abs / UNIT;
  let frac = (abs % UNIT).toString().padStart(USD_DECIMALS, "0").replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

export function parseUsd(text: string): bigint {
  const m = /^\s*(\d+)(?:\.(\d*))?\s*$/.exec(text);
  if (!m) throw new Error("Enter an amount like 52.25");
  const frac = m[2] ?? "";
  if (frac.length > USD_DECIMALS) throw new Error("At most 6 decimal places");
  return BigInt(m[1] as string) * UNIT + BigInt(frac.padEnd(USD_DECIMALS, "0") || "0");
}
