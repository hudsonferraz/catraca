import type { Address, Hex } from "viem";

/** Message a scanner signs (EIP-191) to fetch a snapshot; fresh for 5 minutes. */
export const snapshotMessage = (eventId: bigint | string | number, ts: number) =>
  `catraca-snapshot:${eventId}:${ts}`;
export const SNAPSHOT_FRESHNESS = 300;

export function admissionsTypedData(p: {
  chainId: number;
  gate: Address;
  eventId: bigint;
  tokenIds: bigint[];
  times: bigint[];
  nonce: bigint;
}) {
  return {
    domain: { name: "CatracaGate", version: "1", chainId: p.chainId, verifyingContract: p.gate },
    types: {
      Admissions: [
        { name: "eventId", type: "uint64" },
        { name: "tokenIds", type: "uint256[]" },
        { name: "times", type: "uint64[]" },
        { name: "nonce", type: "uint256" },
      ],
    },
    primaryType: "Admissions" as const,
    message: { eventId: p.eventId, tokenIds: p.tokenIds, times: p.times, nonce: p.nonce },
  };
}

export type AdmissionsBatch = {
  eventId: string;
  tokenIds: string[];
  times: number[];
  nonce: string;
  sig: Hex;
};
