import {
  type Address,
  createPublicClient,
  defineChain,
  encodeAbiParameters,
  encodeFunctionData,
  type Hex,
  hexToBytes,
  http,
  type PublicClient,
} from "viem";
import {
  createBundlerClient,
  entryPoint08Abi,
  getUserOperationHash,
  toSmartAccount,
} from "viem/account-abstraction";
import { catracaAccountFactoryAbi } from "../abis";
import type { Deployments } from "../config";
import { decodeCatracaError, friendlyMessage } from "../errors";
import { encodeWebAuthnAuth, type WebAuthnAuth } from "../webauthn";

/** A passkey: its public key and a way to get a WebAuthn assertion over a challenge. */
export type PasskeySigner = {
  publicKey: { x: Hex; y: Hex };
  sign: (challenge: Uint8Array) => WebAuthnAuth | Promise<WebAuthnAuth>;
};

export type Call = { to: Address; data: Hex; value?: bigint };

/** A user-facing failure: `code` is the contract error name (or Unavailable / Failed). */
export class CatracaActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly args: readonly unknown[] = [],
  ) {
    super(message);
    this.name = "CatracaActionError";
  }
}

const BATCH_MODE: Hex = `0x01${"00".repeat(31)}`;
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

export function encodeBatch(calls: readonly Call[]): Hex {
  const executionData = encodeAbiParameters(
    [
      {
        type: "tuple[]",
        components: [
          { name: "target", type: "address" },
          { name: "value", type: "uint256" },
          { name: "callData", type: "bytes" },
        ],
      },
    ],
    [calls.map((c) => ({ target: c.to, value: c.value ?? 0n, callData: c.data }))],
  );
  return encodeFunctionData({ abi: executeAbi, functionName: "execute", args: [BATCH_MODE, executionData] });
}

/** Valid-shaped placeholder signature for gas estimation (never verified). */
const STUB_SIGNATURE = encodeWebAuthnAuth({
  r: `0x${"11".repeat(32)}`,
  s: `0x${"11".repeat(32)}`,
  challengeIndex: 23n,
  typeIndex: 1n,
  authenticatorData: `0x${"00".repeat(37)}`,
  clientDataJSON: `{"type":"webauthn.get","challenge":"${"A".repeat(43)}","origin":"http://localhost:5173","crossOrigin":false}`,
});

function findRevertData(e: unknown): Hex | undefined {
  let cur: unknown = e;
  for (let i = 0; i < 10 && cur; i++) {
    const o = cur as { data?: unknown; cause?: unknown; details?: unknown };
    if (typeof o.data === "string" && o.data.startsWith("0x")) return o.data as Hex;
    if (o.data && typeof (o.data as { data?: unknown }).data === "string")
      return (o.data as { data: Hex }).data;
    cur = o.cause;
  }
  return undefined;
}

function isNetworkError(e: unknown): boolean {
  let cur: unknown = e;
  for (let i = 0; i < 10 && cur; i++) {
    const o = cur as { name?: string; message?: string; cause?: unknown };
    if (
      o.name === "HttpRequestError" ||
      o.name === "TimeoutError" ||
      /fetch failed|Unable to connect|ECONNREFUSED/i.test(o.message ?? "")
    )
      return true;
    cur = o.cause;
  }
  return false;
}

/** JSON-RPC code the public demo's bundler uses for its abuse limits (see services/api/src/demo/limits.ts). */
export const DEMO_LIMIT_CODE = -32099;

/** Find a demo-limit error anywhere in a viem error chain. */
function findDemoLimit(e: unknown): { message: string; reason: string } | null {
  for (
    let cur = e as
        | { code?: unknown; data?: unknown; shortMessage?: unknown; details?: unknown; cause?: unknown }
        | undefined,
      i = 0;
    cur && i < 10;
    cur = cur.cause as typeof cur, i++
  ) {
    if (cur.code === DEMO_LIMIT_CODE) {
      const reason = (cur.data as { reason?: unknown } | undefined)?.reason;
      const message = typeof cur.details === "string" ? cur.details : String(cur.shortMessage ?? "");
      return { message, reason: typeof reason === "string" ? reason : "limit" };
    }
  }
  return null;
}

