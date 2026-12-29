import { entryPointAbi } from "@catraca/shared/abis";
import { packUserOperation, type RpcUserOperation } from "@catraca/shared/account/userop";
import { ANVIL_KEYS } from "@catraca/shared/testing/chain";
import { Hono } from "hono";
import {
  type Address,
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  decodeEventLog,
  encodeFunctionData,
  type Hex,
  http,
  toHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { classifyOp, LIMIT_MESSAGES, type Limiter, type LimitReason } from "../demo/limits";

/**
 * Minimal ERC-4337 bundler for local development. Each op is validated with an `eth_call` of `handleOps`,
 * its execution is pre-simulated so reverts reach the user before any gas is spent, then it is submitted
 * immediately (one op per bundle) from anvil dev account #1.
 */
export type BundlerOptions = {
  rpcUrl: string;
  entryPoint: Address;
  submitterKey?: Hex;
  /** Public demo only: per-address, per-account and daily limits, checked before any simulation. */
  limiter?: Pick<Limiter, "check" | "take">;
  /** The demo dollar, to recognise money claims. Required with `limiter`. */
  usd?: Address;
};

/** Demo-limit refusal (contracts/demo-interfaces.md). */
export const DEMO_LIMIT_CODE = -32099;

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: Hex | { reason: LimitReason },
  ) {
    super(message);
  }
}

const GAS = {
  preVerificationGas: 60_000n,
  verificationDeployed: 500_000n,
  verificationUndeployed: 1_000_000n,
  callUndeployed: 1_500_000n,
  paymasterVerification: 120_000n,
};

