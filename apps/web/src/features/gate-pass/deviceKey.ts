import type { DeviceKey } from "@catraca/shared/gate";
import { get, set } from "idb-keyval";
import { bytesToHex } from "viem";

const KEY = "catraca.deviceKey";

/**
 * This device's gate key: a non-extractable WebCrypto P-256 key kept in IndexedDB. It never leaves the device,
 * and the passkey authorizes it once per event, so the 30-second codes need no prompt.
 */
export async function getDeviceKey(): Promise<DeviceKey> {
  let pair = (await get(KEY)) as CryptoKeyPair | undefined;
  if (!pair) {
    pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    await set(KEY, pair);
  }
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const privateKey = pair.privateKey;
  return {
    publicKey: { x: bytesToHex(raw.slice(1, 33)), y: bytesToHex(raw.slice(33, 65)) },
    sign: async (message) =>
      new Uint8Array(
        await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, new Uint8Array(message)),
      ),
  };
}
