import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, type Hex, numberToBytes } from "viem";
import { base64url, P256_N, type WebAuthnAuth } from "../webauthn";

const RP_ID = "localhost";
const ORIGIN = "http://localhost:5173";

/**
 * Software passkey for tests and seeding: a P-256 key that produces WebAuthn assertions exactly like a
 * platform authenticator with user verification (flags UP|UV), so accounts verify them on-chain.
 */
export class SoftPasskey {
  readonly secretKey: Uint8Array;
  readonly publicKey: { x: Hex; y: Hex };

  constructor(seed?: bigint) {
    this.secretKey =
      seed === undefined
        ? p256.utils.randomSecretKey()
        : numberToBytes((seed % (P256_N - 1n)) + 1n, { size: 32 });
    const pub = p256.getPublicKey(this.secretKey, false);
    this.publicKey = { x: bytesToHex(pub.slice(1, 33)), y: bytesToHex(pub.slice(33, 65)) };
  }

  sign(challenge: Uint8Array): WebAuthnAuth {
    const authData = new Uint8Array([...sha256(new TextEncoder().encode(RP_ID)), 0x05, 0, 0, 0, 0]);
    const clientDataJSON = `{"type":"webauthn.get","challenge":"${base64url(challenge)}","origin":"${ORIGIN}","crossOrigin":false}`;
    const digest = sha256(new Uint8Array([...authData, ...sha256(new TextEncoder().encode(clientDataJSON))]));
    const sig = p256.sign(digest, this.secretKey, { prehash: false, lowS: true });
    return {
      r: bytesToHex(sig.slice(0, 32)),
      s: bytesToHex(sig.slice(32, 64)),
      challengeIndex: 23n,
      typeIndex: 1n,
      authenticatorData: bytesToHex(authData),
      clientDataJSON,
    };
  }
}