export function toActionError(e: unknown): CatracaActionError {
  if (e instanceof CatracaActionError) return e;
  const limit = findDemoLimit(e);
  if (limit) {
    return new CatracaActionError(
      "DemoLimit",
      limit.message || "The demo's limit for today has been reached. Please try again tomorrow.",
      [limit.reason],
    );
  }
  const decoded = decodeCatracaError(findRevertData(e));
  if (decoded) return new CatracaActionError(decoded.name, friendlyMessage(decoded.name), decoded.args);
  if (isNetworkError(e)) {
    return new CatracaActionError(
      "Unavailable",
      "The service is unavailable right now. Nothing changed - please try again.",
    );
  }
  return new CatracaActionError("Failed", "That did not go through. Nothing changed - please try again.");
}

export type CatracaClientOptions = {
  rpcUrl: string;
  bundlerUrl: string;
  deployments: Pick<Deployments, "entryPoint" | "factory" | "paymaster" | "chainId">;
  signer: PasskeySigner;
};

/** Gasless passkey smart account: every action is one sponsored, batched user operation. */
export async function createCatracaClient(opts: CatracaClientOptions) {
  const { deployments: d, signer } = opts;
  const chain = defineChain({
    id: d.chainId,
    name: "Catraca local",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [opts.rpcUrl] } },
  });
  const publicClient = createPublicClient({ chain, transport: http(opts.rpcUrl) }) as PublicClient;
  const address = (await publicClient.readContract({
    address: d.factory,
    abi: catracaAccountFactoryAbi,
    functionName: "getAddress",
    args: [signer.publicKey.x, signer.publicKey.y],
  })) as Address;
  const entryPoint = { abi: entryPoint08Abi, address: d.entryPoint, version: "0.8" as const };

  const isDeployed = async () => ((await publicClient.getCode({ address })) ?? "0x") !== "0x";

  const account = await toSmartAccount({
    client: publicClient,
    entryPoint,
    getAddress: async () => address,
    encodeCalls: async (calls) =>
      encodeBatch(calls.map((c) => ({ to: c.to, data: c.data ?? "0x", value: c.value }))),
    getFactoryArgs: async () =>
      (await isDeployed())
        ? { factory: undefined, factoryData: undefined }
        : {
            factory: d.factory,
            factoryData: encodeFunctionData({
              abi: catracaAccountFactoryAbi,
              functionName: "createAccount",
              args: [signer.publicKey.x, signer.publicKey.y],
            }),
          },
    getStubSignature: async () => STUB_SIGNATURE,
    signMessage: async () => {
      throw new Error("not supported");
    },
    signTypedData: async () => {
      throw new Error("not supported");
    },
    signUserOperation: async (op) => {
      const hash = getUserOperationHash({
        chainId: op.chainId ?? d.chainId,
        entryPointAddress: d.entryPoint,
        entryPointVersion: "0.8",
        userOperation: { ...op, sender: address },
      });
      return encodeWebAuthnAuth(await signer.sign(hexToBytes(hash)));
    },
  });

  const paymasterFields = {
    paymaster: d.paymaster,
    paymasterData: "0x" as Hex,
    paymasterVerificationGasLimit: 120_000n,
    paymasterPostOpGasLimit: 0n,
  };
  const bundler = createBundlerClient({
    account,
    client: publicClient,
    transport: http(opts.bundlerUrl, { retryCount: 0 }),
    paymaster: {
      getPaymasterStubData: async () => paymasterFields,
      getPaymasterData: async () => paymasterFields,
    },
    userOperation: {
      estimateFeesPerGas: async () => {
        const block = await publicClient.getBlock();
        const base = block.baseFeePerGas ?? 1_000_000_000n;
        return { maxFeePerGas: base * 2n + 1_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n };
      },
    },
  });

  /** Send calls as one sponsored op and wait for inclusion. Throws CatracaActionError. */
  async function send(calls: readonly Call[]) {
    try {
      const hash = await bundler.sendUserOperation({
        calls: calls.map((c) => ({ ...c, value: c.value ?? 0n })),
      });
      const receipt = await bundler.waitForUserOperationReceipt({
        hash,
        pollingInterval: 250,
        timeout: 60_000,
      });
      if (!receipt.success)
        throw new CatracaActionError("Failed", "That did not go through. Please try again.");
      return { userOpHash: hash, txHash: receipt.receipt.transactionHash, success: true };
    } catch (e) {
      if (process.env.CATRACA_DEBUG) console.error(e);
      throw toActionError(e);
    }
  }

  return { address, publicClient, isDeployed, send };
}

export type CatracaClient = Awaited<ReturnType<typeof createCatracaClient>>;
