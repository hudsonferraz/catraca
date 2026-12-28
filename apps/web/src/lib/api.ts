import type { PublicConfig } from "@catraca/shared/config";
import { useQuery } from "@tanstack/react-query";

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
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    });
  } catch {
    throw new ApiError(0, "unavailable", "The service is unavailable right now. Please try again.");
  }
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
  });
}

/** Poll interval for live data (FR-029: <= 10 s staleness). */
export const POLL_MS = 3_000;