export function createBundler(opts: BundlerOptions) {
  const transport = http(opts.rpcUrl);
  const client = createPublicClient({ transport });
  const submitter = privateKeyToAccount(opts.submitterKey ?? ANVIL_KEYS.bundler);
  const wallet = createWalletClient({ account: submitter, transport });
  const ops = new Map<Hex, { op: RpcUserOperation; txHash: Hex }>();
  let queue: Promise<unknown> = Promise.resolve();

  async function raw(
    method: string,
    params: unknown[],
  ): Promise<{ result?: unknown; error?: { data?: Hex } }> {
    const res = await fetch(opts.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return (await res.json()) as { result?: unknown; error?: { data?: Hex } };
  }

  async function isDeployed(sender: Address) {
    return ((await client.getCode({ address: sender })) ?? "0x") !== "0x";
  }

  /** Execution simulation: the EntryPoint calls the account with callData. Throws -32521 on revert. */
  async function simulateExecution(op: Pick<RpcUserOperation, "sender" | "callData">, gas?: boolean) {
    const r = await raw(gas ? "eth_estimateGas" : "eth_call", [
      { from: opts.entryPoint, to: op.sender, data: op.callData },
      "latest",
    ]);
    if (r.error) throw new RpcError(-32521, "execution reverted", r.error.data ?? "0x");
    return r.result as Hex;
  }

  async function simulateValidation(op: RpcUserOperation) {
    const data = encodeFunctionData({
      abi: entryPointAbi,
      functionName: "handleOps",
      args: [[packUserOperation(op)], submitter.address],
    });
    const r = await raw("eth_call", [{ from: submitter.address, to: opts.entryPoint, data }, "latest"]);
    if (!r.error) return;
    const errData = r.error.data;
    let reason = "validation failed";
    if (errData && errData !== "0x") {
      try {
        const decoded = decodeErrorResult({ abi: entryPointAbi, data: errData });
        reason = String((decoded.args as readonly unknown[] | undefined)?.[1] ?? decoded.errorName);
      } catch {
        // keep generic reason
      }
    }
    throw new RpcError(-32500, reason, errData);
  }

  async function userOpHash(op: RpcUserOperation): Promise<Hex> {
    return (await client.readContract({
      address: opts.entryPoint,
      abi: entryPointAbi,
      functionName: "getUserOpHash",
      args: [packUserOperation(op)],
    })) as Hex;
  }

  function checkEntryPoint(ep: unknown) {
    if (typeof ep !== "string" || ep.toLowerCase() !== opts.entryPoint.toLowerCase()) {
      throw new RpcError(-32602, "unsupported entry point");
    }
  }

  async function estimate(op: RpcUserOperation) {
    const deployed = await isDeployed(op.sender);
    let callGasLimit = GAS.callUndeployed;
    if (deployed) callGasLimit = (BigInt(await simulateExecution(op, true)) * 13n) / 10n + 30_000n;
    return {
      preVerificationGas: toHex(GAS.preVerificationGas),
      verificationGasLimit: toHex(deployed ? GAS.verificationDeployed : GAS.verificationUndeployed),
      callGasLimit: toHex(callGasLimit),
      paymasterVerificationGasLimit: toHex(GAS.paymasterVerification),
      paymasterPostOpGasLimit: toHex(0n),
    };
  }

  async function send(op: RpcUserOperation): Promise<Hex> {
    // Serialize submissions so the submitter nonce never races.
    const run = queue.then(async () => {
      await simulateValidation(op);
      if (await isDeployed(op.sender)) await simulateExecution(op);
      const hash = await userOpHash(op);
      const txHash = await wallet.writeContract({
        chain: null,
        address: opts.entryPoint,
        abi: entryPointAbi,
        functionName: "handleOps",
        args: [[packUserOperation(op)], submitter.address],
        gas: 8_000_000n,
      });
      ops.set(hash, { op, txHash });
      // Wait for inclusion so the next op sees updated nonces and state.
      await client.waitForTransactionReceipt({ hash: txHash, pollingInterval: 100 });
      return hash;
    });
    queue = run.catch(() => undefined);
    return run;
  }

  async function receipt(hash: Hex) {
    const entry = ops.get(hash);
    if (!entry) return null;
    const rcpt = await client.getTransactionReceipt({ hash: entry.txHash }).catch(() => null);
    if (!rcpt) return null;
    for (const log of rcpt.logs) {
      if (log.address.toLowerCase() !== opts.entryPoint.toLowerCase()) continue;
      try {
        const ev = decodeEventLog({ abi: entryPointAbi, data: log.data, topics: log.topics });
        if (ev.eventName !== "UserOperationEvent" || ev.args.userOpHash !== hash) continue;
        const a = ev.args;
        return {
          userOpHash: hash,
          entryPoint: opts.entryPoint,
          sender: a.sender,
          nonce: toHex(a.nonce),
          paymaster: a.paymaster,
          actualGasCost: toHex(a.actualGasCost),
          actualGasUsed: toHex(a.actualGasUsed),
          success: a.success,
          reason: a.success ? undefined : "execution reverted",
          logs: rcpt.logs,
          receipt: rcpt,
        };
      } catch {
        // not an EntryPoint event we know
      }
    }
    return null;
  }

  /** Throws -32099 when the demo limits refuse this op; `take` also counts it. */
  function limit(op: RpcUserOperation, ip: string, take: boolean) {
    if (!opts.limiter || !opts.usd) return;
    const kind = classifyOp(op, opts.usd);
    const reason = take ? opts.limiter.take(kind, ip) : opts.limiter.check(kind, ip);
    if (reason) throw new RpcError(DEMO_LIMIT_CODE, LIMIT_MESSAGES[reason], { reason });
  }

  const handlers: Record<string, (params: unknown[], ip: string) => Promise<unknown>> = {
    eth_chainId: async () => toHex(await client.getChainId()),
    eth_supportedEntryPoints: async () => [opts.entryPoint],
    eth_estimateUserOperationGas: async ([op, ep], ip) => {
      checkEntryPoint(ep);
      limit(op as RpcUserOperation, ip, false);
      return estimate(op as RpcUserOperation);
    },
    eth_sendUserOperation: async ([op, ep], ip) => {
      checkEntryPoint(ep);
      limit(op as RpcUserOperation, ip, true);
      return send(op as RpcUserOperation);
    },
    eth_getUserOperationReceipt: async ([hash]) => receipt(hash as Hex),
    eth_getUserOperationByHash: async ([hash]) => {
      const entry = ops.get(hash as Hex);
      if (!entry) return null;
      const rcpt = await client.getTransactionReceipt({ hash: entry.txHash }).catch(() => null);
      return {
        userOperation: entry.op,
        entryPoint: opts.entryPoint,
        transactionHash: entry.txHash,
        blockHash: rcpt?.blockHash ?? null,
        blockNumber: rcpt ? toHex(rcpt.blockNumber) : null,
      };
    },
  };

  const routes = new Hono().post("/rpc", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      id?: unknown;
      method?: string;
      params?: unknown[];
    } | null;
    const id = body?.id ?? null;
    const handler = body?.method ? handlers[body.method] : undefined;
    if (!handler) {
      return c.json({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `method not found: ${body?.method}` },
      });
    }
    try {
      const result = await handler(body?.params ?? [], clientIp(c.req.header.bind(c.req)));
      return c.json({ jsonrpc: "2.0", id, result: jsonSafe(result) });
    } catch (e) {
      if (e instanceof RpcError) {
        return c.json({ jsonrpc: "2.0", id, error: { code: e.code, message: e.message, data: e.data } });
      }
      return c.json({ jsonrpc: "2.0", id, error: { code: -32603, message: (e as Error).message } });
    }
  });

  return { routes };
}

/**
 * The visitor's network address behind the host's proxy: Cloudflare's header when present, else the
 * first `X-Forwarded-For` entry. Both can be forged by a client that reaches the host directly; the
 * per-account and daily limits still bound what that can cost.
 */
export function clientIp(header: (name: string) => string | undefined): string {
  const cf = header("cf-connecting-ip")?.trim();
  if (cf) return cf;
  return header("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

/** JSON-RPC carries bigints as hex quantities. */
function jsonSafe(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? toHex(x) : x)));
}
