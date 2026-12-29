import { describe, expect, test } from "bun:test";
import { ANVIL_KEYS } from "@catraca/shared/testing/chain";
import { assertKeysFor, runtimeSettings } from "./settings";

const KEY = `0x${"11".repeat(32)}` as const;

describe("runtime settings from the environment", () => {
  test("local defaults: no demo, anvil keys, no confirmations, 1 s polling, any origin", () => {
    const s = runtimeSettings({});
    expect(s.demo).toBeNull();
    expect(s.bundlerKey).toBe(ANVIL_KEYS.bundler);
    expect(s.relayerKey).toBe(ANVIL_KEYS.relayer);
    expect(s.confirmations).toBe(0);
    expect(s.pollMs).toBe(1000);
    expect(s.logChunk).toBe(2000);
    expect(s.host).toBe("127.0.0.1");
    expect(s.corsOrigin).toBeNull();
  });

  test("DEMO=1 turns on the demo with its default limits", () => {
    const s = runtimeSettings({ DEMO: "1" });
    expect(s.demo).toMatchObject({
      network: "Base Sepolia",
      explorer: "https://sepolia.basescan.org",
      limits: { opsPerDay: 2000, ipOps: 60, ipAccounts: 3, ipClaims: 4, senderOps: 40 },
    });
    expect(s.confirmations).toBe(3);
    expect(s.pollMs).toBe(2000);
    expect(s.logChunk).toBe(40_000);
    // Sized for a 0.01 ETH paymaster deposit at Base Sepolia gas prices.
    expect(s.demo?.lowFunds).toEqual({
      paymaster: 2_000_000_000_000_000n,
      bundler: 500_000_000_000_000n,
      operator: 500_000_000_000_000n,
    });
  });

  test("every value can be overridden", () => {
    const s = runtimeSettings({
      DEMO: "1",
      DEMO_NETWORK: "Test Net",
      DEMO_OPS_PER_DAY: "5",
      DEMO_IP_OPS: "2",
      CONFIRMATIONS: "0",
      POLL_MS: "250",
      BUNDLER_KEY: KEY,
      RELAYER_KEY: KEY,
      CORS_ORIGIN: "https://example.github.io",
    });
    expect(s.demo?.network).toBe("Test Net");
    expect(s.demo?.limits.opsPerDay).toBe(5);
    expect(s.demo?.limits.ipOps).toBe(2);
    expect(s.confirmations).toBe(0);
    expect(s.pollMs).toBe(250);
    expect(s.bundlerKey).toBe(KEY);
    expect(s.relayerKey).toBe(KEY);
    expect(s.corsOrigin).toBe("https://example.github.io");
  });

  test("rejects a malformed key or number instead of silently using a default", () => {
    expect(() => runtimeSettings({ BUNDLER_KEY: "0x1234" })).toThrow(/BUNDLER_KEY/);
    expect(() => runtimeSettings({ DEMO: "1", DEMO_IP_OPS: "lots" })).toThrow(/DEMO_IP_OPS/);
  });

  test("the public anvil keys are refused on any chain but anvil's", () => {
    expect(() => assertKeysFor(runtimeSettings({ DEMO: "1" }), 31337)).not.toThrow();
    expect(() => assertKeysFor(runtimeSettings({ DEMO: "1" }), 84532)).toThrow(/BUNDLER_KEY.*RELAYER_KEY/);
    const k = `0x${"11".repeat(32)}`;
    expect(() => assertKeysFor(runtimeSettings({ BUNDLER_KEY: k }), 84532)).toThrow(/RELAYER_KEY/);
    expect(() =>
      assertKeysFor(runtimeSettings({ BUNDLER_KEY: k, RELAYER_KEY: `0x${"22".repeat(32)}` }), 84532),
    ).not.toThrow();
  });
});
