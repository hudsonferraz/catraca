import { describe, expect, test } from "bun:test";
import { p256 } from "@noble/curves/nist.js";
import { bytesToHex, type Hex, toBytes } from "viem";
import {
  decodeWebAuthnAuth,
  derToRS,
  encodeWebAuthnAuth,
  fromAssertion,
  P256_N,
  type WebAuthnAuth,
} from "./webauthn";

const sample: WebAuthnAuth = {
  r: `0x${"11".repeat(32)}`,
  s: `0x${"22".repeat(32)}`,
  challengeIndex: 23n,
  typeIndex: 1n,
  authenticatorData: `0x${"aa".repeat(37)}`,
  clientDataJSON: '{"type":"webauthn.get","challenge":"abc","origin":"http://localhost:5173"}',
};

describe("WebAuthnAuth ABI encoding", () => {
  test("round-trips", () => {
    expect(decodeWebAuthnAuth(encodeWebAuthnAuth(sample))).toEqual(sample);
  });

  test("is the flat tuple OZ WebAuthn.tryDecodeAuth reads (authenticatorData offset at word 4 = 0xc0)", () => {
    const hex = encodeWebAuthnAuth(sample);
    const word4 = BigInt(`0x${hex.slice(2 + 64 * 4, 2 + 64 * 5)}`);
    expect(word4).toBe(0xc0n);
  });
});

describe("browser assertion conversion", () => {
  test("DER signature to low-s (r, s)", () => {
    const sk = p256.utils.randomSecretKey();
    const msg = new Uint8Array(32).fill(7);
    const compact = p256.sign(msg, sk, { prehash: false, lowS: false });
    const sig = p256.Signature.fromBytes(compact, "compact");
    const der = sig.toBytes("der");
    const { r, s } = derToRS(der);
    expect(BigInt(r)).toBe(sig.r);
    expect(BigInt(s) <= P256_N / 2n).toBe(true);
    expect(BigInt(s) === sig.s || BigInt(s) === P256_N - sig.s).toBe(true);
  });

  test("fromAssertion finds type and challenge indexes", () => {
    const clientDataJSON = '{"type":"webauthn.get","challenge":"q1w2","origin":"http://localhost:5173"}';
    const sk = p256.utils.randomSecretKey();
    const der = p256.Signature.fromBytes(
      p256.sign(new Uint8Array(32), sk, { prehash: false }),
      "compact",
    ).toBytes("der");
    const auth = fromAssertion({
      authenticatorData: new Uint8Array(37),
      clientDataJSON: new TextEncoder().encode(clientDataJSON),
      signature: der,
    });
    expect(auth.typeIndex).toBe(1n);
    expect(auth.challengeIndex).toBe(23n);
    expect(auth.clientDataJSON).toBe(clientDataJSON);
    expect(auth.authenticatorData).toBe(bytesToHex(new Uint8Array(37)) as Hex);
    expect(toBytes(auth.r).length).toBe(32);
  });
});
