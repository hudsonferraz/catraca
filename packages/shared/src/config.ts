import type { Address } from "viem";

/** Addresses written by contracts/script/Deploy.s.sol. Later stories add contracts; they stay optional here. */
export type Deployments = {
  chainId: number;
  startBlock: number;
  entryPoint: Address;
  factory: Address;
  paymaster: Address;
  usd: Address;
  ticket: Address;
  events: Address;
  marketplace: Address;
  gate: Address;
};

/** Public runtime config served by GET /config and consumed by the web app. */
export type PublicConfig = {
  chainId: number;
  rpcUrl: string;
  bundlerUrl: string;
  apiUrl: string;
  contracts: Omit<Deployments, "chainId" | "startBlock">;
  /** Set on the public demo only (test network, short settlement); `null` locally. */
  demo: DemoInfo | null;
};

export type DemoInfo = { network: string; explorer: string; settlementSeconds: number };

const REQUIRED = ["entryPoint", "factory", "paymaster", "usd"] as const;
const STORY = ["ticket", "events", "marketplace", "gate"] as const;
const ZERO = "0x0000000000000000000000000000000000000000";
const isAddress = (v: unknown) => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);

export function parseDeployments(raw: unknown): Deployments {
  if (!raw || typeof raw !== "object") throw new Error("deployments: not an object");
  const o = raw as Record<string, unknown>;
  for (const k of REQUIRED) {
    if (!isAddress(o[k])) throw new Error(`deployments: missing address "${k}"`);
  }
  // Story contracts default to the zero address so a partial (foundation-only) deploy still loads.
  const story = Object.fromEntries(STORY.map((k) => [k, isAddress(o[k]) ? o[k] : ZERO]));
  return {
    ...(o as Omit<Deployments, "chainId" | "startBlock">),
    ...story,
    chainId: Number(o.chainId),
    startBlock: Number(o.startBlock ?? 0),
  };
}

export async function loadDeployments(path: string): Promise<Deployments> {
  return parseDeployments(await Bun.file(path).json());
}
