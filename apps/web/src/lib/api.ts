import type { PublicConfig } from "@catraca/shared/config";
import { useQuery } from "@tanstack/react-query";
import { apiTracker } from "./service-state";

export const API_URL: string = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8787";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  const track = apiTracker.start();
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    });
  } catch {
    track.fail();
    throw new ApiError(0, "unavailable", "The service is unavailable right now. Please try again.");
  }
  // A sleeping free host answers 502/503 while it starts; anything else means the API is up.
  if (res.status === 502 || res.status === 503 || res.status === 504) track.fail();
  else track.ok();
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error ?? "error", body.message ?? "Something went wrong.");
  return body as T;
}

const CONFIG_CACHE = "catraca.config";

/** Runtime config (addresses, URLs). Cached in localStorage so offline screens still know the contracts. */
export function useConfig() {
  return useQuery({
    queryKey: ["config"],
    queryFn: async () => {
      try {
        const c = await api<PublicConfig>("/config");
        localStorage.setItem(CONFIG_CACHE, JSON.stringify(c));
        return c;
      } catch (e) {
        const cached = localStorage.getItem(CONFIG_CACHE);
        if (cached) return JSON.parse(cached) as PublicConfig;
        throw e;
      }
    },
    staleTime: 60_000,
    // A free API host can take a minute to wake up: keep trying instead of giving up.
    retry: true,
    retryDelay: (n) => Math.min(1_000 * 2 ** n, 10_000),
  });
}

/** Poll interval for live data (FR-029: <= 10 s staleness). */
export const POLL_MS = 3_000;
