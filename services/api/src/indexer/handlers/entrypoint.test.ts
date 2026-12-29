import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Chain, startChain } from "@catraca/shared/testing/chain";
import { type Scenario, scenario } from "@catraca/shared/testing/scenario";
import { opsToday } from "../../demo/status";
import { createTestApp, type TestApp } from "../../testing";
import { entryPointHandler } from "./entrypoint";

describe("sponsored operations", () => {
  let chain: Chain;
  let t: TestApp;
  let s: Scenario;
  let server: { url: string; stop: () => void };

  beforeAll(async () => {
    chain = await startChain();
    t = await createTestApp(chain);
    server = t.serve();
    s = scenario({ rpcUrl: chain.rpcUrl, bundlerUrl: `${server.url}/rpc`, deployments: chain.deployments });
  }, 60_000);
  afterAll(async () => {
    server?.stop();
    await chain?.stop();
  });

  test("UserOperationEvent logs of our paymaster land in sponsored_ops; opsToday counts only today's", async () => {
    const a = await s.account(41n);
    await a.send(s.actions.becomeOrganizer(s.d));
    await t.sync();
    const rows = t.db.query("SELECT * FROM sponsored_ops").all() as {
      sender: string;
      paymaster: string;
      success: number;
      block_time: number;
    }[];
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const mine = rows.filter((r) => r.sender === a.address.toLowerCase());
    expect(mine.length).toBeGreaterThanOrEqual(1);
    expect(
      mine.every((r) => r.paymaster === chain.deployments.paymaster.toLowerCase() && r.success === 1),
    ).toBe(true);

    const latest = Math.max(...rows.map((r) => r.block_time));
    const nowMs = latest * 1000;
    const today = opsToday(t.db, nowMs);
    expect(today).toBe(rows.filter((r) => r.block_time >= Math.floor(nowMs / 86_400_000) * 86_400).length);
    t.db.run(
      "INSERT INTO sponsored_ops (user_op_hash, sender, paymaster, success, actual_gas_cost, block_time) VALUES ('0xold', '0x1', '0x2', 1, '0', ?)",
      [Math.floor(nowMs / 86_400_000) * 86_400 - 1],
    );
    expect(opsToday(t.db, nowMs)).toBe(today);
  }, 60_000);

  test("filters by our paymaster, on the log query and in the handler", () => {
    const h = entryPointHandler(chain.deployments.entryPoint, chain.deployments.paymaster);
    expect(h.topics?.[3]).toBe(`0x${chain.deployments.paymaster.slice(2).toLowerCase().padStart(64, "0")}`);
    const before = (t.db.query("SELECT COUNT(*) AS n FROM sponsored_ops").get() as { n: number }).n;
    h.onLog(t.db, {
      eventName: "UserOperationEvent",
      args: {
        userOpHash: "0xforeign",
        sender: "0x00000000000000000000000000000000000000f1",
        paymaster: "0x00000000000000000000000000000000000000f2",
        success: true,
        actualGasCost: 1n,
      },
      address: chain.deployments.entryPoint,
      blockNumber: 1n,
      transactionHash: "0x00",
      logIndex: 0,
      timestamp: 1,
    });
    expect((t.db.query("SELECT COUNT(*) AS n FROM sponsored_ops").get() as { n: number }).n).toBe(before);
  });
});
