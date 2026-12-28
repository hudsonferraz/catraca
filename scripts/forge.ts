import { contractsDir, ensureForgeStd, foundryBin } from "./lib/foundry";

ensureForgeStd();
const proc = Bun.spawn([foundryBin("forge"), ...process.argv.slice(2)], {
  cwd: contractsDir,
  stdout: "inherit",
  stderr: "inherit",
});
process.exit(await proc.exited);
