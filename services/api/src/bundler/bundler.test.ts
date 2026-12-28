import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { catracaAccountFactoryAbi, entryPointAbi, mockUsdAbi } from "@catraca/shared/abis";
import { hexQ, packUserOperation, type RpcUserOperation } from "@catraca/shared/account/userop";
import { type Chain, startChain } from "@catraca/shared/testing/chain";
import { SoftPasskey } from "@catraca/shared/testing/soft-passkey";
import { encodeWebAuthnAuth } from "@catraca/shared/webauthn";
import { Hono } from "hono";
import {
  type Address,
  createPublicClient,
  encodeAbiParameters,
  encodeFunctionData,
  type Hex,
  hexToBytes,
  http,
  toFunctionSelector,
} from "viem";
import { createBundler } from "./bundler";

const BATCH_MODE = `0x01${"00".repeat(31)}` as Hex;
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

function batch(calls: { to: Address; data: Hex }[]): Hex {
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
    [calls.map((c) => ({ target: c.to, value: 0n, callData: c.data }))],
  );
  return encodeFunctionData({ abi: executeAbi, functionName: "execute", args: [BATCH_MODE, executionData] });
}

describe("bundler JSON-RPC", () => {
  let chain: Chain;
  let app: Hono;
  let client: ReturnType<typeof createPublicClient>;
  let id = 0;

  async function rpc(method: string, params: unknown[] = []) {
    const res = await app.request("/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    return (await res.json()) as { result?: any; error?: { code: number; message: string; data?: Hex } };
  }

  async function signedOp(key: SoftPasskey, callData: Hex, fixedGas = false): Promise<RpcUserOperation> {
    const d = chain.deployments;
    const sender = (await client.readContract({
      address: d.factory,
      abi: catracaAccountFactoryAbi,
      functionName: "getAddress",
      args: [key.publicKey.x, key.publicKey.y],
    })) as Address;
    const deployed = ((await client.getCode({ address: sender })) ?? "0x") !== "0x";
    const nonce = (await client.readContract({
      address: d.entryPoint,
      abi: entryPointAbi,
      functionName: "getNonce",
      args: [sender, 0n],
    })) as bigint;
    const partial = {
      sender,
      nonce: hexQ(nonce),
      factory: deployed ? null : d.factory,
      factoryData: deployed
        ? null
        : encodeFunctionData({
            abi: catracaAccountFactoryAbi,
            functionName: "createAccount",
            args: [key.publicKey.x, key.publicKey.y],
          }),
      callData,
      maxFeePerGas: hexQ(3_000_000_000n),
      maxPriorityFeePerGas: hexQ(1_000_000_000n),
      paymaster: d.paymaster,
      paymasterData: "0x" as Hex,
      signature: `0x${"00".repeat(320)}` as Hex,
    };
    const gas = fixedGas
      ? {
          preVerificationGas: hexQ(60_000n),
          verificationGasLimit: hexQ(500_000n),
          callGasLimit: hexQ(500_000n),
          paymasterVerificationGasLimit: hexQ(120_000n),
          paymasterPostOpGasLimit: hexQ(0n),
        }
      : (await rpc("eth_estimateUserOperationGas", [partial, d.entryPoint])).result;
    expect(gas).toBeDefined();
    const op: RpcUserOperation = { ...partial, ...gas };
    const hash = (await client.readContract({
      address: d.entryPoint,
      abi: entryPointAbi,
      functionName: "getUserOpHash",
      args: [packUserOperation(op)],
    })) as Hex;
    return { ...op, signature: encodeWebAuthnAuth(key.sign(hexToBytes(hash))) };
  }

  beforeAll(async () => {
    chain = await startChain();
    client = createPublicClient({ transport: http(chain.rpcUrl) });
    app = new Hono();
    app.route("/", createBundler({ rpcUrl: chain.rpcUrl, entryPoint: chain.deployments.entryPoint }).routes);
  });
  afterAll(async () => {
    await chain?.stop();
  });

  test("eth_chainId and eth_supportedEntryPoints", async () => {
    expect((await rpc("eth_chainId")).result).toBe("0x7a69");
    expect((await rpc("eth_supportedEntryPoints")).result).toEqual([chain.deployments.entryPoint]);
  });

  test("unknown method returns JSON-RPC error -32601", async () => {
    expect((await rpc("eth_nope")).error?.code).toBe(-32601);
  });

  test("sends a sponsored op that deploys a passkey account and claims the faucet", async () => {
    const key = new SoftPasskey(1001n);
    const d = chain.deployments;
    const op = await signedOp(
      key,
      batch([{ to: d.usd, data: encodeFunctionData({ abi: mockUsdAbi, functionName: "faucet" }) }]),
    );
    const sent = await rpc("eth_sendUserOperation", [op, d.entryPoint]);
    expect(sent.error).toBeUndefined();
    const hash = sent.result as Hex;
    let receipt: any = null;
    for (let i = 0; i < 50 && !receipt; i++) {
      receipt = (await rpc("eth_getUserOperationReceipt", [hash])).result;
      if (!receipt) await Bun.sleep(100);
    }
    expect(receipt.success).toBe(true);
    expect(receipt.userOpHash).toBe(hash);
    expect(receipt.sender.toLowerCase()).toBe(op.sender.toLowerCase());
    expect(receipt.paymaster.toLowerCase()).toBe(d.paymaster.toLowerCase());
    const bal = await client.readContract({
      address: d.usd,
      abi: mockUsdAbi,
      functionName: "balanceOf",
      args: [op.sender],
    });
    expect(bal).toBe(500_000_000n);
    expect((await client.getBalance({ address: op.sender })) === 0n).toBe(true);

    const byHash = (await rpc("eth_getUserOperationByHash", [hash])).result;
    expect(byHash.userOperation.sender).toBe(op.sender);
  });

  test("rejects an op signed by the wrong passkey with AA24", async () => {
    const owner = new SoftPasskey(2002n);
    const d = chain.deployments;
    const op = await signedOp(
      owner,
      batch([{ to: d.usd, data: encodeFunctionData({ abi: mockUsdAbi, functionName: "faucet" }) }]),
    );
    const forged = { ...op, signature: encodeWebAuthnAuth(new SoftPasskey(9n).sign(new Uint8Array(32))) };
    const sent = await rpc("eth_sendUserOperation", [forged, d.entryPoint]);
    expect(sent.error?.code).toBe(-32500);
    expect(sent.error?.message).toContain("AA24");
  });

  test("surfaces an execution revert before submitting (faucet over the daily cap)", async () => {
    const key = new SoftPasskey(3003n);
    const d = chain.deployments;
    const faucet = { to: d.usd, data: encodeFunctionData({ abi: mockUsdAbi, functionName: "faucet" }) };
    const first = await signedOp(key, batch([faucet, faucet]));
    const r1 = await rpc("eth_sendUserOperation", [first, d.entryPoint]);
    expect(r1.error).toBeUndefined();
    await waitMined(r1.result);
    const limit = toFunctionSelector("FaucetLimit()");
    const est = await rpc("eth_estimateUserOperationGas", [
      { ...first, nonce: hexQ(1n), factory: null, callData: batch([faucet]) },
      d.entryPoint,
    ]);
    expect(est.error?.code).toBe(-32521);
    expect(est.error?.data?.slice(0, 10)).toBe(limit);
    const second = await signedOp(key, batch([faucet]), true);
    const r2 = await rpc("eth_sendUserOperation", [second, d.entryPoint]);
    expect(r2.error?.code).toBe(-32521);
    expect(r2.error?.data?.slice(0, 10)).toBe(limit);
  });

  async function waitMined(hash: Hex) {
    for (let i = 0; i < 50; i++) {
      if ((await rpc("eth_getUserOperationReceipt", [hash])).result) return;
      await Bun.sleep(100);
    }
    throw new Error("op not mined");
  }
});
