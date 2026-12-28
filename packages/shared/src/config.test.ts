import { describe, expect, test } from "bun:test";
import { parseDeployments } from "./config";

const core = {
  chainId: 31337,
  startBlock: 3,
  entryPoint: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  factory: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
  paymaster: "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0",
  usd: "0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9",
};

describe("parseDeployments", () => {
  test("loads core addresses and numbers", () => {
    const d = parseDeployments(core);
    expect(d.chainId).toBe(31337);
    expect(d.startBlock).toBe(3);
    expect(d.usd).toBe(core.usd as `0x${string}`);
  });

  test("story contracts default to zero address when absent", () => {
    expect(parseDeployments(core).events).toBe("0x0000000000000000000000000000000000000000");
  });

  test("rejects missing core address", () => {
    expect(() => parseDeployments({ ...core, factory: undefined })).toThrow(/factory/);
  });
});
