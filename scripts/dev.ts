/**
 * One command for the whole local stack: anvil (osaka, 1 s blocks) -> deploy -> ABIs -> API -> web.
 * Env: ANVIL_PORT (8545), API_PORT (8787), WEB_PORT (5173), DEV_NO_WEB=1 to skip Vite.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { deploy } from "../packages/shared/src/testing/chain";
import { generate } from "./gen-abis";
import { foundryBin } from "./lib/foundry";

const root = join(import.meta.dir, "..");
const anvilPort = Number(process.env.ANVIL_PORT ?? 8545);
const apiPort = Number(process.env.API_PORT ?? 8787);
const webPort = Number(process.env.WEB_PORT ?? 5173);
const rpcUrl = `http://127.0.0.1:${anvilPort}`;
const apiUrl = `http://127.0.0.1:${apiPort}`;
const deploymentsPath = process.env.DEPLOYMENTS ?? join(root, "deployments", "local.json");
const dbPath = process.env.DB_PATH ?? join(root, "data", "catraca.sqlite");

const children: ReturnType<typeof Bun.spawn>[] = [];
function shutdown(code = 0): never {
  for (const c of children) c.kill();
  process.exit(code);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

async function waitFor(url: string, init: RequestInit | undefined, label: string, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, init);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await Bun.sleep(250);
  }
  console.error(`${label} did not start at ${url}`);
  shutdown(1);
}

async function portFree(port: number): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(500) });
    return false;
  } catch {
    return true;
  }
}

for (const [name, port] of [
  ["anvil", anvilPort],
  ["API", apiPort],
] as const) {
  if (!(await portFree(port))) {
    console.error(
      `Port ${port} (${name}) is already in use. Stop the other process or set ${name === "anvil" ? "ANVIL_PORT" : "API_PORT"}.`,
    );
    process.exit(1);
  }
}

console.log(`> anvil on ${rpcUrl}`);
children.push(
  Bun.spawn(
    [
      foundryBin("anvil"),
      "--hardfork",
      "osaka",
      "--block-time",
      "1",
      "--port",
      String(anvilPort),
      "--chain-id",
      "31337",
      "--silent",
    ],
    { stdout: "inherit", stderr: "inherit" },
  ),
);
await waitFor(
  rpcUrl,
  {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
  },
  "anvil",
);

console.log("> deploying contracts");
const d = await deploy(rpcUrl, deploymentsPath);
console.log(`  events ${d.events}  marketplace ${d.marketplace}  gate ${d.gate}`);
await Bun.write(join(root, "packages", "shared", "src", "abis.ts"), generate());

// A fresh chain needs a fresh read model.
for (const suffix of ["", "-wal", "-shm"]) rmSync(dbPath + suffix, { force: true });

console.log(`> API on ${apiUrl}`);
children.push(
  Bun.spawn(["bun", join(root, "services", "api", "src", "main.ts")], {
    env: {
      ...process.env,
      PORT: String(apiPort),
      RPC_URL: rpcUrl,
      DEPLOYMENTS: deploymentsPath,
      DB_PATH: dbPath,
    },
    stdout: "inherit",
    stderr: "inherit",
  }),
);
await waitFor(`${apiUrl}/health`, undefined, "API");

if (!process.env.DEV_NO_WEB) {
  console.log(`> web on http://localhost:${webPort}`);
  children.push(
    Bun.spawn(["bun", "run", "dev", "--", "--port", String(webPort), "--strictPort"], {
      cwd: join(root, "apps", "web"),
      env: { ...process.env, VITE_API_URL: apiUrl },
      stdout: "inherit",
      stderr: "inherit",
    }),
  );
}

console.log("Catraca is running. Ctrl+C to stop.");
await Promise.race(children.map((c) => c.exited));
console.error("A process exited; shutting down.");
shutdown(1);
