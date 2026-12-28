import { describe, expect, test } from "bun:test";
import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { hexToBytes } from "viem";
import { base64url } from "../webauthn";
import { SoftPasskey } from "./soft-passkey";

describe("SoftPasskey", () => {
  test("is deterministic from a seed", () => {
    expect(new SoftPasskey(5n).publicKey).toEqual(new SoftPasskey(5n).publicKey);
  });

  test("assertion embeds the challenge and verifies over authData || sha256(clientData)", () => {
    const key = new SoftPasskey(42n);
    const challenge = new Uint8Array(32).fill(9);
    const auth = key.sign(challenge);
    const client = JSON.parse(auth.clientDataJSON);
    expect(client.type).toBe("webauthn.get");
    expect(client.challenge).toBe(base64url(challenge));
    const authData = hexToBytes(auth.authenticatorData);
    expect(authData[32]! & 0x05).toBe(0x05); // UP | UV
    const digest = sha256(
      new Uint8Array([...authData, ...sha256(new TextEncoder().encode(auth.clientDataJSON))]),
    );
    const sig = new Uint8Array([...hexToBytes(auth.r), ...hexToBytes(auth.s)]);
    const pub = new Uint8Array([4, ...hexToBytes(key.publicKey.x), ...hexToBytes(key.publicKey.y)]);
    expect(p256.verify(sig, digest, pub, { prehash: false })).toBe(true);
  });
});
