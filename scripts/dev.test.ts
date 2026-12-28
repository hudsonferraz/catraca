import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Kill the orchestrator and everything it started (Windows does not forward kill to children). */
function killTree(proc: ReturnType<typeof Bun.spawn>) {
  if (process.platform === "win32") Bun.spawnSync(["taskkill", "/T", "/F", "/PID", String(proc.pid)]);
  else proc.kill("SIGTERM");
}

test("bun run dev boots anvil, deploys and serves a healthy API", async () => {
  const anvilPort = 30_000 + Math.floor(Math.random() * 5_000);
  const apiPort = anvilPort + 5_000;
  const deployments = join(import.meta.dir, "..", "deployments", `dev-test-${anvilPort}.json`);
  const dbPath = join(tmpdir(), `catraca-dev-test-${anvilPort}.sqlite`);
  const proc = Bun.spawn(["bun", join(import.meta.dir, "dev.ts")], {
    env: {
      ...process.env,
      ANVIL_PORT: String(anvilPort),
      API_PORT: String(apiPort),
      DEV_NO_WEB: "1",
      DEPLOYMENTS: deployments,
      DB_PATH: dbPath,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  try {
    let health: { ok?: boolean; chainId?: number } = {};
    for (let i = 0; i < 240 && !health.ok; i++) {
      await Bun.sleep(500);
      health = await fetch(`http://127.0.0.1:${apiPort}/health`)
        .then((r) => r.json())
        .catch(() => ({}));
    }
    expect(health.ok).toBe(true);
    expect(health.chainId).toBe(31337);
    const config = await fetch(`http://127.0.0.1:${apiPort}/config`).then((r) => r.json());
    expect(config.contracts.factory).toMatch(/^0x[0-9a-fA-F]{40}$/);
  } finally {
    killTree(proc);
    await proc.exited;
    rmSync(deployments, { force: true });
    for (const s of ["", "-wal", "-shm"]) {
      // The killed API may hold the WAL briefly on Windows.
      for (let i = 0; i < 20; i++) {
        try {
          rmSync(dbPath + s, { force: true });
          break;
        } catch {
          await Bun.sleep(250);
        }
      }
    }
  }
}, 180_000);
