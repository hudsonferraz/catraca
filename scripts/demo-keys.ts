/**
 * `bun run demo:keys`: create the public demo's two keys in `.env.demo` (gitignored) if it doesn't exist,
 * and print their addresses. Keys are never printed and an existing file is never overwritten.
 *
 * - operator: deploys the contracts, owns the paymaster, runs the keeper and organizes showcase events.
 * - bundler: submits sponsored operations to the EntryPoint.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

export const DEMO_ENV_PATH = process.env.DEMO_ENV_PATH ?? join(import.meta.dir, "..", ".env.demo");

/** Parse `KEY=VALUE` lines (comments and blanks ignored). */
export function readDemoEnv(path: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1] as string] = m[2] as string;
  }
  return env;
}

function demoKey(env: Record<string, string>, name: string, path: string): Hex {
  const v = env[name];
  if (!v || !/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error(`${path} has no valid ${name}`);
  return v as Hex;
}

export function demoKeys(path: string = DEMO_ENV_PATH): { operatorKey: Hex; bundlerKey: Hex } {
  const env = readDemoEnv(path);
  return { operatorKey: demoKey(env, "OPERATOR_KEY", path), bundlerKey: demoKey(env, "BUNDLER_KEY", path) };
}

export function ensureDemoKeys(path: string = DEMO_ENV_PATH): {
  created: boolean;
  operator: Address;
  bundler: Address;
} {
  let created = false;
  if (!existsSync(path)) {
    const body = [
      "# Catraca public demo keys. Never commit or share this file.",
      `OPERATOR_KEY=${generatePrivateKey()}`,
      `BUNDLER_KEY=${generatePrivateKey()}`,
      "",
    ].join("\n");
    // `wx`: fail rather than overwrite if the file appeared meanwhile; owner-only permissions.
    writeFileSync(path, body, { flag: "wx", mode: 0o600 });
    created = true;
  }
  const { operatorKey, bundlerKey } = demoKeys(path);
  return {
    created,
    operator: privateKeyToAccount(operatorKey).address,
    bundler: privateKeyToAccount(bundlerKey).address,
  };
}

if (import.meta.main) {
  const r = ensureDemoKeys();
  console.log(
    r.created ? `Created ${DEMO_ENV_PATH}` : `Using the existing ${DEMO_ENV_PATH} (left unchanged)`,
  );
  console.log(`operator (deploys, keeper, showcase organizer): ${r.operator}`);
  console.log(`bundler  (submits sponsored operations):       ${r.bundler}`);
  console.log("Next: send Base Sepolia test ETH from a faucet to both addresses (docs/deploy-demo.md),");
  console.log("then run `bun run demo:deploy`.");
}
