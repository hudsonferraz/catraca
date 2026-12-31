import { afterAll, describe, expect, test } from "bun:test";
import { createPublicClient, type PublicClient } from "viem";
import { publicRpcUrl, rawRpc, rpcTransport, rpcUrls } from "./rpc";

type Reply = { status?: number; body: string };

/** A fake JSON-RPC endpoint that records the methods it was asked and answers with `reply`. */
function endpoint(reply: (method: string) => Reply) {
  const calls: string[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const { method } = (await req.json()) as { method: string };
      calls.push(method);
      const r = reply(method);
      return new Response(r.body, {
        status: r.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}`, calls };
}
const servers: ReturnType<typeof Bun.serve>[] = [];
afterAll(() => {
  for (const s of servers) s.stop(true);
});

const ok = (result: unknown): Reply => ({ body: JSON.stringify({ jsonrpc: "2.0", id: 1, result }) });
const rpcError = (code: number, message: string, data?: string): Reply => ({
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code, message, data } }),
});
const tooMany: Reply = { status: 429, body: '{"error":"Request exceeds defined limit"}' };
const challenge: Reply = { status: 403, body: "<!DOCTYPE html><title>Just a moment...</title>" };

describe("rpcUrls", () => {
  test("splits a comma-separated list, trimming blanks", () => {
    expect(rpcUrls(" https://a.example , https://b.example,, ")).toEqual([
      "https://a.example",
      "https://b.example",
    ]);
  });
  test("a single URL stays a single URL", () => {
    expect(rpcUrls("http://127.0.0.1:8545")).toEqual(["http://127.0.0.1:8545"]);
  });
  test("refuses an empty list", () => {
    expect(() => rpcUrls(" , ")).toThrow(/RPC_URL/);
  });
  test("browsers get the first endpoint unless PUBLIC_RPC_URL is set", () => {
    expect(publicRpcUrl("https://a.example,https://b.example")).toBe("https://a.example");
    expect(publicRpcUrl("https://a.example,https://b.example", "https://pub.example")).toBe(
      "https://pub.example",
    );
  });
});

describe("rpcTransport", () => {
  test("moves a refused request (429, Cloudflare 403) to the next endpoint", async () => {
    const limited = endpoint(() => tooMany);
    const blocked = endpoint(() => challenge);
    const good = endpoint(() => ok("0x2a"));
    const client = createPublicClient({
      transport: rpcTransport(`${limited.url},${blocked.url},${good.url}`, { retryCount: 0 }),
    }) as PublicClient;
    expect(await client.getBlockNumber({ cacheTime: 0 })).toBe(42n);
    expect(limited.calls).toContain("eth_blockNumber");
    expect(blocked.calls).toContain("eth_blockNumber");
    expect(good.calls).toContain("eth_blockNumber");
  });

  test("moves a range-too-large log query to the next endpoint", async () => {
    const small = endpoint(() => rpcError(-32614, "eth_getLogs is limited to a 200 range"));
    const big = endpoint(() => ok([]));
    const client = createPublicClient({
      transport: rpcTransport(`${small.url},${big.url}`, { retryCount: 0 }),
    });
    expect(await client.getLogs({ fromBlock: 1n, toBlock: 40_000n })).toEqual([]);
    expect(big.calls).toEqual(["eth_getLogs"]);
  });

  test("a revert is an answer: it is not retried on the next endpoint", async () => {
    const first = endpoint(() => rpcError(3, "execution reverted", "0x08c379a0"));
    const second = endpoint(() => ok("0x"));
    const client = createPublicClient({
      transport: rpcTransport(`${first.url},${second.url}`, { retryCount: 0 }),
    });
    await expect(
      client.call({ to: "0x0000000000000000000000000000000000000001", data: "0x" }),
    ).rejects.toThrow(/revert/i);
    expect(second.calls).toEqual([]);
  });
});

describe("rawRpc", () => {
  test("skips refused endpoints and returns the first real answer", async () => {
    const limited = endpoint(() => tooMany);
    const good = endpoint(() => ok("0xbeef"));
    expect(await rawRpc(`${limited.url},${good.url}`, "eth_call", [])).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: "0xbeef",
    });
  });

  test("returns a revert with its data from the first endpoint, without trying others", async () => {
    const first = endpoint(() => rpcError(3, "execution reverted", "0x1234"));
    const second = endpoint(() => ok("0x"));
    const r = await rawRpc(`${first.url},${second.url}`, "eth_call", []);
    expect(r.error?.data).toBe("0x1234");
    expect(second.calls).toEqual([]);
  });

  test("a revert without a reason (-32000 'execution reverted') is also an answer", async () => {
    const first = endpoint(() => rpcError(-32000, "execution reverted"));
    const second = endpoint(() => ok("0x"));
    const r = await rawRpc(`${first.url},${second.url}`, "eth_call", []);
    expect(r.error?.message).toBe("execution reverted");
    expect(second.calls).toEqual([]);
  });

  test("throws when every endpoint refuses, instead of reporting a revert", async () => {
    const a = endpoint(() => tooMany);
    const b = endpoint(() => challenge);
    await expect(rawRpc(`${a.url},${b.url}`, "eth_call", [])).rejects.toThrow(/endpoint/i);
  });
});
