/**
 * Fill a running local stack with demo data: one organizer, six fans (software passkeys), three events
 * with primary sales and resales, and one cancelled event that refunds its holders.
 *
 *   bun run seed            (after `bun run dev`; env RPC_URL, API_URL, DEPLOYMENTS)
 *
 * Re-running on the same chain does nothing: the organizer's events are detected and kept.
 * Note: creating events moves local chain time forward a minute each, so sales open immediately.
 */
import { join } from "node:path";
import { tokenIdOf } from "../packages/shared/src/actions";
import { type Deployments, loadDeployments } from "../packages/shared/src/config";
import { parseUsd } from "../packages/shared/src/money";
import { scenario } from "../packages/shared/src/testing/scenario";

const ORGANIZER_SEED = 9_000n;
const FAN_SEEDS = [9_001n, 9_002n, 9_003n, 9_004n, 9_005n, 9_006n];

export type SeedResult = {
  organizer: string;
  fans: string[];
  events: { id: string; name: string; sold: number; resales: number; cancelled: boolean }[];
  skipped: boolean;
};

export async function seedDemo(opts: {
  rpcUrl: string;
  apiUrl: string;
  deployments: Deployments;
}): Promise<SeedResult> {
  const s = scenario({
    rpcUrl: opts.rpcUrl,
    bundlerUrl: `${opts.apiUrl}/rpc`,
    deployments: opts.deployments,
  });
  const existing = await fetch(`${opts.apiUrl}/health`).then((r) => r.ok);
  if (!existing) throw new Error(`The API at ${opts.apiUrl} is not running. Start it with \`bun run dev\`.`);

  const orgClient = await s.account(ORGANIZER_SEED, false);
  const mine = (await fetch(`${opts.apiUrl}/organizer/${orgClient.address}/events`).then((r) =>
    r.json(),
  )) as {
    id: string;
    name: string;
    sold: number;
    cancelled: boolean;
  }[];
  if (mine.length > 0) {
    const fans = await Promise.all(FAN_SEEDS.map((k) => s.account(k, false)));
    return {
      organizer: orgClient.address,
      fans: fans.map((f) => f.address),
      events: mine.map((e) => ({ id: e.id, name: e.name, sold: e.sold, resales: 0, cancelled: e.cancelled })),
      skipped: true,
    };
  }

  const org = await s.organizer(ORGANIZER_SEED);
  type Fan = Awaited<ReturnType<typeof s.account>>;
  const fans: Fan[] = [];
  for (const seed of FAN_SEEDS) fans.push(await s.account(seed)); // $1,000 demo money each
  const [f0, f1, f2, f3, f4, f5] = fans as [Fan, Fan, Fan, Fan, Fan, Fan];
  const { actions, d } = s;
  const events: SeedResult["events"] = [];

  // 1. A busy show with an active resale market.
  const indie = await s.createEvent(org, {
    name: "Neon Garden Live",
    venue: "Galpão das Artes, São Paulo",
    supply: 120,
    faceValue: parseUsd("60"),
    markupCapBps: 1500,
    resaleFeeBps: 500,
    limitPerAccount: 4,
  });
  const sales: [typeof f0, number][] = [
    [f0, 4],
    [f1, 3],
    [f2, 2],
    [f3, 2],
    [f4, 1],
  ];
  for (const [fan, n] of sales) await fan.send(actions.buyTickets(d, indie.id, n, indie.cfg.faceValue));
  // fan 0 holds serials 1-4, fan 1 holds 5-7. Three listings, two resold.
  await f0.send(actions.list(d, tokenIdOf(indie.id, 1n), parseUsd("69")));
  await f0.send(actions.list(d, tokenIdOf(indie.id, 2n), parseUsd("65")));
  await f1.send(actions.list(d, tokenIdOf(indie.id, 5n), parseUsd("62.50")));
  await f5.send(actions.buyListing(d, tokenIdOf(indie.id, 1n), parseUsd("69")));
  await f4.send(actions.buyListing(d, tokenIdOf(indie.id, 5n), parseUsd("62.50")));
  events.push({ id: String(indie.id), name: indie.cfg.name, sold: 12, resales: 2, cancelled: false });

  // 2. A quieter show with no markup allowed at all.
  const jazz = await s.createEvent(org, {
    name: "Late Jazz Sessions",
    venue: "Teatro Paulo Autran",
    supply: 40,
    faceValue: parseUsd("35"),
    markupCapBps: 0,
    resaleFeeBps: 0,
    limitPerAccount: 2,
  });
  await f2.send(actions.buyTickets(d, jazz.id, 2, jazz.cfg.faceValue));
  await f3.send(actions.buyTickets(d, jazz.id, 1, jazz.cfg.faceValue));
  await f2.send(actions.list(d, tokenIdOf(jazz.id, 1n), parseUsd("35")));
  await f3.send(actions.buyListing(d, tokenIdOf(jazz.id, 1n), parseUsd("35")));
  events.push({ id: String(jazz.id), name: jazz.cfg.name, sold: 3, resales: 1, cancelled: false });

  // 3. Cancelled: every holder gets the face value back (the API keeper processes the refunds).
  const rain = await s.createEvent(org, {
    name: "Open Air Festival (cancelled)",
    venue: "Parque Ibirapuera",
    supply: 200,
    faceValue: parseUsd("80"),
    markupCapBps: 1000,
    resaleFeeBps: 1000,
    limitPerAccount: 4,
  });
  await f3.send(actions.buyTickets(d, rain.id, 2, rain.cfg.faceValue));
  await f4.send(actions.buyTickets(d, rain.id, 1, rain.cfg.faceValue));
  await f3.send(actions.list(d, tokenIdOf(rain.id, 1n), parseUsd("88")));
  await org.send(actions.cancelEvent(d, rain.id));
  events.push({ id: String(rain.id), name: rain.cfg.name, sold: 3, resales: 0, cancelled: true });

  return { organizer: org.address, fans: fans.map((f) => f.address), events, skipped: false };
}

if (import.meta.main) {
  const root = join(import.meta.dir, "..");
  const deployments = await loadDeployments(
    process.env.DEPLOYMENTS ?? join(root, "deployments", "local.json"),
  );
  const r = await seedDemo({
    rpcUrl: process.env.RPC_URL ?? "http://127.0.0.1:8545",
    apiUrl: process.env.API_URL ?? "http://127.0.0.1:8787",
    deployments,
  });
  if (r.skipped) console.log("Demo data already present; nothing to do.");
  for (const e of r.events) {
    console.log(
      `#${e.id} ${e.name}: ${e.sold} sold, ${e.resales} resales${e.cancelled ? ", cancelled" : ""}`,
    );
  }
}
