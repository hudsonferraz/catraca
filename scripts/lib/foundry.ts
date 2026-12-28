import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const exe = process.platform === "win32" ? ".exe" : "";

/** Resolve a Foundry binary: PATH first, then the default foundryup install folder. */
export function foundryBin(name: "forge" | "anvil" | "cast"): string {
  const onPath = Bun.which(name);
  if (onPath) return onPath;
  const fallback = join(homedir(), ".foundry", "bin", `${name}${exe}`);
  if (existsSync(fallback)) return fallback;
  throw new Error(
    `${name} not found. Install Foundry (https://book.getfoundry.sh/getting-started/installation).`,
  );
}

export const contractsDir = join(import.meta.dir, "..", "..", "contracts");

/** forge-std is not committed; fetch it on first use. */
export function ensureForgeStd(): void {
  if (existsSync(join(contractsDir, "lib", "forge-std", "src", "Test.sol"))) return;
  const r = Bun.spawnSync([foundryBin("forge"), "install", "foundry-rs/forge-std@v1.18.0", "--no-git"], {
    cwd: contractsDir,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (r.exitCode !== 0) throw new Error("forge install forge-std failed");
}
