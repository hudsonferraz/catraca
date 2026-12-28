import { HttpError } from "../http";

export function addressParam(v: string | undefined): string {
  if (!v || !/^0x[0-9a-fA-F]{40}$/.test(v))
    throw new HttpError(400, "bad_address", "Not a valid account address.");
  return v.toLowerCase();
}

export function idParam(v: string | undefined): number {
  if (!v || !/^\d{1,18}$/.test(v)) throw new HttpError(400, "bad_id", "Not a valid id.");
  return Number(v);
}
