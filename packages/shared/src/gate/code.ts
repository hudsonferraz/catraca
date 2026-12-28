import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { type Address, bytesToHex, getAddress, type Hex, hexToBytes, numberToBytes } from "viem";
import { base64url, fromBase64url, P256_N } from "../webauthn";
import type { Delegation } from "./delegation";

export const WINDOW_SECONDS = 30;
export const CODE_PREFIX = "CTX1.";
const VERSION = 1;

export const windowOf = (unixSeconds: number) => BigInt(Math.floor(unixSeconds / WINDOW_SECONDS));

/** A device key that signs with ECDSA P-256 over SHA-256(message), returning 64-byte r||s. */
export type DeviceKey = { publicKey: { x: Hex; y: Hex }; sign: (message: Uint8Array) => Promise<Uint8Array> };

/** Software device key for tests and seeding (browsers use a non-extractable WebCrypto key). */
export class SoftDeviceKey implements DeviceKey {
  readonly secretKey: Uint8Array;
  readonly publicKey: { x: Hex; y: Hex };
  constructor(seed: bigint) {
    this.secretKey = numberToBytes((seed % (P256_N - 1n)) + 1n, { size: 32 });
    const pub = p256.getPublicKey(this.secretKey, false);
    this.publicKey = { x: bytesToHex(pub.slice(1, 33)), y: bytesToHex(pub.slice(33, 65)) };
  }
  async sign(message: Uint8Array): Promise<Uint8Array> {
    return p256.sign(sha256(message), this.secretKey, { prehash: false, lowS: false });
  }
}

export type GateCode = {
  eventId: bigint;
  tokenId: bigint;
  window: bigint;
  account: Address;
  /** The signing device key (sent compressed); the scanner looks up its delegation. */
  device: { x: Hex; y: Hex };
  r: Hex;
  s: Hex;
  delegation?: Delegation;
};

export function compressKey(k: { x: Hex; y: Hex }): Uint8Array {
  return p256.Point.fromBytes(new Uint8Array([4, ...hexToBytes(k.x), ...hexToBytes(k.y)])).toBytes(true);
}

export function decompressKey(b: Uint8Array): { x: Hex; y: Hex } {
  const u = p256.Point.fromBytes(b).toBytes(false);
  return { x: bytesToHex(u.slice(1, 33)), y: bytesToHex(u.slice(33, 65)) };
}

const be = (v: bigint, size: number) => numberToBytes(v, { size });

/** Fixed-width big-endian preimage; the device key signs SHA-256 of it. */
export function codePreimage(
  chainId: number,
  eventId: bigint,
  tokenId: bigint,
  window: bigint,
  account: Address,
): Uint8Array {
  return new Uint8Array([
    ...new TextEncoder().encode("CATRACA_GATE_CODE_V1"),
    ...be(BigInt(chainId), 32),
    ...be(eventId, 8),
    ...be(tokenId, 32),
    ...be(window, 8),
    ...hexToBytes(account),
  ]);
}

export async function buildCode(p: {
  chainId: number;
  eventId: bigint;
  tokenId: bigint;
  account: Address;
  now: number;
  device: DeviceKey;
  delegation?: Delegation;
}): Promise<GateCode> {
  const window = windowOf(p.now);
  const sig = await p.device.sign(codePreimage(p.chainId, p.eventId, p.tokenId, window, p.account));
  const code: GateCode = {
    eventId: p.eventId,
    tokenId: p.tokenId,
    window,
    account: getAddress(p.account),
    device: p.device.publicKey,
    r: bytesToHex(sig.slice(0, 32)),
    s: bytesToHex(sig.slice(32, 64)),
  };
  if (p.delegation) code.delegation = p.delegation;
  return code;
}

const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];

function encodeDelegation(d: Delegation): number[] {
  const authData = hexToBytes(d.webauthn.authenticatorData);
  const client = new TextEncoder().encode(d.webauthn.clientDataJSON);
  return [
    ...hexToBytes(d.deviceKey.x),
    ...hexToBytes(d.deviceKey.y),
    ...be(BigInt(d.expiresAt), 8),
    ...hexToBytes(d.webauthn.r),
    ...hexToBytes(d.webauthn.s),
    ...u16(d.webauthn.challengeIndex),
    ...u16(d.webauthn.typeIndex),
    ...u16(authData.length),
    ...authData,
    ...u16(client.length),
    ...client,
  ];
}

export function encodeCode(c: GateCode): string {
  const bytes = new Uint8Array([
    VERSION,
    ...be(c.eventId, 8),
    ...be(c.tokenId, 32),
    ...be(c.window, 8),
    ...hexToBytes(c.account),
    ...compressKey(c.device),
    ...hexToBytes(c.r),
    ...hexToBytes(c.s),
    c.delegation ? 1 : 0,
    ...(c.delegation ? encodeDelegation(c.delegation) : []),
  ]);
  return CODE_PREFIX + base64url(bytes);
}

class Reader {
  private i = 0;
  constructor(private readonly b: Uint8Array) {}
  take(n: number): Uint8Array {
    if (this.i + n > this.b.length) throw new Error("truncated");
    const out = this.b.slice(this.i, this.i + n);
    this.i += n;
    return out;
  }
  uint(n: number): bigint {
    return BigInt(bytesToHex(this.take(n)));
  }
  done() {
    if (this.i !== this.b.length) throw new Error("trailing bytes");
  }
}

export function decodeCode(text: string): GateCode {
  if (!text.startsWith(CODE_PREFIX)) throw new Error("not a Catraca code");
  const r = new Reader(fromBase64url(text.slice(CODE_PREFIX.length).trim()));
  if (Number(r.uint(1)) !== VERSION) throw new Error("unsupported version");
  const eventId = r.uint(8);
  const tokenId = r.uint(32);
  const window = r.uint(8);
  const account = getAddress(bytesToHex(r.take(20)));
  const device = decompressKey(r.take(33));
  const sr = bytesToHex(r.take(32));
  const ss = bytesToHex(r.take(32));
  const code: GateCode = { eventId, tokenId, window, account, device, r: sr, s: ss };
  if (Number(r.uint(1)) === 1) {
    const x = bytesToHex(r.take(32));
    const y = bytesToHex(r.take(32));
    const expiresAt = Number(r.uint(8));
    const wr = bytesToHex(r.take(32));
    const ws = bytesToHex(r.take(32));
    const challengeIndex = Number(r.uint(2));
    const typeIndex = Number(r.uint(2));
    const authenticatorData = bytesToHex(r.take(Number(r.uint(2))));
    const clientDataJSON = new TextDecoder().decode(r.take(Number(r.uint(2))));
    code.delegation = {
      account,
      eventId: eventId.toString(),
      deviceKey: { x, y },
      expiresAt,
      webauthn: { authenticatorData, clientDataJSON, challengeIndex, typeIndex, r: wr, s: ws },
    };
  }
  r.done();
  return code;
}

export function verifyDeviceSignature(chainId: number, c: GateCode): boolean {
  const device = c.device;
  try {
    const digest = sha256(codePreimage(chainId, c.eventId, c.tokenId, c.window, c.account));
    const sig = new Uint8Array([...hexToBytes(c.r), ...hexToBytes(c.s)]);
    const pub = new Uint8Array([4, ...hexToBytes(device.x), ...hexToBytes(device.y)]);
    return p256.verify(sig, digest, pub, { prehash: false, lowS: false });
  } catch {
    return false;
  }
}
