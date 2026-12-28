import type { GateSnapshot } from "@catraca/shared/gate";
import { get, set } from "idb-keyval";
import type { Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";

/** Scanner-local data, kept in IndexedDB so the gate keeps working offline and across reloads. */
export type ScannerData = {
  snapshot: GateSnapshot;
  /** chain time minus wall-clock time when the snapshot was taken. */
  chainOffset: number;
  used: [string, number][];
  seen: string[];
  pending: { tokenId: string; time: number }[];
};

export async function getScannerKey(): Promise<Hex> {
  let k = (await get("catraca.scanner.key")) as Hex | undefined;
  if (!k) {
    k = generatePrivateKey();
    await set("catraca.scanner.key", k);
  }
  return k;
}

export const loadData = async (eventId: string) =>
  (await get(`catraca.scanner.${eventId}`)) as ScannerData | undefined;
export const saveData = (eventId: string, d: ScannerData) => set(`catraca.scanner.${eventId}`, d);
export const lastEvent = async () => (await get("catraca.scanner.lastEvent")) as string | undefined;
export const saveLastEvent = (id: string) => set("catraca.scanner.lastEvent", id);
