/**
 * `bun run demo:smoke [apiUrl] [webUrl]`: check the public demo end to end. Exits non-zero with the problems
 * found. Requests carry `x-catraca-probe: 1`, so the check doesn't count as a visitor (no showcase events are
 * created for it) and it doesn't require one either.
 */
import { existsSync, readFileSync } from "node:fs";
import { DEMO_CHAIN_ID, DEMO_DEPLOYMENTS } from "./demo-deploy";

const PROBE = { "x-catraca-probe": "1" };
/** A sleeping free host can take a minute to wake. */
const TIMEOUT_MS = 120_000;

async function get(url: string): Promise<Response> {
  return fetch(url, { headers: PROBE, signal: AbortSignal.timeout(TIMEOUT_MS) });
}

export async function smoke(o: { apiUrl: string; webUrl: string; chainId: number }): Promise<string[]> {
  const api = o.apiUrl.replace(/\/$/, "");
  const problems: string[] = [];
  try {
    const h = (await (await get(`${api}/health`)).json()) as {
      ok: boolean;
      indexedBlock: string;
      headBlock: string;
      demo?: { fundsLow: boolean; opsToday: number; opsCap: number };
    };
    if (!h.ok) {
      const why = h.demo?.fundsLow ? "funds low" : `indexed ${h.indexedBlock} of ${h.headBlock}`;
      problems.push(`health: not ok (${why})`);
    }
  } catch (e) {
    problems.push(`health: unreachable (${(e as Error).message})`);
    return problems;
  }
  try {
    const c = (await (await get(`${api}/config`)).json()) as { chainId: number; demo: unknown };
    if (!c.demo) problems.push("config: the API is not in demo mode (DEMO=1)");
    if (c.chainId !== o.chainId) problems.push(`config: chain ${c.chainId}, expected ${o.chainId}`);
  } catch (e) {
    problems.push(`config: ${(e as Error).message}`);
  }
  try {
    const r = await get(`${api}/events`);
    if (!r.ok || !Array.isArray(await r.json())) problems.push(`events: list did not load (${r.status})`);
  } catch (e) {
    problems.push(`events: ${(e as Error).message}`);
  }
  try {
    const r = await get(o.webUrl);
    const html = await r.text();
    if (!r.ok || !html.includes('id="root"')) problems.push(`web: page did not load (${r.status})`);
  } catch (e) {
    problems.push(`web: unreachable (${(e as Error).message})`);
  }
  return problems;
}

if (import.meta.main) {
  const apiUrl = process.argv[2] ?? process.env.DEMO_API_URL;
  const webUrl = process.argv[3] ?? process.env.DEMO_WEB_URL;
  if (!apiUrl || !webUrl) {
    console.error("Usage: bun run demo:smoke <apiUrl> <webUrl> (or set DEMO_API_URL and DEMO_WEB_URL)");
    process.exit(2);
  }
  const chainId = existsSync(DEMO_DEPLOYMENTS)
    ? (JSON.parse(readFileSync(DEMO_DEPLOYMENTS, "utf8")) as { chainId: number }).chainId
    : DEMO_CHAIN_ID;
  const problems = await smoke({ apiUrl, webUrl, chainId });
  if (problems.length) {
    for (const p of problems) console.error(`✗ ${p}`);
    process.exit(1);
  }
  console.log(`✓ demo ok: ${apiUrl} and ${webUrl}`);
}
