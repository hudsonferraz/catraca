import { describe, expect, test } from "bun:test";

// Anvil's public, well-known development keys may appear in local tooling.
const ALLOWED_KEYS = new Set([
  "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
]);

function trackedFiles(): string[] {
  const r = Bun.spawnSync(["git", "ls-files", "-co", "--exclude-standard"], { cwd: `${import.meta.dir}/..` });
  return r.stdout.toString().split("\n").filter(Boolean);
}

describe("repository hygiene", () => {
  const files = trackedFiles();

  test("no .env files are committed", () => {
    expect(files.filter((f) => /(^|\/)\.env(\..+)?$/.test(f) && !f.endsWith(".env.example"))).toEqual([]);
  });

  test("no private keys or mnemonics next to secret-looking names", async () => {
    const offenders: string[] = [];
    for (const f of files) {
      if (/\.(png|jpg|ico|lockb|woff2?)$/.test(f) || f.endsWith("bun.lock")) continue;
      const text = await Bun.file(`${import.meta.dir}/../${f}`)
        .text()
        .catch(() => "");
      for (const line of text.split("\n")) {
        if (!/(private|secret|mnemonic)/i.test(line)) continue;
        for (const m of line.matchAll(/0x([0-9a-fA-F]{64})\b/g)) {
          if (!ALLOWED_KEYS.has(m[1]!.toLowerCase())) offenders.push(`${f}: ${line.trim().slice(0, 80)}`);
        }
        if (
          /\b(\w+ ){11,23}\w+\b/.test(line) &&
          /mnemonic\s*[:=]/i.test(line) &&
          !/test test test/.test(line)
        ) {
          offenders.push(`${f}: mnemonic`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
