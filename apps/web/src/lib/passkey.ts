import type { PasskeySigner } from "@catraca/shared/account/client";
import { base64url, fromAssertion, fromBase64url } from "@catraca/shared/webauthn";
import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, type Hex, hexToBytes } from "viem";

/** What we keep about the passkey on this device. The private key never leaves the authenticator. */
export type StoredPasskey = { credentialId: string; x: Hex; y: Hex; name: string };

const KEY = "catraca.passkey";

export function loadPasskey(): StoredPasskey | null {
  const raw = localStorage.getItem(KEY);
  return raw ? (JSON.parse(raw) as StoredPasskey) : null;
}

export function savePasskey(p: StoredPasskey) {
  localStorage.setItem(KEY, JSON.stringify(p));
}

export function forgetPasskey() {
  localStorage.removeItem(KEY);
}

const rpId = () => location.hostname;

function random(n: number) {
  return crypto.getRandomValues(new Uint8Array(n));
}

/** Create a new passkey (P-256, user verification required). */
export async function createPasskey(name: string): Promise<StoredPasskey> {
  const cred = (await navigator.credentials.create({
    publicKey: {
      rp: { name: "Catraca", id: rpId() },
      user: { id: random(16), name, displayName: name },
      challenge: random(32),
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
      timeout: 120_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("Passkey creation was cancelled.");
  const response = cred.response as AuthenticatorAttestationResponse;
  const spki = new Uint8Array(response.getPublicKey() ?? new ArrayBuffer(0));
  // P-256 SPKI ends with the uncompressed point 04 || x || y.
  const point = spki.slice(spki.length - 65);
  if (point[0] !== 4) throw new Error("Unsupported passkey type.");
  const stored = {
    credentialId: base64url(new Uint8Array(cred.rawId)),
    x: bytesToHex(point.slice(1, 33)),
    y: bytesToHex(point.slice(33, 65)),
    name,
  };
  savePasskey(stored);
  return stored;
}

async function getAssertion(challenge: Uint8Array, credentialId?: string) {
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: new Uint8Array(challenge),
      rpId: rpId(),
      userVerification: "required",
      allowCredentials: credentialId
        ? [{ type: "public-key", id: new Uint8Array(fromBase64url(credentialId)) }]
        : [],
      timeout: 120_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("Passkey request was cancelled.");
  const r = cred.response as AuthenticatorAssertionResponse;
  return {
    rawId: new Uint8Array(cred.rawId),
    auth: fromAssertion({
      authenticatorData: new Uint8Array(r.authenticatorData),
      clientDataJSON: new Uint8Array(r.clientDataJSON),
      signature: new Uint8Array(r.signature),
    }),
  };
}

/**
 * Sign in with an existing (for example synced) passkey on a device that has no local record. WebAuthn does not
 * return the public key on sign-in, so both ECDSA recovery candidates are returned; the caller picks the one whose
 * account exists.
 */
export async function discoverPasskey(): Promise<{ credentialId: string; candidates: { x: Hex; y: Hex }[] }> {
  const { rawId, auth } = await getAssertion(random(32));
  const authData = hexToBytes(auth.authenticatorData);
  const digest = sha256(
    new Uint8Array([...authData, ...sha256(new TextEncoder().encode(auth.clientDataJSON))]),
  );
  const compact = new Uint8Array([...hexToBytes(auth.r), ...hexToBytes(auth.s)]);
  const candidates: { x: Hex; y: Hex }[] = [];
  for (const bit of [0, 1]) {
    try {
      const pub = p256.Signature.fromBytes(compact, "compact")
        .addRecoveryBit(bit)
        .recoverPublicKey(digest)
        .toBytes(false);
      candidates.push({ x: bytesToHex(pub.slice(1, 33)), y: bytesToHex(pub.slice(33, 65)) });
    } catch {
      // invalid candidate
    }
  }
  return { credentialId: base64url(rawId), candidates };
}

export function browserSigner(p: StoredPasskey): PasskeySigner {
  return {
    publicKey: { x: p.x, y: p.y },
    sign: async (challenge) => (await getAssertion(challenge, p.credentialId)).auth,
  };
}
