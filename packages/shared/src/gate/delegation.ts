import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { type Address, encodeAbiParameters, type Hex, hexToBytes, keccak256 } from "viem";
import { base64url, type WebAuthnAuth } from "../webauthn";

/** A device-bound P-256 key the passkey authorized for one event, until `expiresAt` (the event end). */
export type Delegation = {
  account: Address;
  eventId: string;
  deviceKey: { x: Hex; y: Hex };
  expiresAt: number;
  webauthn: {
    authenticatorData: Hex;
    clientDataJSON: string;
    challengeIndex: number;
    typeIndex: number;
    r: Hex;
    s: Hex;
  };
};

export type DelegationInput = {
  chainId: number;
  account: Address;
  eventId: bigint;
  deviceKey: { x: Hex; y: Hex };
  expiresAt: number;
};

export function delegationHash(d: DelegationInput): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "string" },
        { type: "uint256" },
        { type: "address" },
        { type: "uint64" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint64" },
      ],
      [
        "CATRACA_GATE_DELEGATION_V1",
        BigInt(d.chainId),
        d.account,
        d.eventId,
        d.deviceKey.x,
        d.deviceKey.y,
        BigInt(d.expiresAt),
      ],
    ),
  );
}

/** One passkey prompt: the passkey signs the delegation hash as its WebAuthn challenge. */
export async function signDelegation(
  d: DelegationInput,
  passkeySign: (challenge: Uint8Array) => WebAuthnAuth | Promise<WebAuthnAuth>,
): Promise<Delegation> {
  const a = await passkeySign(hexToBytes(delegationHash(d)));
  return {
    account: d.account,
    eventId: d.eventId.toString(),
    deviceKey: d.deviceKey,
    expiresAt: d.expiresAt,
    webauthn: {
      authenticatorData: a.authenticatorData,
      clientDataJSON: a.clientDataJSON,
      challengeIndex: Number(a.challengeIndex),
      typeIndex: Number(a.typeIndex),
      r: a.r,
      s: a.s,
    },
  };
}

/** Off-chain mirror of OZ WebAuthn.verify (type, challenge, UP+UV flags, P-256 signature). */
export function verifyWebAuthn(challenge: Uint8Array, w: Delegation["webauthn"], qx: Hex, qy: Hex): boolean {
  try {
    const json = w.clientDataJSON;
    if (json.slice(w.typeIndex, w.typeIndex + 21) !== '"type":"webauthn.get"') return false;
    const expected = `"challenge":"${base64url(challenge)}"`;
    if (json.slice(w.challengeIndex, w.challengeIndex + expected.length) !== expected) return false;
    const authData = hexToBytes(w.authenticatorData);
    if (authData.length < 37) return false;
    const flags = authData[32] as number;
    if ((flags & 0x01) === 0 || (flags & 0x04) === 0) return false;
    const digest = sha256(new Uint8Array([...authData, ...sha256(new TextEncoder().encode(json))]));
    const sig = new Uint8Array([...hexToBytes(w.r), ...hexToBytes(w.s)]);
    const pub = new Uint8Array([4, ...hexToBytes(qx), ...hexToBytes(qy)]);
    return p256.verify(sig, digest, pub, { prehash: false, lowS: false });
  } catch {
    return false;
  }
}

export function verifyDelegation(
  d: Delegation,
  passkey: { qx: Hex; qy: Hex },
  chainId: number,
  now: number,
): boolean {
  if (d.expiresAt < now) return false;
  const hash = delegationHash({
    chainId,
    account: d.account,
    eventId: BigInt(d.eventId),
    deviceKey: d.deviceKey,
    expiresAt: d.expiresAt,
  });
  return verifyWebAuthn(hexToBytes(hash), d.webauthn, passkey.qx, passkey.qy);
}
