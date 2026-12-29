import { describe, expect, test } from "bun:test";
import { BaseError, RpcRequestError } from "viem";
import { toActionError } from "./client";

const limited = (reason: string, message = "Demo limit reached for today. Please try again tomorrow.") =>
  new RpcRequestError({
    body: {},
    url: "https://demo/rpc",
    error: { code: -32099, message, data: { reason } },
  });

describe("demo limits from the bundler", () => {
  test("a -32099 error becomes DemoLimit with the bundler's message and reason", () => {
    const e = toActionError(limited("ip_limit", "You've reached today's demo limit on this network."));
    expect(e.code).toBe("DemoLimit");
    expect(e.message).toBe("You've reached today's demo limit on this network.");
    expect(e.args).toEqual(["ip_limit"]);
  });

  test("also when wrapped by viem's account and bundler errors", () => {
    const wrapped = new BaseError("send failed", { cause: limited("daily_budget") });
    const e = toActionError(wrapped);
    expect(e.code).toBe("DemoLimit");
    expect(e.args).toEqual(["daily_budget"]);
  });

  test("other RPC errors are not mistaken for demo limits", () => {
    const other = new RpcRequestError({ body: {}, url: "x", error: { code: -32602, message: "bad params" } });
    expect(toActionError(other).code).not.toBe("DemoLimit");
  });
});
