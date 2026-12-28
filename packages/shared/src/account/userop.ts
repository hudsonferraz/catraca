import { type Address, concat, type Hex, numberToHex, pad, toHex } from "viem";

/** ERC-4337 v0.8 user operation as sent over JSON-RPC (hex quantities). */
export type RpcUserOperation = {
  sender: Address;
  nonce: Hex;
  factory?: Address | null;
  factoryData?: Hex | null;
  callData: Hex;
  callGasLimit: Hex;
  verificationGasLimit: Hex;
  preVerificationGas: Hex;
  maxFeePerGas: Hex;
  maxPriorityFeePerGas: Hex;
  paymaster?: Address | null;
  paymasterVerificationGasLimit?: Hex | null;
  paymasterPostOpGasLimit?: Hex | null;
  paymasterData?: Hex | null;
  signature: Hex;
};

/** EntryPoint `PackedUserOperation` tuple. */
export type PackedUserOperation = {
  sender: Address;
  nonce: bigint;
  initCode: Hex;
  callData: Hex;
  accountGasLimits: Hex;
  preVerificationGas: bigint;
  gasFees: Hex;
  paymasterAndData: Hex;
  signature: Hex;
};

const u128 = (v: Hex | null | undefined) => pad(numberToHex(BigInt(v ?? "0x0")), { size: 16 });

export function packUserOperation(op: RpcUserOperation): PackedUserOperation {
  return {
    sender: op.sender,
    nonce: BigInt(op.nonce),
    initCode: op.factory ? concat([op.factory, op.factoryData ?? "0x"]) : "0x",
    callData: op.callData,
    accountGasLimits: concat([u128(op.verificationGasLimit), u128(op.callGasLimit)]),
    preVerificationGas: BigInt(op.preVerificationGas),
    gasFees: concat([u128(op.maxPriorityFeePerGas), u128(op.maxFeePerGas)]),
    paymasterAndData: op.paymaster
      ? concat([
          op.paymaster,
          u128(op.paymasterVerificationGasLimit),
          u128(op.paymasterPostOpGasLimit),
          op.paymasterData ?? "0x",
        ])
      : "0x",
    signature: op.signature,
  };
}

export const hexQ = (v: bigint | number) => toHex(v);
