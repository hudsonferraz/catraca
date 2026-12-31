import { fallback, type HttpTransportConfig, http, type Transport } from "viem";

/**
 * Chain endpoints for the API (FR-023). `RPC_URL` holds one URL or a comma-separated list tried in
 * order: free keyless endpoints refuse shared hosts unpredictably (a Cloudflare 403, a 429 on sends,
 * a small log range), so a refused request moves on to the next endpoint.
 */
export function rpcUrls(value: string): string[] {
  const urls = value
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  if (urls.length === 0) throw new Error("RPC_URL must name at least one endpoint");
  return urls;
}

/** The endpoint browsers use: `PUBLIC_RPC_URL`, else the first API endpoint. */
export function publicRpcUrl(rpcUrl: string, explicit?: string): string {
  return explicit?.trim() || (rpcUrls(rpcUrl)[0] as string);
}

/**
 * A viem transport over the list. viem's fallback moves to the next endpoint on any failure except
 * deterministic answers (reverts, rejections), which is the rule FR-023 asks for. One URL is a
 * plain http transport, so local development is unchanged.
 */
export function rpcTransport(value: string, config?: HttpTransportConfig): Transport {
  const urls = rpcUrls(value);
  if (urls.length === 1) return http(urls[0] as string, config);
  return fallback(urls.map((u) => http(u, config)));
}

export type RawRpcResponse = {
  jsonrpc?: string;
  id?: number;
  result?: unknown;
  error?: { code?: number; message?: string; data?: `0x${string}` };
};

/** A contract revert: an answer from the chain, the same on every endpoint. */
function isRevert(error: NonNullable<RawRpcResponse["error"]>): boolean {
  return error.code === 3 || /revert/i.test(error.message ?? "");
}

/**
 * One JSON-RPC request with the raw response body, for callers that need revert data from
 * `eth_call`. Tries the endpoints in order and returns the first result or revert; throws if every
 * endpoint refused, so a refusal is never mistaken for a revert.
 */
export async function rawRpc(value: string, method: string, params: unknown[]): Promise<RawRpcResponse> {
  const failures: string[] = [];
  for (const url of rpcUrls(value)) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (!res.ok) {
        failures.push(`${url}: HTTP ${res.status}`);
        continue;
      }
      const body = (await res.json()) as RawRpcResponse;
      if (!body.error || isRevert(body.error)) return body;
      failures.push(`${url}: ${body.error.message ?? "error"}`);
    } catch (e) {
      failures.push(`${url}: ${(e as Error).message}`);
    }
  }
  throw new Error(`No RPC endpoint answered ${method} (${failures.join("; ")})`);
}
