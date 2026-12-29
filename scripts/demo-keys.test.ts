import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureDemoKeys } from "./demo-keys";

describe("demo:keys", () => {
  test("creates two keys once, never overwrites, and the CLI prints only addresses", async () => {
    const dir = mkdtempSync(join(tmpdir(), "catraca-keys-"));
    const path = join(dir, ".env.demo");
    const first = ensureDemoKeys(path);
    expect(first.created).toBe(true);
    expect(first.operator).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(first.bundler).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(first.operator).not.toBe(first.bundler);
    const content = readFileSync(path, "utf8");
    expect(content).toMatch(/^OPERATOR_KEY=0x[0-9a-f]{64}$/m);
    expect(content).toMatch(/^BUNDLER_KEY=0x[0-9a-f]{64}$/m);
    if (process.platform !== "win32") expect(statSync(path).mode & 0o077).toBe(0);

    const again = ensureDemoKeys(path);
    expect(again).toEqual({ ...first, created: false });
    expect(readFileSync(path, "utf8")).toBe(content);

    const cli = Bun.spawnSync(["bun", join(import.meta.dir, "demo-keys.ts")], {
      env: { ...process.env, DEMO_ENV_PATH: path },
    });
    const out = cli.stdout.toString() + cli.stderr.toString();
    expect(cli.exitCode).toBe(0);
    expect(out).toContain(first.operator);
    expect(out).toContain(first.bundler);
    for (const k of content.match(/0x[0-9a-f]{64}/g) ?? []) {
      expect(out).not.toContain(k);
      expect(out).not.toContain(k.slice(2));
    }
  });
});
