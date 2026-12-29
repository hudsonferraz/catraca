import { ANVIL_KEYS } from "@catraca/shared/anvil-keys";
import type { Hex } from "viem";

/** Abuse limits for the public demo: per IP, per account and per day. */
export type DemoLimits = {
  /** Sponsored operations per UTC day, across everyone. */
  opsPerDay: number;
  /** Operations per client IP per day. */
  ipOps: number;
  /** New accounts per client IP per day. */
  ipAccounts: number;
  /** Demo-money claims per client IP per day. */
  ipClaims: number;
  /** Operations per account per day. */
  senderOps: number;
};

export type DemoSettings = {
  network: string;
  explorer: string;
  limits: DemoLimits;
  /** Below any of these balances (wei) the demo reports `fundsLow`. */
  lowFunds: { paymaster: bigint; bundler: bigint; operator: bigint };
};

export type RuntimeSettings = {
  /** `null` unless `DEMO=1`: local behaviour stays exactly as before. */
  demo: DemoSettings | null;
  bundlerKey: Hex;
  relayerKey: Hex;
  /** Blocks to wait before indexing (reorg safety). */
  confirmations: number;
  pollMs: number;
  /** Blocks per `eth_getLogs` query: public nodes allow larger ranges, which keeps rebuilds fast. */
  logChunk: number;
  /** Interface to listen on: loopback locally, all interfaces in a container (`HOST=0.0.0.0`). */
  host: string;
  /** Only this origin may call the API from a browser; `null` allows any. */
  corsOrigin: string | null;
};

type Env = Record<string, string | undefined>;

function int(env: Env, name: string, fallback: number): number {
  const v = env[name];
  if (v === undefined || v === "") return fallback;
  if (!/^\d+$/.test(v)) throw new Error(`${name} must be a whole number, got "${v}"`);
  return Number(v);
}

function wei(env: Env, name: string, fallback: bigint): bigint {
  const v = env[name];
  if (v === undefined || v === "") return fallback;
  if (!/^\d+$/.test(v)) throw new Error(`${name} must be an amount in wei, got "${v}"`);
  return BigInt(v);
}

function key(env: Env, name: string, fallback: Hex): Hex {
  const v = env[name];
  if (v === undefined || v === "") return fallback;
  if (!/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error(`${name} must be a 32-byte hex private key`);
  return v as Hex;
}

/** Read the API's settings from the environment. Every demo-only value is off by default. */
export function runtimeSettings(env: Env): RuntimeSettings {
  const isDemo = env.DEMO === "1";
  const demo: DemoSettings | null = isDemo
    ? {
        network: env.DEMO_NETWORK || "Base Sepolia",
        explorer: env.DEMO_EXPLORER || "https://sepolia.basescan.org",
        limits: {
          opsPerDay: int(env, "DEMO_OPS_PER_DAY", 2000),
          ipOps: int(env, "DEMO_IP_OPS", 60),
          ipAccounts: int(env, "DEMO_IP_ACCOUNTS", 3),
          ipClaims: int(env, "DEMO_IP_CLAIMS", 4),
          senderOps: int(env, "DEMO_SENDER_OPS", 40),
        },
        lowFunds: {
          paymaster: wei(env, "DEMO_LOW_PAYMASTER_WEI", 5_000_000_000_000_000n),
          bundler: wei(env, "DEMO_LOW_BUNDLER_WEI", 2_000_000_000_000_000n),
          operator: wei(env, "DEMO_LOW_OPERATOR_WEI", 2_000_000_000_000_000n),
        },
      }
    : null;
  return {
    demo,
    bundlerKey: key(env, "BUNDLER_KEY", ANVIL_KEYS.bundler),
    relayerKey: key(env, "RELAYER_KEY", ANVIL_KEYS.relayer),
    confirmations: int(env, "CONFIRMATIONS", isDemo ? 3 : 0),
    pollMs: int(env, "POLL_MS", isDemo ? 2000 : 1000),
    logChunk: int(env, "LOG_CHUNK", isDemo ? 40_000 : 2000),
    host: env.HOST || "127.0.0.1",
    corsOrigin: env.CORS_ORIGIN || null,
  };
}

/**
 * Anvil's dev keys are public: anyone could drain or impersonate them. Refuse to run with them anywhere
 * but a local anvil (chain 31337), so a public deployment can't start with a key left unset.
 */
export function assertKeysFor(s: Pick<RuntimeSettings, "bundlerKey" | "relayerKey">, chainId: number): void {
  if (chainId === 31337) return;
  const unset = [
    s.bundlerKey === ANVIL_KEYS.bundler && "BUNDLER_KEY",
    s.relayerKey === ANVIL_KEYS.relayer && "RELAYER_KEY",
  ].filter(Boolean);
  if (unset.length)
    throw new Error(`Set ${unset.join(" and ")}: the default anvil keys are public (chain ${chainId}).`);
}
