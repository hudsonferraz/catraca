import { p256 } from "@noble/curves/nist.js";
import { bytesToHex, decodeAbiParameters, encodeAbiParameters, type Hex, numberToHex } from "viem";

/** Mirrors OpenZeppelin `WebAuthn.WebAuthnAuth`. */
export type WebAuthnAuth = {
  r: Hex;
  s: Hex;
  challengeIndex: bigint;
  typeIndex: bigint;
  authenticatorData: Hex;
  clientDataJSON: string;
};

export const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

const PARAMS = [
  { type: "bytes32", name: "r" },
  { type: "bytes32", name: "s" },
  { type: "uint256", name: "challengeIndex" },
  { type: "uint256", name: "typeIndex" },
  { type: "bytes", name: "authenticatorData" },
  { type: "string", name: "clientDataJSON" },
] as const;

/**
 * Flat tuple encoding (no leading offset word). This is the account signature format:
 * OZ `WebAuthn.tryDecodeAuth` reads the struct head directly from the calldata bytes.
 */
export function encodeWebAuthnAuth(a: WebAuthnAuth): Hex {
  return encodeAbiParameters(PARAMS, [
    a.r,
    a.s,
    a.challengeIndex,
    a.typeIndex,
    a.authenticatorData,
    a.clientDataJSON,
  ]);
}

export function decodeWebAuthnAuth(data: Hex): WebAuthnAuth {
  const [r, s, challengeIndex, typeIndex, authenticatorData, clientDataJSON] = decodeAbiParameters(
    PARAMS,
    data,
  );
  return { r, s, challengeIndex, typeIndex, authenticatorData, clientDataJSON };
}

/** DER ECDSA signature (what browsers return) to 32-byte (r, s) with low-s normalization. */
export function derToRS(der: Uint8Array): { r: Hex; s: Hex } {
  const sig = p256.Signature.fromBytes(der, "der");
  const s = sig.s > P256_N / 2n ? P256_N - sig.s : sig.s;
  return { r: numberToHex(sig.r, { size: 32 }), s: numberToHex(s, { size: 32 }) };
}

/** Convert raw assertion bytes (AuthenticatorAssertionResponse fields) to the on-chain struct. */
export function fromAssertion(a: {
  authenticatorData: Uint8Array;
  clientDataJSON: Uint8Array;
  signature: Uint8Array;
}): WebAuthnAuth {
  const clientDataJSON = new TextDecoder().decode(a.clientDataJSON);
  const typeIndex = clientDataJSON.indexOf('"type":"webauthn.get"');
  const challengeIndex = clientDataJSON.indexOf('"challenge":"');
  if (typeIndex < 0 || challengeIndex < 0) throw new Error("Unexpected WebAuthn client data");
  return {
    ...derToRS(a.signature),
    challengeIndex: BigInt(challengeIndex),
    typeIndex: BigInt(typeIndex),
    authenticatorData: bytesToHex(a.authenticatorData),
    clientDataJSON,
  };
}

/** WebAuthn challenges are base64url without padding. */
export function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64url(text: string): Uint8Array {
  const b64 = text
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(text.length / 4) * 4, "=");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
